use std::sync::atomic::Ordering;
use std::thread;
use std::time::{Duration, Instant};

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

mod http_proxy;
mod platform;
mod state;
mod storage;
mod updater;

use crate::http_proxy::{http_json_request, http_stream_cancel, http_stream_start};
use crate::state::{
    AppState, DesktopRuntimeConfig, LookupRequestPayload, SnipReadyPayload,
};
use crate::updater::{
    check_for_updates, download_and_install_update, get_app_version, list_desktop_releases,
    open_external_url,
};

pub const TRIGGER_WIDTH: i32 = 104;
pub const TRIGGER_HEIGHT: i32 = 38;
const INITIAL_POPUP_WIDTH: i32 = 448;
const INITIAL_POPUP_HEIGHT: i32 = 340;

pub fn hide_trigger_window(app: &AppHandle) {
    app.state::<AppState>()
        .trigger_generation
        .fetch_add(1, Ordering::SeqCst);
    #[cfg(windows)]
    platform::set_visible_trigger_rect(None);
    if let Some(win) = app.get_webview_window("trigger") {
        platform::hide_window_force(&win);
    }
}

pub fn show_trigger_at_rect(app: &AppHandle, anchor_x: i32, anchor_y: i32, w: i32, h: i32) {
    let work = platform::get_monitor_work_area(anchor_x, anchor_y);
    let scale = platform::get_monitor_scale_factor(anchor_x, anchor_y);
    let phys_w = (w as f64 * scale).round() as i32;
    let phys_h = (h as f64 * scale).round() as i32;
    let offset_x = (10.0 * scale).round() as i32;
    let offset_y = (14.0 * scale).round() as i32;
    let (x, y) = tsl_desktop_core::clamp_window_position(
        anchor_x,
        anchor_y,
        phys_w,
        phys_h,
        work.left,
        work.top,
        work.right,
        work.bottom,
        offset_x,
        offset_y,
    );

    if let Some(win) = app.get_webview_window("trigger") {
        #[cfg(windows)]
        platform::set_visible_trigger_rect(Some((x, y, x + phys_w, y + phys_h)));

        platform::show_window_no_activate(&win, x, y, phys_w, phys_h);

        let generation = app
            .state::<AppState>()
            .trigger_generation
            .fetch_add(1, Ordering::SeqCst)
            + 1;
        let app_clone = app.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(5));
            let should_hide = app_clone
                .state::<AppState>()
                .trigger_generation
                .load(Ordering::SeqCst)
                == generation;
            if should_hide {
                hide_trigger_window(&app_clone);
            }
        });
    }
}

pub fn show_popup_with_payload(
    app: &AppHandle,
    text: String,
    source: &str,
    anchor_x: i32,
    anchor_y: i32,
    nonce: u64,
) {
    let payload = LookupRequestPayload {
        text,
        source: source.to_string(),
        nonce,
        anchor_x,
        anchor_y,
    };

    {
        let state = app.state::<AppState>();
        if let Ok(mut pending) = state.pending_popup_payload.lock() {
            *pending = Some(payload.clone());
        }
        if let Ok(mut anchor) = state.popup_anchor.lock() {
            *anchor = (anchor_x, anchor_y);
        }
        if let Ok(mut visible_since) = state.popup_visible_since.lock() {
            *visible_since = Some(Instant::now());
        };
    }

    hide_trigger_window(app);

    let work = platform::get_monitor_work_area(anchor_x, anchor_y);
    let scale = platform::get_monitor_scale_factor(anchor_x, anchor_y);
    let phys_w = (INITIAL_POPUP_WIDTH as f64 * scale).round() as i32;
    let phys_h = (INITIAL_POPUP_HEIGHT as f64 * scale).round() as i32;
    let offset_x = (14.0 * scale).round() as i32;
    let offset_y = (18.0 * scale).round() as i32;
    let (x, y) = tsl_desktop_core::clamp_window_position(
        anchor_x,
        anchor_y,
        phys_w,
        phys_h,
        work.left,
        work.top,
        work.right,
        work.bottom,
        offset_x,
        offset_y,
    );

    if let Some(popup) = app.get_webview_window("popup") {
        let _ = popup.emit("lookup-request", &payload);
        let _ = popup.set_size(PhysicalSize::new(phys_w.max(1) as u32, phys_h.max(1) as u32));
        let _ = popup.set_position(PhysicalPosition::new(x, y));
        let _ = popup.show();
        let _ = popup.set_focus();
    }
}

