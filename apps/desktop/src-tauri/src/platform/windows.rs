use std::ffi::c_void;
use std::io::Cursor;
use std::mem::size_of;
use std::sync::atomic::Ordering;
use std::sync::{mpsc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use tauri::{AppHandle, Manager, WebviewWindow};
use windows::core::{w, HSTRING, PCWSTR, PWSTR};
use windows::Globalization::Language;
use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Storage::Streams::DataWriter;
use windows::Win32::Foundation::{
    CloseHandle, GlobalFree, HANDLE, HGLOBAL, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM,
};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    GetMonitorInfoW, MonitorFromPoint, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, MONITORINFO, MONITOR_DEFAULTTONEAREST, SRCCOPY,
};
use windows::Win32::Networking::WinHttp::{
    WinHttpCloseHandle, WinHttpGetIEProxyConfigForCurrentUser, WinHttpGetProxyForUrl, WinHttpOpen,
    WINHTTP_ACCESS_TYPE_NAMED_PROXY, WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_AUTOPROXY_CONFIG_URL,
    WINHTTP_AUTOPROXY_OPTIONS, WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WINHTTP_PROXY_INFO,
};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
    IsClipboardFormatAvailable, OpenClipboard, SetClipboardData,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::CF_UNICODETEXT;
use windows::Win32::System::Registry::{
    RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_DWORD, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
    VIRTUAL_KEY, VK_C, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU, VK_RCONTROL,
    VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetCursorPos, GetForegroundWindow, GetMessageW,
    GetWindowLongPtrW, GetWindowThreadProcessId, SetWindowLongPtrW, SetWindowPos,
    SetWindowsHookExW, ShowWindow, TranslateMessage, UnhookWindowsHookEx, GWL_EXSTYLE,
    HWND_TOPMOST, MSG, MSLLHOOKSTRUCT, SWP_NOACTIVATE, SW_HIDE, SW_SHOWNOACTIVATE, WH_MOUSE_LL,
    WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MOUSEWHEEL, WM_RBUTTONDOWN, WS_EX_TOOLWINDOW,
};

use crate::platform::MonitorRect;
use crate::state::{AppState, CapturedMonitor, PendingSelection};
use crate::{show_popup_with_payload, show_trigger_at_rect, TRIGGER_HEIGHT, TRIGGER_WIDTH};

#[derive(Debug, Clone, Copy)]
enum MouseEvent {
    LeftDown { x: i32, y: i32 },
    LeftUp { x: i32, y: i32 },
    OtherDownOrWheel { x: i32, y: i32 },
}

static MOUSE_EVENT_TX: OnceLock<mpsc::Sender<MouseEvent>> = OnceLock::new();
static TRIGGER_RECT: OnceLock<Mutex<Option<(i32, i32, i32, i32)>>> = OnceLock::new();

fn trigger_rect_cell() -> &'static Mutex<Option<(i32, i32, i32, i32)>> {
    TRIGGER_RECT.get_or_init(|| Mutex::new(None))
}

pub fn set_visible_trigger_rect(rect: Option<(i32, i32, i32, i32)>) {
    if let Ok(mut guard) = trigger_rect_cell().lock() {
        *guard = rect;
    }
}

fn is_point_in_trigger(x: i32, y: i32) -> bool {
    if let Ok(guard) = trigger_rect_cell().lock() {
        if let Some((lx, ty, rx, by)) = *guard {
            return x >= lx && x <= rx && y >= ty && y <= by;
        }
    }
    false
}

pub fn get_cursor_pos() -> (i32, i32) {
    let mut pt = POINT::default();
    unsafe {
        if GetCursorPos(&mut pt).is_ok() {
            return (pt.x, pt.y);
        }
    }
    (300, 300)
}

pub fn get_monitor_work_area(x: i32, y: i32) -> MonitorRect {
    unsafe {
        let monitor = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(monitor, &mut info).as_bool() {
            return MonitorRect {
                left: info.rcWork.left,
                top: info.rcWork.top,
                right: info.rcWork.right,
                bottom: info.rcWork.bottom,
            };
        }
    }
    MonitorRect {
        left: 0,
        top: 0,
        right: 1920,
        bottom: 1080,
    }
}

