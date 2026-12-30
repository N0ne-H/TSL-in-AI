use tauri::{AppHandle, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::platform::MonitorRect;
use crate::state::CapturedMonitor;

pub fn get_cursor_pos() -> (i32, i32) {
    (300, 300)
}

pub fn get_monitor_work_area(_x: i32, _y: i32) -> MonitorRect {
    MonitorRect {
        left: 0,
        top: 0,
        right: 1920,
        bottom: 1080,
    }
}

pub fn get_monitor_scale_factor(_x: i32, _y: i32) -> f64 {
    1.0
}

pub fn get_foreground_process_info() -> Option<(u32, String)> {
    None
}

pub fn capture_selection_text() -> Option<String> {
    None
}

pub fn show_window_no_activate(window: &WebviewWindow, x: i32, y: i32, width: i32, height: i32) {
    let _ = window.set_size(PhysicalSize::new(width.max(1) as u32, height.max(1) as u32));
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let _ = window.show();
}

pub fn hide_window_force(window: &WebviewWindow) {
    let _ = window.hide();
}

pub fn start_mouse_selection_hook(_app: AppHandle) {}

pub fn capture_active_monitor() -> Result<(CapturedMonitor, String), String> {
    Err("当前平台暂不支持屏幕截图（仅 Windows 版本支持）".to_string())
}

pub fn run_windows_ocr(_rgba: &[u8], _width: u32, _height: u32) -> Result<String, String> {
    Err("当前平台暂不支持 Windows 内置离线 OCR".to_string())
}

pub fn get_autostart() -> bool {
    false
}

pub fn set_autostart(_enabled: bool) -> Result<(), String> {
    Err("当前平台暂不支持开机自启设置".to_string())
}

pub fn resolve_system_proxy_for_url(_target_url: &str) -> Option<String> {
    None
}