fn show_main_window(app: &AppHandle, tab: Option<&str>) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
        if let Some(target_tab) = tab {
            let _ = main.emit("navigate-tab", target_tab);
        }
    }
}

fn trigger_snip_flow(app: &AppHandle) -> Result<(), String> {
    hide_trigger_window(app);
    if let Some(popup) = app.get_webview_window("popup") {
        let _ = popup.hide();
    }

    thread::sleep(Duration::from_millis(80));
    let (captured, data_url) = platform::capture_active_monitor()?;
    let mon_left = captured.mon_left;
    let mon_top = captured.mon_top;
    let mon_width = captured.mon_width;
    let mon_height = captured.mon_height;
    let width = captured.width;
    let height = captured.height;

    let state = app.state::<AppState>();
    let nonce = state.snip_nonce.fetch_add(1, Ordering::SeqCst);
    let payload = SnipReadyPayload {
        image_data_url: data_url,
        width,
        height,
        nonce,
    };

    if let Ok(mut guard) = state.captured_monitor.lock() {
        *guard = Some(captured);
    }
    if let Ok(mut guard) = state.pending_snip_payload.lock() {
        *guard = Some(payload.clone());
    }

    if let Some(snip) = app.get_webview_window("snip") {
        let _ = snip.set_position(PhysicalPosition::new(mon_left, mon_top));
        let _ = snip.set_size(PhysicalSize::new(mon_width.max(1) as u32, mon_height.max(1) as u32));
        let _ = snip.emit("snip-ready", &payload);
        let _ = snip.show();
        let _ = snip.set_focus();
    }

    Ok(())
}

fn register_global_shortcuts(app: &AppHandle, config: &DesktopRuntimeConfig) -> Vec<String> {
    let mut warnings = Vec::new();
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();

    let lookup_str = config.lookup_shortcut.trim();
    if !lookup_str.is_empty() {
        match lookup_str.parse::<Shortcut>() {
            Ok(shortcut) => {
                let app_clone = app.clone();
                if let Err(err) = manager.on_shortcut(shortcut, move |_app, _sc, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let app_inner = app_clone.clone();
                    thread::spawn(move || {
                        let (x, y) = platform::get_cursor_pos();
                        if let Some(text) = platform::capture_selection_text() {
                            let state = app_inner.state::<AppState>();
                            let nonce = state.lookup_nonce.fetch_add(1, Ordering::SeqCst);
                            show_popup_with_payload(&app_inner, text, "hotkey", x, y, nonce);
                        }
                    });
                }) {
                    warnings.push(format!("划词快捷键「{lookup_str}」注册失败（可能被其他软件占用）: {err}"));
                }
            }
            Err(err) => {
                warnings.push(format!("划词快捷键「{lookup_str}」格式无效: {err}"));
            }
        }
    }

    let snip_str = config.snip_shortcut.trim();
    if !snip_str.is_empty() {
        match snip_str.parse::<Shortcut>() {
            Ok(shortcut) => {
                let app_clone = app.clone();
                if let Err(err) = manager.on_shortcut(shortcut, move |_app, _sc, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let app_inner = app_clone.clone();
                    thread::spawn(move || {
                        if let Err(err) = trigger_snip_flow(&app_inner) {
                            let _ = app_inner.emit("desktop-toast", err);
                        }
                    });
                }) {
                    warnings.push(format!("截图快捷键「{snip_str}」注册失败（可能被其他软件占用）: {err}"));
                }
            }
            Err(err) => {
                warnings.push(format!("截图快捷键「{snip_str}」格式无效: {err}"));
            }
        }
    }

    if let Ok(mut guard) = app.state::<AppState>().shortcut_warnings.lock() {
        *guard = warnings.clone();
    }
    warnings
}