pub fn get_monitor_scale_factor(x: i32, y: i32) -> f64 {
    unsafe {
        let monitor = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
        let mut dpi_x: u32 = 96;
        let mut dpi_y: u32 = 96;
        if GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y).is_ok()
            && dpi_x > 0
        {
            return (dpi_x as f64 / 96.0).clamp(1.0, 4.0);
        }
    }
    1.0
}

pub fn get_foreground_process_info() -> Option<(u32, String)> {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return None;
        }

        let handle: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = vec![0u16; 1024];
        let mut size = buf.len() as u32;
        let query_ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(handle);

        if !query_ok {
            return Some((pid, String::new()));
        }
        let path = String::from_utf16_lossy(&buf[..size as usize]);
        Some((pid, path))
    }
}

fn is_vk_down(vk: VIRTUAL_KEY) -> bool {
    unsafe { (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0 }
}

fn is_any_modifier_pressed() -> bool {
    is_vk_down(VK_CONTROL)
        || is_vk_down(VK_MENU)
        || is_vk_down(VK_SHIFT)
        || is_vk_down(VK_LWIN)
        || is_vk_down(VK_RWIN)
}

fn make_key_input(vk: VIRTUAL_KEY, key_up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: if key_up { KEYEVENTF_KEYUP } else { Default::default() },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn send_key_inputs(inputs: &[INPUT]) {
    unsafe {
        let _ = SendInput(inputs, size_of::<INPUT>() as i32);
    }
}

fn wait_or_release_modifiers() {
    let deadline = Instant::now() + Duration::from_millis(180);
    while Instant::now() < deadline {
        if !is_vk_down(VK_MENU)
            && !is_vk_down(VK_SHIFT)
            && !is_vk_down(VK_LWIN)
            && !is_vk_down(VK_RWIN)
        {
            break;
        }
        thread::sleep(Duration::from_millis(15));
    }

    let mut releases = Vec::new();
    for vk in [
        VK_MENU,
        VK_LMENU,
        VK_RMENU,
        VK_SHIFT,
        VK_LSHIFT,
        VK_RSHIFT,
        VK_LWIN,
        VK_RWIN,
        VK_CONTROL,
        VK_LCONTROL,
        VK_RCONTROL,
    ] {
        if is_vk_down(vk) {
            releases.push(make_key_input(vk, true));
        }
    }
    if !releases.is_empty() {
        send_key_inputs(&releases);
        thread::sleep(Duration::from_millis(12));
    }
}

struct ClipboardGuard;

impl ClipboardGuard {
    fn open_with_retry() -> Option<Self> {
        for _ in 0..8 {
            unsafe {
                if OpenClipboard(None).is_ok() {
                    return Some(Self);
                }
            }
            thread::sleep(Duration::from_millis(12));
        }
        None
    }
}

impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

fn read_clipboard_unicode_text_locked() -> Option<String> {
    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT.0 as u32).is_err() {
            return None;
        }
        let handle = GetClipboardData(CF_UNICODETEXT.0 as u32).ok()?;
        let hglobal = HGLOBAL(handle.0);
        if hglobal.0.is_null() {
            return None;
        }
        let byte_len = GlobalSize(hglobal);
        let ptr = GlobalLock(hglobal) as *const u16;
        if ptr.is_null() {
            return None;
        }
        let max_units = byte_len / 2;
        let slice = std::slice::from_raw_parts(ptr, max_units);
        let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
        let text = String::from_utf16_lossy(&slice[..end]);
        let _ = GlobalUnlock(hglobal);
        Some(text)
    }
}

