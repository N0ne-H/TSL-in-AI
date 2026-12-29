use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use reqwest::header::{ACCEPT, USER_AGENT};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, State};
use tsl_desktop_core::{
    build_release_history, is_newer_version, is_trusted_github_release_url,
    parse_github_sha256_digest, select_windows_release_asset, InstallKind,
    ReleaseAssetCandidate, ReleaseHistoryCandidate, ReleaseHistoryEntry, VersionRelation,
};

use crate::state::AppState;

const LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/N0ne-H/TSL-in-AI/releases/latest";
const RELEASES_LIST_API: &str =
    "https://api.github.com/repos/N0ne-H/TSL-in-AI/releases?per_page=20";
const TRUSTED_REPO_URL_PREFIX: &str = "https://github.com/N0ne-H/TSL-in-AI/";
const MIN_VALID_EXE_BYTES: u64 = 100_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub install_kind: String, // "installed" | "portable"
    pub release_url: String,
    pub release_notes: String,
    pub published_at: Option<String>,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub asset_sha256: Option<String>,
    pub can_in_app_update: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseHistoryItem {
    pub version: String,
    pub tag_name: String,
    pub relation: String,     // "newer" | "current" | "older"
    pub install_kind: String, // "installed" | "portable"
    pub release_url: String,
    pub release_notes: String,
    pub published_at: Option<String>,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub asset_sha256: Option<String>,
    pub can_in_app_switch: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgressEvent {
    stage: String, // "downloading" | "verifying" | "launching"
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    percent: Option<u8>,
    message: String,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseResponse {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GithubReleaseAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseAsset {
    name: String,
    browser_download_url: String,
    size: u64,
    digest: Option<String>,
}

struct UpdateGuard<'a>(&'a AtomicBool);

impl Drop for UpdateGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn detect_install_kind() -> InstallKind {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(dir) = exe_path.parent() {
            if dir.join("uninstall.exe").exists() {
                return InstallKind::Installed;
            }
        }
    }
    InstallKind::Portable
}

fn sanitize_asset_filename(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('"')
        || trimmed.contains('\'')
        || trimmed.contains('%')
        || trimmed.contains('&')
        || trimmed.contains('|')
        || trimmed.contains('<')
        || trimmed.contains('>')
        || trimmed.contains('^')
        || trimmed.contains('\r')
        || trimmed.contains('\n')
        || !trimmed.to_ascii_lowercase().ends_with(".exe")
    {
        return Err("更新安装包文件名无效，已拒绝下载。".to_string());
    }
    Ok(trimmed.to_string())
}

#[cfg(windows)]
fn escape_cmd_path(path: &str) -> String {
    path.replace('%', "%%")
}

#[cfg(windows)]
fn build_apply_update_script(
    downloaded_exe: &std::path::Path,
    current_exe: &std::path::Path,
    is_setup_installer: bool,
) -> String {
    let dl = escape_cmd_path(&downloaded_exe.to_string_lossy());
    let cur = escape_cmd_path(&current_exe.to_string_lossy());
    let old = format!("{cur}.old");

    if is_setup_installer {
        format!(
            "@echo off\r\n\
             chcp 65001 >nul\r\n\
             timeout /t 2 /nobreak >nul\r\n\
             start \"\" /wait \"{dl}\" /S\r\n\
             if exist \"{cur}\" start \"\" \"{cur}\"\r\n\
             del /f /q \"{dl}\" >nul 2>&1\r\n\
             del /f /q \"%~f0\" >nul 2>&1\r\n"
        )
    } else {
        format!(
            "@echo off\r\n\
             chcp 65001 >nul\r\n\
             set \"TRIES=0\"\r\n\
             :wait_loop\r\n\
             timeout /t 1 /nobreak >nul\r\n\
             if exist \"{old}\" del /f /q \"{old}\" >nul 2>&1\r\n\
             move /y \"{cur}\" \"{old}\" >nul 2>&1\r\n\
             if errorlevel 1 (\r\n\
               set /a TRIES+=1\r\n\
               if %TRIES% LSS 20 goto wait_loop\r\n\
               exit /b 1\r\n\
             )\r\n\
             move /y \"{dl}\" \"{cur}\" >nul 2>&1\r\n\
             if errorlevel 1 (\r\n\
               move /y \"{old}\" \"{cur}\" >nul 2>&1\r\n\
               exit /b 1\r\n\
             )\r\n\
             del /f /q \"{old}\" >nul 2>&1\r\n\
             start \"\" \"{cur}\"\r\n\
             del /f /q \"%~f0\" >nul 2>&1\r\n"
        )
    }
}

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    message: String,
) {
    let percent = total_bytes.and_then(|total| {
        if total == 0 {
            None
        } else {
            Some(((downloaded_bytes.saturating_mul(100)) / total).min(100) as u8)
        }
    });
    let _ = app.emit(
        "update-progress",
        UpdateProgressEvent {
            stage: stage.to_string(),
            downloaded_bytes,
            total_bytes,
            percent,
            message,
        },
    );
}

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub async fn check_for_updates(state: State<'_, AppState>) -> Result<UpdateCheckResult, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let install_kind = detect_install_kind();

    let resp = state
        .remote_client
        .get(LATEST_RELEASE_API)
        .header(USER_AGENT, format!("TSL-in-AI-Desktop/{current_version}"))
        .header(ACCEPT, "application/vnd.github+json")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("无法连接 GitHub 检查更新：{e}"))?;

    if !resp.status().is_success() {
        return Err(format!("检查更新失败（GitHub 返回 HTTP {}）", resp.status().as_u16()));
    }

    let release: GithubReleaseResponse = resp
        .json()
        .await
        .map_err(|e| format!("解析更新信息失败：{e}"))?;

    let latest_version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let has_update = is_newer_version(&current_version, &release.tag_name);

    let candidates: Vec<ReleaseAssetCandidate> = release
        .assets
        .into_iter()
        .map(|a| ReleaseAssetCandidate {
            name: a.name,
            download_url: a.browser_download_url,
            size: a.size,
            sha256: parse_github_sha256_digest(a.digest.as_deref()),
        })
        .collect();

    let selected = select_windows_release_asset(&candidates, install_kind);
    let can_in_app_update = cfg!(windows) && has_update && selected.is_some();

    let release_notes = release
        .body
        .unwrap_or_default()
        .trim()
        .chars()
        .take(1000)
        .collect();

    Ok(UpdateCheckResult {
        current_version,
        latest_version,
        has_update,
        install_kind: install_kind.as_str().to_string(),
        release_url: release.html_url,
        release_notes,
        published_at: release.published_at,
        asset_name: selected.as_ref().map(|a| a.name.clone()),
        asset_url: selected.as_ref().map(|a| a.download_url.clone()),
        asset_size: selected.as_ref().map(|a| a.size),
        asset_sha256: selected.and_then(|a| a.sha256),
        can_in_app_update,
    })
}