#[tauri::command]
fn load_store_file(app: AppHandle, file_name: String) -> Result<Option<String>, String> {
    storage::read_store_file(&app, &file_name)
}

#[tauri::command]
fn save_store_file(app: AppHandle, file_name: String, content: String) -> Result<(), String> {
    storage::write_store_file(&app, &file_name, &content)
}

#[tauri::command]
fn broadcast_sync_event(app: AppHandle, event_name: String) -> Result<(), String> {
    app.emit(&event_name, true)
        .map_err(|e| format!("Broadcast event failed: {e}"))
}

#[tauri::command]
fn apply_runtime_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    config: DesktopRuntimeConfig,
) -> Result<Vec<String>, String> {
    let auto_enabled = config.auto_selection_enabled;
    if let Ok(mut guard) = state.runtime.lock() {
        *guard = config.clone();
    }
    if let Ok(tray_guard) = state.tray_auto_selection_item.lock() {
        if let Some(item) = tray_guard.as_ref() {
            let _ = item.set_checked(auto_enabled);
        }
    }
    let warnings = register_global_shortcuts(&app, &config);
    Ok(warnings)
}

#[tauri::command]
fn get_shortcut_warnings(state: State<'_, AppState>) -> Vec<String> {
    state
        .shortcut_warnings
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn get_pending_popup_payload(state: State<'_, AppState>) -> Option<LookupRequestPayload> {
    state.pending_popup_payload.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
fn get_pending_snip_payload(state: State<'_, AppState>) -> Option<SnipReadyPayload> {
    state.pending_snip_payload.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
fn open_pending_lookup(app: AppHandle, state: State<'_, AppState>) {
    hide_trigger_window(&app);
    let pending = state.pending_selection.lock().ok().and_then(|mut g| g.take());
    if let Some(sel) = pending {
        show_popup_with_payload(&app, sel.text, &sel.source, sel.anchor_x, sel.anchor_y, sel.nonce);
    }
}

#[tauri::command]
fn hide_trigger(app: AppHandle) {
    hide_trigger_window(&app);
}

#[tauri::command]
fn hide_popup(app: AppHandle, force: Option<bool>) {
    let should_hide = if force.unwrap_or(false) {
        true
    } else {
        let state = app.state::<AppState>();
        let elapsed_ok = state
            .popup_visible_since
            .lock()
            .ok()
            .and_then(|g| *g)
            .is_none_or(|t| t.elapsed() >= Duration::from_millis(250));
        elapsed_ok
    };

    if should_hide {
        hide_trigger_window(&app);
        if let Some(win) = app.get_webview_window("popup") {
            let _ = win.hide();
        }
    }
}

#[tauri::command]
fn resize_and_clamp_popup(app: AppHandle, width: f64, height: f64) {
    if let Some(popup) = app.get_webview_window("popup") {
        let (anchor_x, anchor_y) = app
            .state::<AppState>()
            .popup_anchor
            .lock()
            .map(|g| *g)
            .unwrap_or((300, 300));
        let scale = platform::get_monitor_scale_factor(anchor_x, anchor_y);
        let phys_w = (width.clamp(320.0, 520.0) * scale).round() as i32;
        let phys_h = (height.clamp(120.0, 680.0) * scale).round() as i32;
        let work = platform::get_monitor_work_area(anchor_x, anchor_y);
        let current_pos = popup
            .outer_position()
            .map(|p| (p.x, p.y))
            .unwrap_or((anchor_x, anchor_y));

        let min_x = work.left + 8;
        let min_y = work.top + 8;
        let max_x = (work.right - 8 - phys_w).max(min_x);
        let max_y = (work.bottom - 8 - phys_h).max(min_y);
        let clamped_x = current_pos.0.clamp(min_x, max_x);
        let clamped_y = current_pos.1.clamp(min_y, max_y);

        let _ = popup.set_size(PhysicalSize::new(phys_w.max(1) as u32, phys_h.max(1) as u32));
        if clamped_x != current_pos.0 || clamped_y != current_pos.1 {
            let _ = popup.set_position(PhysicalPosition::new(clamped_x, clamped_y));
        }
    }
}

#[tauri::command]
fn trigger_snip_capture(app: AppHandle) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        if main.is_visible().unwrap_or(false) {
            let _ = main.hide();
            thread::sleep(Duration::from_millis(120));
        }
    }
    trigger_snip_flow(&app)
}

#[tauri::command]
fn cancel_snip(app: AppHandle) {
    if let Ok(mut guard) = app.state::<AppState>().captured_monitor.lock() {
        *guard = None;
    }
    if let Ok(mut guard) = app.state::<AppState>().pending_snip_payload.lock() {
        *guard = None;
    }
    if let Some(snip) = app.get_webview_window("snip") {
        let _ = snip.hide();
    }
}

#[tauri::command]
async fn run_snip_ocr(
    app: AppHandle,
    x_ratio: f64,
    y_ratio: f64,
    w_ratio: f64,
    h_ratio: f64,
) -> Result<(), String> {
    let captured = {
        let state = app.state::<AppState>();
        let mut guard = state
            .captured_monitor
            .lock()
            .map_err(|_| "截图缓存锁定失败".to_string())?;
        guard.take()
    };

    if let Ok(mut pending) = app.state::<AppState>().pending_snip_payload.lock() {
        *pending = None;
    }
    if let Some(snip) = app.get_webview_window("snip") {
        let _ = snip.hide();
    }

    let captured = captured.ok_or_else(|| "未找到截图缓存，请重试".to_string())?;
    let (cx, cy, cw, ch) = tsl_desktop_core::normalize_crop_rect(
        x_ratio,
        y_ratio,
        w_ratio,
        h_ratio,
        captured.width,
        captured.height,
    )
    .ok_or_else(|| "框选区域过小，请重新框选".to_string())?;

    let mut cropped = vec![0u8; (cw * ch * 4) as usize];
    for row in 0..ch {
        let src_start = (((cy + row) * captured.width + cx) * 4) as usize;
        let src_end = src_start + (cw * 4) as usize;
        let dst_start = (row * cw * 4) as usize;
        let dst_end = dst_start + (cw * 4) as usize;
        cropped[dst_start..dst_end].copy_from_slice(&captured.rgba[src_start..src_end]);
    }

    let anchor_x = captured.mon_left + (cx + cw / 2) as i32;
    let anchor_y = captured.mon_top + (cy + ch) as i32;

    let text = tauri::async_runtime::spawn_blocking(move || {
        platform::run_windows_ocr(&cropped, cw, ch)
    })
    .await
    .map_err(|e| format!("OCR 执行失败: {e}"))??;

    let final_text = text.trim().to_string();
    if final_text.is_empty() {
        let _ = app.emit("desktop-toast", "未识别到文字，请框选更清晰的区域重试");
        return Err("未识别到文字，请框选更清晰的区域重试".to_string());
    }

    let nonce = app
        .state::<AppState>()
        .lookup_nonce
        .fetch_add(1, Ordering::SeqCst);
    show_popup_with_payload(&app, final_text, "ocr", anchor_x, anchor_y, nonce);
    Ok(())
}

#[tauri::command]
fn open_main_tab(app: AppHandle, tab: String) {
    show_main_window(&app, Some(&tab));
}

#[tauri::command]
fn get_autostart() -> bool {
    platform::get_autostart()
}

#[tauri::command]
fn set_autostart(enabled: bool) -> Result<(), String> {
    platform::set_autostart(enabled)
}

fn setup_tray(app: &AppHandle, auto_selection_enabled: bool) -> Result<(), String> {
    let open_item = MenuItem::with_id(app, "open", "打开主窗口", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let auto_item = CheckMenuItem::with_id(
        app,
        "toggle_auto",
        "划词自动出浮标",
        true,
        auto_selection_enabled,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let snip_item = MenuItem::with_id(app, "snip", "立即截图查词", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let glossary_item = MenuItem::with_id(app, "glossary", "AI 术语词库", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let settings_item = MenuItem::with_id(app, "settings", "设置", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let update_item = MenuItem::with_id(app, "check_update", "检查更新", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let sep = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)
        .map_err(|e| e.to_string())?;

    let menu = Menu::with_items(
        app,
        &[
            &open_item,
            &auto_item,
            &snip_item,
            &glossary_item,
            &settings_item,
            &update_item,
            &sep,
            &quit_item,
        ],
    )
    .map_err(|e| e.to_string())?;

    if let Ok(mut guard) = app.state::<AppState>().tray_auto_selection_item.lock() {
        *guard = Some(auto_item.clone());
    }

    let mut builder = TrayIconBuilder::with_id("tsl-tray")
        .menu(&menu)
        .tooltip("TSL-in-AI 桌面版")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main_window(app, Some("workbench")),
            "toggle_auto" => {
                let next = {
                    let state = app.state::<AppState>();
                    let mut guard = match state.runtime.lock() {
                        Ok(g) => g,
                        Err(_) => return,
                    };
                    guard.auto_selection_enabled = !guard.auto_selection_enabled;
                    guard.auto_selection_enabled
                };
                if let Ok(tray_guard) = app.state::<AppState>().tray_auto_selection_item.lock() {
                    if let Some(item) = tray_guard.as_ref() {
                        let _ = item.set_checked(next);
                    }
                }
                storage::persist_auto_selection_flag(app, next);
                let _ = app.emit("settings-updated", true);
            }
            "snip" => {
                let app_clone = app.clone();
                thread::spawn(move || {
                    let _ = trigger_snip_flow(&app_clone);
                });
            }
            "glossary" => show_main_window(app, Some("glossary")),
            "settings" => show_main_window(app, Some("settings")),
            "check_update" => {
                show_main_window(app, Some("settings"));
                let _ = app.emit("trigger-update-check", true);
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle(), None);
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let launched_minimized = args.iter().any(|a| a == "--minimized");

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app, None);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(move |app| {
            let handle = app.handle().clone();
            let initial_cfg = storage::load_runtime_config_from_settings(&handle);
            let start_minimized = launched_minimized || initial_cfg.start_minimized;
            let auto_selection_enabled = initial_cfg.auto_selection_enabled;

            app.manage(AppState::new(initial_cfg.clone()));

            if let Some(main_win) = app.get_webview_window("main") {
                let main_clone = main_win.clone();
                main_win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = main_clone.hide();
                    }
                });

                if !start_minimized {
                    let _ = main_win.show();
                    let _ = main_win.set_focus();
                }
            }

            let _ = setup_tray(&handle, auto_selection_enabled);
            let _ = register_global_shortcuts(&handle, &initial_cfg);
            platform::start_mouse_selection_hook(handle);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_store_file,
            save_store_file,
            broadcast_sync_event,
            apply_runtime_settings,
            get_shortcut_warnings,
            get_pending_popup_payload,
            get_pending_snip_payload,
            open_pending_lookup,
            hide_trigger,
            hide_popup,
            resize_and_clamp_popup,
            trigger_snip_capture,
            cancel_snip,
            run_snip_ocr,
            open_main_tab,
            http_json_request,
            http_stream_start,
            http_stream_cancel,
            get_autostart,
            set_autostart,
            get_app_version,
            check_for_updates,
            list_desktop_releases,
            download_and_install_update,
            open_external_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TSL-in-AI desktop application");
}