fn write_clipboard_unicode_text_locked(text: &str) {
    unsafe {
        if EmptyClipboard().is_err() {
            return;
        }
        let mut wide: Vec<u16> = text.encode_utf16().collect();
        wide.push(0);
        let byte_len = wide.len() * 2;
        let Ok(hglobal) = GlobalAlloc(GMEM_MOVEABLE, byte_len) else {
            return;
        };
        let ptr = GlobalLock(hglobal) as *mut u16;
        if ptr.is_null() {
            return;
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
        let _ = GlobalUnlock(hglobal);
        // On success Windows assumes ownership of hglobal.
        let _ = SetClipboardData(CF_UNICODETEXT.0 as u32, HANDLE(hglobal.0));
    }
}

/// Safely captures currently selected text in the active Windows app via Ctrl+C,
/// preserving previous Unicode clipboard contents whenever possible.
pub fn capture_selection_text() -> Option<String> {
    wait_or_release_modifiers();

    let previous_text = {
        let _guard = ClipboardGuard::open_with_retry()?;
        read_clipboard_unicode_text_locked()
    };

    let seq_before = unsafe { GetClipboardSequenceNumber() };

    let copy_seq = [
        make_key_input(VK_CONTROL, false),
        make_key_input(VK_C, false),
        make_key_input(VK_C, true),
        make_key_input(VK_CONTROL, true),
    ];
    send_key_inputs(&copy_seq);

    let deadline = Instant::now() + Duration::from_millis(240);
    let mut changed = false;
    while Instant::now() < deadline {
        thread::sleep(Duration::from_millis(15));
        if unsafe { GetClipboardSequenceNumber() } != seq_before {
            changed = true;
            break;
        }
    }

    if !changed {
        return None;
    }

    let captured_raw = {
        let _guard = ClipboardGuard::open_with_retry()?;
        read_clipboard_unicode_text_locked()
    };

    if let Some(prev) = previous_text {
        thread::sleep(Duration::from_millis(25));
        if let Some(_guard) = ClipboardGuard::open_with_retry() {
            write_clipboard_unicode_text_locked(&prev);
        }
    }

    let cleaned = tsl_desktop_core::clean_selected_text(captured_raw.as_deref().unwrap_or(""));
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

pub fn show_window_no_activate(window: &WebviewWindow, x: i32, y: i32, width: i32, height: i32) {
    if let Ok(raw_hwnd) = window.hwnd() {
        unsafe {
            let hwnd = HWND(raw_hwnd.0 as *mut c_void);
            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let desired = ex_style | (WS_EX_TOOLWINDOW.0 as isize);
            if desired != ex_style {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired);
            }
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                x,
                y,
                width.max(1),
                height.max(1),
                SWP_NOACTIVATE,
            );
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
    }
}

pub fn hide_window_force(window: &WebviewWindow) {
    if let Ok(raw_hwnd) = window.hwnd() {
        unsafe {
            let hwnd = HWND(raw_hwnd.0 as *mut c_void);
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
    }
    let _ = window.hide();
}

unsafe extern "system" fn mouse_hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let msg = wparam.0 as u32;
        if let Some(tx) = MOUSE_EVENT_TX.get() {
            let info = &*(lparam.0 as *const MSLLHOOKSTRUCT);
            match msg {
                WM_LBUTTONDOWN => {
                    let _ = tx.send(MouseEvent::LeftDown {
                        x: info.pt.x,
                        y: info.pt.y,
                    });
                }
                WM_LBUTTONUP => {
                    let _ = tx.send(MouseEvent::LeftUp {
                        x: info.pt.x,
                        y: info.pt.y,
                    });
                }
                WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_MOUSEWHEEL => {
                    let _ = tx.send(MouseEvent::OtherDownOrWheel {
                        x: info.pt.x,
                        y: info.pt.y,
                    });
                }
                _ => {}
            }
        }
    }
    CallNextHookEx(None, code, wparam, lparam)
}

