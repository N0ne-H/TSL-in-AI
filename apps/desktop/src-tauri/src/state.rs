use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::Mutex;
use std::time::Instant;
use tauri::menu::CheckMenuItem;
use tokio::sync::oneshot;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopRuntimeConfig {
    pub auto_selection_enabled: bool,
    pub selection_trigger_mode: String, // "icon" | "direct"
    pub lookup_shortcut: String,
    pub snip_shortcut: String,
    pub skip_terminals: bool,
    pub start_minimized: bool,
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
}

fn default_true() -> bool {
    true
}

impl Default for DesktopRuntimeConfig {
    fn default() -> Self {
        Self {
            auto_selection_enabled: true,
            selection_trigger_mode: "icon".to_string(),
            lookup_shortcut: "Alt+Q".to_string(),
            snip_shortcut: "Alt+S".to_string(),
            skip_terminals: true,
            start_minimized: false,
            auto_check_updates: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingSelection {
    pub text: String,
    pub anchor_x: i32,
    pub anchor_y: i32,
    pub source: String, // "selection" | "hotkey" | "ocr"
    pub nonce: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LookupRequestPayload {
    pub text: String,
    pub source: String, // "selection" | "hotkey" | "ocr"
    pub nonce: u64,
    pub anchor_x: i32,
    pub anchor_y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnipReadyPayload {
    pub image_data_url: String,
    pub width: u32,
    pub height: u32,
    pub nonce: u64,
}

#[derive(Debug, Clone)]
pub struct CapturedMonitor {
    pub rgba: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub mon_left: i32,
    pub mon_top: i32,
    pub mon_width: i32,
    pub mon_height: i32,
}

pub struct AppState {
    pub runtime: Mutex<DesktopRuntimeConfig>,
    pub pending_selection: Mutex<Option<PendingSelection>>,
    pub pending_popup_payload: Mutex<Option<LookupRequestPayload>>,
    pub captured_monitor: Mutex<Option<CapturedMonitor>>,
    pub pending_snip_payload: Mutex<Option<SnipReadyPayload>>,
    pub popup_anchor: Mutex<(i32, i32)>,
    pub popup_visible_since: Mutex<Option<Instant>>,
    pub active_streams: Mutex<HashMap<String, oneshot::Sender<()>>>,
    pub trigger_generation: AtomicU64,
    pub lookup_nonce: AtomicU64,
    pub snip_nonce: AtomicU64,
    pub update_in_progress: AtomicBool,
    pub tray_auto_selection_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
    pub shortcut_warnings: Mutex<Vec<String>>,
    pub local_client: reqwest::Client,
    pub direct_remote_client: reqwest::Client,
    pub cached_proxy_client: Mutex<Option<(String, reqwest::Client)>>,
}

fn read_first_env(names: &[&str]) -> Option<String> {
    for name in names {
        if let Ok(val) = std::env::var(name) {
            if !val.trim().is_empty() {
                return Some(val);
            }
        }
    }
    None
}

fn resolve_proxy_for_url_blocking(target_url: &str) -> Option<String> {
    let env_http = read_first_env(&["HTTP_PROXY", "http_proxy"]);
    let env_https = read_first_env(&["HTTPS_PROXY", "https_proxy"]);
    let env_all = read_first_env(&["ALL_PROXY", "all_proxy"]);
    let env_no = read_first_env(&["NO_PROXY", "no_proxy"]);

    match tsl_desktop_core::resolve_env_proxy_for_url(
        target_url,
        env_http.as_deref(),
        env_https.as_deref(),
        env_all.as_deref(),
        env_no.as_deref(),
    ) {
        tsl_desktop_core::EnvProxyDecision::UseProxy(proxy) => Some(proxy),
        tsl_desktop_core::EnvProxyDecision::Bypass => None,
        tsl_desktop_core::EnvProxyDecision::Unset => {
            crate::platform::resolve_system_proxy_for_url(target_url)
        }
    }
}

impl AppState {
    pub fn new(initial_runtime: DesktopRuntimeConfig) -> Self {
        let local_client = reqwest::Client::builder()
            .no_proxy()
            .tcp_nodelay(true)
            .pool_idle_timeout(std::time::Duration::from_secs(90))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let direct_remote_client = reqwest::Client::builder()
            .no_proxy()
            .pool_idle_timeout(std::time::Duration::from_secs(90))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            runtime: Mutex::new(initial_runtime),
            pending_selection: Mutex::new(None),
            pending_popup_payload: Mutex::new(None),
            captured_monitor: Mutex::new(None),
            pending_snip_payload: Mutex::new(None),
            popup_anchor: Mutex::new((200, 200)),
            popup_visible_since: Mutex::new(None),
            active_streams: Mutex::new(HashMap::new()),
            trigger_generation: AtomicU64::new(0),
            lookup_nonce: AtomicU64::new(1),
            snip_nonce: AtomicU64::new(1),
            update_in_progress: AtomicBool::new(false),
            tray_auto_selection_item: Mutex::new(None),
            shortcut_warnings: Mutex::new(Vec::new()),
            local_client,
            direct_remote_client,
            cached_proxy_client: Mutex::new(None),
        }
    }

    pub fn direct_client(&self) -> reqwest::Client {
        self.direct_remote_client.clone()
    }

    pub async fn resolve_remote_client_async(
        &self,
        target_url: &str,
    ) -> (reqwest::Client, Option<String>) {
        if tsl_desktop_core::is_loopback_url(target_url) {
            return (self.local_client.clone(), None);
        }

        let url_owned = target_url.to_string();
        let resolved_proxy = tokio::task::spawn_blocking(move || {
            resolve_proxy_for_url_blocking(&url_owned)
        })
        .await
        .ok()
        .flatten();

        let Some(proxy_url) = resolved_proxy else {
            return (self.direct_remote_client.clone(), None);
        };

        if let Ok(guard) = self.cached_proxy_client.lock() {
            if let Some((cached_url, client)) = guard.as_ref() {
                if cached_url == &proxy_url {
                    return (client.clone(), Some(proxy_url));
                }
            }
        }

        let Ok(proxy) = reqwest::Proxy::all(&proxy_url) else {
            return (self.direct_remote_client.clone(), None);
        };
        let client = match reqwest::Client::builder()
            .no_proxy()
            .proxy(proxy)
            .pool_idle_timeout(std::time::Duration::from_secs(90))
            .build()
        {
            Ok(c) => c,
            Err(_) => return (self.direct_remote_client.clone(), None),
        };

        if let Ok(mut guard) = self.cached_proxy_client.lock() {
            *guard = Some((proxy_url.clone(), client.clone()));
        }

        (client, Some(proxy_url))
    }
}