#[tauri::command]
pub async fn list_desktop_releases(
    state: State<'_, AppState>,
) -> Result<Vec<ReleaseHistoryItem>, String> {
    let current_version = env!("CARGO_PKG_VERSION");
    let install_kind = detect_install_kind();

    let resp = state
        .remote_client
        .get(RELEASES_LIST_API)
        .header(USER_AGENT, format!("TSL-in-AI-Desktop/{current_version}"))
        .header(ACCEPT, "application/vnd.github+json")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| {
            format!(
                "无法连接 GitHub 获取历史版本：{e}。可前往 GitHub Releases 页面手动下载。"
            )
        })?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        return Err(if status == 403 || status == 429 {
            format!(
                "GitHub 接口访问受限（HTTP {status}，可能已触发限流）。请稍后重试，或前往 GitHub Releases 页面手动下载历史版本。"
            )
        } else {
            format!(
                "获取历史版本失败（GitHub 返回 HTTP {status}）。可前往 GitHub Releases 页面手动下载。"
            )
        });
    }

    let releases: Vec<GithubReleaseResponse> = resp
        .json()
        .await
        .map_err(|e| format!("解析历史版本信息失败：{e}"))?;

    let candidates: Vec<ReleaseHistoryCandidate> = releases
        .into_iter()
        .map(|release| ReleaseHistoryCandidate {
            tag_name: release.tag_name,
            html_url: release.html_url,
            body: release.body.unwrap_or_default(),
            published_at: release.published_at,
            draft: release.draft,
            prerelease: release.prerelease,
            assets: release
                .assets
                .into_iter()
                .map(|asset| ReleaseAssetCandidate {
                    name: asset.name,
                    download_url: asset.browser_download_url,
                    size: asset.size,
                    sha256: parse_github_sha256_digest(asset.digest.as_deref()),
                })
                .collect(),
        })
        .collect();

    let history = build_release_history(current_version, install_kind, &candidates);
    Ok(history
        .into_iter()
        .map(|entry| {
            let ReleaseHistoryEntry {
                version,
                tag_name,
                relation,
                install_kind,
                release_url,
                release_notes,
                published_at,
                asset,
            } = entry;
            let ReleaseAssetCandidate {
                name,
                download_url,
                size,
                sha256,
            } = asset;
            let can_in_app_switch =
                cfg!(windows) && relation != VersionRelation::Current;
            ReleaseHistoryItem {
                version,
                tag_name,
                relation: relation.as_str().to_string(),
                install_kind: install_kind.as_str().to_string(),
                release_url,
                release_notes,
                published_at,
                asset_name: Some(name),
                asset_url: Some(download_url),
                asset_size: Some(size),
                asset_sha256: sha256,
                can_in_app_switch,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    state: State<'_, AppState>,
    version: String,
    asset_url: String,
    asset_name: String,
    expected_size: Option<u64>,
    expected_sha256: Option<String>,
    action: Option<String>,
) -> Result<(), String> {
    let is_rollback = match action.as_deref() {
        Some("rollback") => true,
        None | Some("update") => false,
        Some(_) => return Err("不支持的更新操作类型。".to_string()),
    };

    if state
        .update_in_progress
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(if is_rollback {
            "正在下载或回退版本，请稍候…".to_string()
        } else {
            "正在下载或安装更新，请稍候…".to_string()
        });
    }
    let _guard = UpdateGuard(&state.update_in_progress);

    if !is_trusted_github_release_url(&asset_url) {
        return Err(if is_rollback {
            "拒绝从非官方来源下载历史版本。".to_string()
        } else {
            "拒绝从非官方来源下载更新包。".to_string()
        });
    }

    let safe_name = sanitize_asset_filename(&asset_name).map_err(|_| {
        if is_rollback {
            "回退安装包文件名无效，已拒绝下载。".to_string()
        } else {
            "更新安装包文件名无效，已拒绝下载。".to_string()
        }
    })?;
    let updates_dir: PathBuf = std::env::temp_dir().join("tsl-in-ai-updates");
    fs::create_dir_all(&updates_dir).map_err(|e| {
        if is_rollback {
            format!("创建临时回退目录失败：{e}")
        } else {
            format!("创建临时更新目录失败：{e}")
        }
    })?;

    let part_path = updates_dir.join(format!("{safe_name}.part"));
    let final_path = updates_dir.join(&safe_name);
    let _ = fs::remove_file(&part_path);
    let _ = fs::remove_file(&final_path);

    let current_version = env!("CARGO_PKG_VERSION");
    emit_progress(
        &app,
        "downloading",
        0,
        expected_size,
        if is_rollback {
            format!("正在连接 GitHub 下载历史版本 v{version}…")
        } else {
            format!("正在连接 GitHub 下载 v{version}…")
        },
    );

    let resp = state
        .remote_client
        .get(&asset_url)
        .header(USER_AGENT, format!("TSL-in-AI-Desktop/{current_version}"))
        .timeout(Duration::from_secs(300))
        .send()
        .await
        .map_err(|e| {
            if is_rollback {
                format!("下载历史版本失败：{e}")
            } else {
                format!("下载更新失败：{e}")
            }
        })?;

    if !resp.status().is_success() {
        return Err(if is_rollback {
            format!("下载历史版本失败（HTTP {}）", resp.status().as_u16())
        } else {
            format!("下载更新失败（HTTP {}）", resp.status().as_u16())
        });
    }

    let total_bytes = resp.content_length().or(expected_size);
    let mut file = File::create(&part_path).map_err(|e| {
        if is_rollback {
            format!("创建临时回退文件失败：{e}")
        } else {
            format!("创建临时更新文件失败：{e}")
        }
    })?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(bytes) => bytes,
            Err(err) => {
                drop(file);
                let _ = fs::remove_file(&part_path);
                return Err(if is_rollback {
                    format!("历史版本下载中断：{err}")
                } else {
                    format!("下载中断：{err}")
                });
            }
        };

        if let Err(err) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            return Err(if is_rollback {
                format!("写入历史版本文件失败：{err}")
            } else {
                format!("写入更新文件失败：{err}")
            });
        }
        hasher.update(&chunk);
        downloaded = downloaded.saturating_add(chunk.len() as u64);

        if last_emit.elapsed() >= Duration::from_millis(150) {
            last_emit = Instant::now();
            emit_progress(
                &app,
                "downloading",
                downloaded,
                total_bytes,
                if is_rollback {
                    format!("正在下载历史版本 v{version}…")
                } else {
                    format!("正在下载 v{version}…")
                },
            );
        }
    }

    if let Err(err) = file.flush() {
        drop(file);
        let _ = fs::remove_file(&part_path);
        return Err(if is_rollback {
            format!("保存历史版本文件失败：{err}")
        } else {
            format!("保存更新文件失败：{err}")
        });
    }
    drop(file);

    emit_progress(
        &app,
        "verifying",
        downloaded,
        total_bytes.or(Some(downloaded)),
        if is_rollback {
            "正在校验历史版本安装包完整性…".to_string()
        } else {
            "正在校验更新包完整性…".to_string()
        },
    );

    if downloaded < MIN_VALID_EXE_BYTES {
        let _ = fs::remove_file(&part_path);
        return Err(if is_rollback {
            "下载的历史版本安装包体积异常，已取消回退。".to_string()
        } else {
            "下载的更新包体积异常，已取消安装。".to_string()
        });
    }
    if let Some(exp_size) = expected_size {
        if exp_size > 0 && downloaded != exp_size {
            let _ = fs::remove_file(&part_path);
            return Err(if is_rollback {
                "历史版本安装包大小校验不匹配，已取消回退。".to_string()
            } else {
                "更新包大小校验不匹配，已取消安装。".to_string()
            });
        }
    }
    if let Some(exp_sha) = parse_github_sha256_digest(
        expected_sha256
            .as_deref()
            .map(|s| {
                if s.to_ascii_lowercase().starts_with("sha256:") {
                    s.to_string()
                } else {
                    format!("sha256:{s}")
                }
            })
            .as_deref(),
    ) {
        let actual_sha = hex::encode(hasher.finalize());
        if !actual_sha.eq_ignore_ascii_case(&exp_sha) {
            let _ = fs::remove_file(&part_path);
            return Err(if is_rollback {
                "历史版本安装包 SHA-256 校验失败，已取消回退。".to_string()
            } else {
                "更新包 SHA-256 校验失败，已取消安装。".to_string()
            });
        }
    }

    fs::rename(&part_path, &final_path).map_err(|e| {
        let _ = fs::remove_file(&part_path);
        if is_rollback {
            format!("准备历史版本安装包失败：{e}")
        } else {
            format!("准备更新包失败：{e}")
        }
    })?;

    emit_progress(
        &app,
        "launching",
        downloaded,
        total_bytes.or(Some(downloaded)),
        if is_rollback {
            format!("校验完成，正在退出并回退至 v{version}…")
        } else {
            "校验完成，正在退出并启动自动更新…".to_string()
        },
    );

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let current_exe = std::env::current_exe()
            .map_err(|e| format!("无法获取当前程序路径：{e}"))?;
        let is_setup_installer = safe_name.to_ascii_lowercase().contains("setup");
        let script_content =
            build_apply_update_script(&final_path, &current_exe, is_setup_installer);
        let script_name = if is_rollback {
            "apply-rollback.cmd"
        } else {
            "apply-update.cmd"
        };
        let script_path = updates_dir.join(script_name);
        fs::write(&script_path, script_content.as_bytes()).map_err(|e| {
            if is_rollback {
                format!("生成回退脚本失败：{e}")
            } else {
                format!("生成更新脚本失败：{e}")
            }
        })?;

        std::process::Command::new("cmd.exe")
            .args(["/C", &script_path.to_string_lossy()])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| {
                if is_rollback {
                    format!("启动回退程序失败：{e}")
                } else {
                    format!("启动更新程序失败：{e}")
                }
            })?;

        tokio::time::sleep(Duration::from_millis(250)).await;
        app.exit(0);
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = final_path;
        Err(if is_rollback {
            "软件内一键回退仅支持 Windows 桌面版，请前往 GitHub Releases 页面手动下载历史版本。"
                .to_string()
        } else {
            "软件内一键更新仅支持 Windows 桌面版，请前往 GitHub Release 页面手动下载。"
                .to_string()
        })
    }
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with(TRUSTED_REPO_URL_PREFIX) {
        return Err("仅允许打开 TSL-in-AI 官方 GitHub 页面。".to_string());
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd.exe")
            .args(["/C", "start", "", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("无法打开浏览器：{e}"))?;
        Ok(())
    }

    #[cfg(not(windows))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("无法打开浏览器：{e}"))?;
        Ok(())
    }
}