pub fn start_mouse_selection_hook(app: AppHandle) {
    let (tx, rx) = mpsc::channel::<MouseEvent>();
    if MOUSE_EVENT_TX.set(tx).is_err() {
        return;
    }

    let own_pid = std::process::id();

    // Dedicated worker thread processes selection gestures off the hook thread.
    let worker_app = app.clone();
    thread::spawn(move || {
        let mut last_down: Option<(i32, i32, Instant)> = None;
        let mut last_up: Option<(i32, i32, Instant)> = None;

        while let Ok(ev) = rx.recv() {
            match ev {
                MouseEvent::OtherDownOrWheel { x, y } => {
                    if !is_point_in_trigger(x, y) {
                        hide_trigger_now(&worker_app);
                    }
                }
                MouseEvent::LeftDown { x, y } => {
                    let inside_trigger = is_point_in_trigger(x, y);
                    if !inside_trigger {
                        hide_trigger_now(&worker_app);
                    }
                    last_down = Some((x, y, Instant::now()));
                }
                MouseEvent::LeftUp { x, y } => {
                    if is_point_in_trigger(x, y) {
                        continue;
                    }

                    let now = Instant::now();
                    let is_drag = last_down.is_some_and(|(dx, dy, _)| {
                        let dist_x = (x - dx).abs();
                        let dist_y = (y - dy).abs();
                        dist_x >= 10 || dist_y >= 10
                    });
                    let is_double_click = last_up.is_some_and(|(ux, uy, ts)| {
                        now.duration_since(ts) <= Duration::from_millis(450)
                            && (x - ux).abs() <= 8
                            && (y - uy).abs() <= 8
                    });
                    last_up = Some((x, y, now));

                    if !is_drag && !is_double_click {
                        continue;
                    }

                    let (enabled, trigger_mode, skip_terminals) = {
                        let state = worker_app.state::<AppState>();
                        let guard = match state.runtime.lock() {
                            Ok(g) => g,
                            Err(_) => continue,
                        };
                        (
                            guard.auto_selection_enabled,
                            guard.selection_trigger_mode.clone(),
                            guard.skip_terminals,
                        )
                    };

                    if !enabled || is_any_modifier_pressed() {
                        continue;
                    }

                    // Do not interfere while snip overlay is visible.
                    if let Some(snip) = worker_app.get_webview_window("snip") {
                        if snip.is_visible().unwrap_or(false) {
                            continue;
                        }
                    }

                    if let Some((pid, exe_path)) = get_foreground_process_info() {
                        if pid == own_pid {
                            continue;
                        }
                        if skip_terminals && tsl_desktop_core::is_excluded_process(&exe_path) {
                            continue;
                        }
                    }

                    thread::sleep(Duration::from_millis(60));
                    let Some(text) = capture_selection_text() else {
                        continue;
                    };

                    let state = worker_app.state::<AppState>();
                    let nonce = state.lookup_nonce.fetch_add(1, Ordering::SeqCst);

                    if trigger_mode == "direct" {
                        show_popup_with_payload(&worker_app, text, "selection", x, y, nonce);
                    } else {
                        if let Ok(mut pending) = state.pending_selection.lock() {
                            *pending = Some(PendingSelection {
                                text,
                                anchor_x: x,
                                anchor_y: y,
                                source: "selection".to_string(),
                                nonce,
                            });
                        }
                        show_trigger_at_rect(&worker_app, x, y, TRIGGER_WIDTH, TRIGGER_HEIGHT);
                    }
                }
            }
        }
    });

    // Dedicated OS message-loop thread for WH_MOUSE_LL.
    thread::spawn(move || unsafe {
        let Ok(hook) = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_proc), None, 0) else {
            return;
        };
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).into() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        let _ = UnhookWindowsHookEx(hook);
    });
}

fn hide_trigger_now(app: &AppHandle) {
    crate::hide_trigger_window(app);
}

fn encode_rgba_png_data_url(rgba: &[u8], width: u32, height: u32) -> Result<String, String> {
    let mut buf = Vec::new();
    {
        let mut encoder = png::Encoder::new(Cursor::new(&mut buf), width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("PNG 编码头失败: {e}"))?;
        writer
            .write_image_data(rgba)
            .map_err(|e| format!("PNG 写入失败: {e}"))?;
    }
    Ok(format!(
        "data:image/png;base64,{}",
        BASE64_STANDARD.encode(&buf)
    ))
}

pub fn capture_active_monitor() -> Result<(CapturedMonitor, String), String> {
    unsafe {
        let (cx, cy) = get_cursor_pos();
        let monitor = MonitorFromPoint(POINT { x: cx, y: cy }, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return Err("无法获取当前显示器信息".to_string());
        }

        let rect: RECT = info.rcMonitor;
        let width = (rect.right - rect.left).max(1) as u32;
        let height = (rect.bottom - rect.top).max(1) as u32;

        let hdc_screen = GetDC(None);
        if hdc_screen.0.is_null() {
            return Err("无法获取屏幕 DC".to_string());
        }

        let hdc_mem = CreateCompatibleDC(hdc_screen);
        if hdc_mem.0.is_null() {
            ReleaseDC(None, hdc_screen);
            return Err("无法创建内存 DC".to_string());
        }

        let hbmp = CreateCompatibleBitmap(hdc_screen, width as i32, height as i32);
        if hbmp.0.is_null() {
            let _ = DeleteDC(hdc_mem);
            ReleaseDC(None, hdc_screen);
            return Err("无法创建截图位图".to_string());
        }

        let old_obj = SelectObject(hdc_mem, hbmp);
        let blt_ok = BitBlt(
            hdc_mem,
            0,
            0,
            width as i32,
            height as i32,
            hdc_screen,
            rect.left,
            rect.top,
            SRCCOPY | CAPTUREBLT,
        )
        .is_ok();

        let mut bi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width as i32,
                biHeight: -(height as i32), // Top-down rows
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bgra = vec![0u8; (width * height * 4) as usize];
        let lines_copied = if blt_ok {
            GetDIBits(
                hdc_mem,
                hbmp,
                0,
                height,
                Some(bgra.as_mut_ptr() as *mut c_void),
                &mut bi,
                DIB_RGB_COLORS,
            )
        } else {
            0
        };

        SelectObject(hdc_mem, old_obj);
        let _ = DeleteObject(hbmp);
        let _ = DeleteDC(hdc_mem);
        ReleaseDC(None, hdc_screen);

        if !blt_ok || lines_copied == 0 {
            return Err("屏幕截图失败（请确认未被系统锁屏或受保护窗口拦截）".to_string());
        }

        // Convert BGRA -> opaque RGBA
        for px in bgra.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }

        let data_url = encode_rgba_png_data_url(&bgra, width, height)?;
        Ok((
            CapturedMonitor {
                rgba: bgra,
                width,
                height,
                mon_left: rect.left,
                mon_top: rect.top,
                mon_width: width as i32,
                mon_height: height as i32,
            },
            data_url,
        ))
    }
}

fn upscale_rgba_2x(src: &[u8], w: u32, h: u32) -> (Vec<u8>, u32, u32) {
    let nw = w * 2;
    let nh = h * 2;
    let mut dst = vec![0u8; (nw * nh * 4) as usize];

    for dy in 0..nh {
        let sy = (dy as f32) * 0.5;
        let y0 = (sy.floor() as u32).min(h - 1);
        let y1 = (y0 + 1).min(h - 1);
        let wy = sy - y0 as f32;

        for dx in 0..nw {
            let sx = (dx as f32) * 0.5;
            let x0 = (sx.floor() as u32).min(w - 1);
            let x1 = (x0 + 1).min(w - 1);
            let wx = sx - x0 as f32;

            let i00 = ((y0 * w + x0) * 4) as usize;
            let i10 = ((y0 * w + x1) * 4) as usize;
            let i01 = ((y1 * w + x0) * 4) as usize;
            let i11 = ((y1 * w + x1) * 4) as usize;
            let di = ((dy * nw + dx) * 4) as usize;

            for c in 0..4 {
                let top = src[i00 + c] as f32 * (1.0 - wx) + src[i10 + c] as f32 * wx;
                let bot = src[i01 + c] as f32 * (1.0 - wx) + src[i11 + c] as f32 * wx;
                dst[di + c] = (top * (1.0 - wy) + bot * wy).round().clamp(0.0, 255.0) as u8;
            }
        }
    }

    (dst, nw, nh)
}

pub fn run_windows_ocr(rgba: &[u8], width: u32, height: u32) -> Result<String, String> {
    let (ocr_rgba, ocr_w, ocr_h) = if width < 220 || height < 80 {
        upscale_rgba_2x(rgba, width, height)
    } else {
        (rgba.to_vec(), width, height)
    };

    thread::spawn(move || -> Result<String, String> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }

        let res = (|| -> Result<String, String> {
            let writer = DataWriter::new().map_err(|e| format!("初始化 OCR 缓冲区失败: {e}"))?;
            writer
                .WriteBytes(&ocr_rgba)
                .map_err(|e| format!("写入 OCR 图像失败: {e}"))?;
            let buffer = writer
                .DetachBuffer()
                .map_err(|e| format!("分离 OCR 缓冲区失败: {e}"))?;

            let bitmap = SoftwareBitmap::CreateCopyWithAlphaFromBuffer(
                &buffer,
                BitmapPixelFormat::Rgba8,
                ocr_w as i32,
                ocr_h as i32,
                BitmapAlphaMode::Premultiplied,
            )
            .map_err(|e| format!("构建 OCR 位图失败: {e}"))?;

            let engine = Language::CreateLanguage(&HSTRING::from("en-US"))
                .ok()
                .filter(|lang| OcrEngine::IsLanguageSupported(lang).unwrap_or(false))
                .and_then(|lang| OcrEngine::TryCreateFromLanguage(&lang).ok())
                .or_else(|| OcrEngine::TryCreateFromUserProfileLanguages().ok())
                .ok_or_else(|| {
                    "系统未安装可用的 Windows 离线 OCR 语言包（请在 Windows 设置 → 时间和语言中添加英语语言包）。".to_string()
                })?;

            let ocr_result = engine
                .RecognizeAsync(&bitmap)
                .map_err(|e| format!("启动 OCR 识别失败: {e}"))?
                .get()
                .map_err(|e| format!("OCR 识别失败: {e}"))?;

            let lines_view = ocr_result
                .Lines()
                .map_err(|e| format!("读取 OCR 文本行失败: {e}"))?;
            let count = lines_view
                .Size()
                .map_err(|e| format!("读取 OCR 行数失败: {e}"))?;

            let mut lines = Vec::with_capacity(count as usize);
            for i in 0..count {
                if let Ok(line) = lines_view.GetAt(i) {
                    if let Ok(text) = line.Text() {
                        lines.push(text.to_string_lossy());
                    }
                }
            }

            Ok(tsl_desktop_core::join_ocr_lines(&lines))
        })();

        unsafe {
            CoUninitialize();
        }
        res
    })
    .join()
    .map_err(|_| "OCR 后台线程异常退出".to_string())?
}

const RUN_SUBKEY: windows::core::PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
const RUN_VALUE_NAME: windows::core::PCWSTR = w!("TSL-in-AI");

pub fn get_autostart() -> bool {
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, RUN_SUBKEY, 0, KEY_READ, &mut hkey).is_err() {
            return false;
        }
        let mut value_type = REG_VALUE_TYPE::default();
        let mut size: u32 = 0;
        let status = RegQueryValueExW(
            hkey,
            RUN_VALUE_NAME,
            None,
            Some(&mut value_type),
            None,
            Some(&mut size),
        );
        let _ = RegCloseKey(hkey);
        status.is_ok() && size > 0
    }
}

pub fn set_autostart(enabled: bool) -> Result<(), String> {
    unsafe {
        let mut hkey = HKEY::default();
        RegOpenKeyExW(HKEY_CURRENT_USER, RUN_SUBKEY, 0, KEY_WRITE, &mut hkey)
            .ok()
            .map_err(|e| format!("打开开机启动注册表失败: {e}"))?;

        let result = if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("无法获取当前程序路径: {e}"))?;
            let command = format!("\"{}\" --minimized", exe.display());
            let mut wide: Vec<u16> = command.encode_utf16().collect();
            wide.push(0);
            let bytes = std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2);
            RegSetValueExW(hkey, RUN_VALUE_NAME, 0, REG_SZ, Some(bytes))
                .ok()
                .map_err(|e| format!("写入开机启动项失败: {e}"))
        } else {
            let _ = RegDeleteValueW(hkey, RUN_VALUE_NAME);
            Ok(())
        };

        let _ = RegCloseKey(hkey);
        result
    }
}

const INET_SETTINGS_SUBKEY: PCWSTR =
    w!("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");

unsafe fn take_winhttp_string(ptr: PWSTR) -> Option<String> {
    if ptr.0.is_null() {
        return None;
    }
    let text = ptr
        .to_string()
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let _ = GlobalFree(HGLOBAL(ptr.0 as *mut c_void));
    text
}

unsafe fn read_registry_dword(hkey: HKEY, name: PCWSTR) -> Option<u32> {
    let mut value_type = REG_VALUE_TYPE::default();
    let mut buf = [0u8; 4];
    let mut size = buf.len() as u32;
    let status = RegQueryValueExW(
        hkey,
        name,
        None,
        Some(&mut value_type),
        Some(buf.as_mut_ptr()),
        Some(&mut size),
    );
    if status.is_ok() && value_type == REG_DWORD && size == 4 {
        Some(u32::from_le_bytes(buf))
    } else {
        None
    }
}

unsafe fn read_registry_string(hkey: HKEY, name: PCWSTR) -> Option<String> {
    let mut value_type = REG_VALUE_TYPE::default();
    let mut size: u32 = 0;
    if RegQueryValueExW(
        hkey,
        name,
        None,
        Some(&mut value_type),
        None,
        Some(&mut size),
    )
    .is_err()
        || size == 0
        || (value_type != REG_SZ && value_type != REG_EXPAND_SZ)
    {
        return None;
    }

    let mut buf = vec![0u8; size as usize];
    if RegQueryValueExW(
        hkey,
        name,
        None,
        Some(&mut value_type),
        Some(buf.as_mut_ptr()),
        Some(&mut size),
    )
    .is_err()
    {
        return None;
    }

    let u16_units: Vec<u16> = buf[..size as usize]
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    let text = String::from_utf16_lossy(&u16_units);
    let trimmed = text.trim_end_matches('\0').trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn resolve_proxy_from_registry(target_url: &str) -> Option<String> {
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, INET_SETTINGS_SUBKEY, 0, KEY_READ, &mut hkey).is_err() {
            return None;
        }
        let enabled = read_registry_dword(hkey, w!("ProxyEnable")).unwrap_or(0);
        let result = if enabled == 1 {
            read_registry_string(hkey, w!("ProxyServer")).and_then(|proxy| {
                let bypass = read_registry_string(hkey, w!("ProxyOverride"));
                tsl_desktop_core::resolve_windows_proxy_for_url(
                    target_url,
                    &proxy,
                    bypass.as_deref(),
                )
            })
        } else {
            None
        };
        let _ = RegCloseKey(hkey);
        result
    }
}

pub fn resolve_system_proxy_for_url(target_url: &str) -> Option<String> {
    if tsl_desktop_core::is_loopback_url(target_url) {
        return None;
    }

    unsafe {
        let mut ie_cfg = WINHTTP_CURRENT_USER_IE_PROXY_CONFIG::default();
        if WinHttpGetIEProxyConfigForCurrentUser(&mut ie_cfg).is_ok() {
            let proxy_str = take_winhttp_string(ie_cfg.lpszProxy);
            let bypass_str = take_winhttp_string(ie_cfg.lpszProxyBypass);
            let pac_url = take_winhttp_string(ie_cfg.lpszAutoConfigUrl);

            if let Some(proxy) = proxy_str {
                return tsl_desktop_core::resolve_windows_proxy_for_url(
                    target_url,
                    &proxy,
                    bypass_str.as_deref(),
                );
            }

            if let Some(pac) = pac_url {
                let session = WinHttpOpen(
                    w!("TSL-in-AI-Desktop"),
                    WINHTTP_ACCESS_TYPE_NO_PROXY,
                    PCWSTR::null(),
                    PCWSTR::null(),
                    0,
                );
                if !session.is_null() {
                    let pac_hstr = HSTRING::from(pac.as_str());
                    let target_hstr = HSTRING::from(target_url);
                    let mut auto_opts = WINHTTP_AUTOPROXY_OPTIONS {
                        dwFlags: WINHTTP_AUTOPROXY_CONFIG_URL,
                        dwAutoDetectFlags: 0,
                        lpszAutoConfigUrl: PCWSTR(pac_hstr.as_ptr()),
                        lpvReserved: std::ptr::null_mut(),
                        dwReserved: 0,
                        fAutoLogonIfChallenged: Default::default(),
                    };
                    let mut proxy_info = WINHTTP_PROXY_INFO::default();
                    let res = WinHttpGetProxyForUrl(
                        session,
                        PCWSTR(target_hstr.as_ptr()),
                        &mut auto_opts,
                        &mut proxy_info,
                    );
                    let pac_proxy = take_winhttp_string(proxy_info.lpszProxy);
                    let pac_bypass = take_winhttp_string(proxy_info.lpszProxyBypass);
                    let _ = WinHttpCloseHandle(session);
                    if res.is_ok() && proxy_info.dwAccessType == WINHTTP_ACCESS_TYPE_NAMED_PROXY {
                        if let Some(proxy_val) = pac_proxy {
                            return tsl_desktop_core::resolve_windows_proxy_for_url(
                                target_url,
                                &proxy_val,
                                pac_bypass.as_deref(),
                            );
                        }
                    }
                }
            }

            return None;
        }
    }

    resolve_proxy_from_registry(target_url)
}
