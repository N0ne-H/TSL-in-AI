use crate::state::CapturedMonitor;
use tauri::{AppHandle, WebviewWindow};

#[derive(Debug, Clone, Copy)]
pub struct MonitorRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

#[cfg(not(windows))]
mod stub;
#[cfg(not(windows))]
pub use stub::*;

/// Shared helper to ensure platform modules expose consistent types.
#[allow(dead_code)]
pub fn _assert_signature_compatibility(_app: AppHandle, _win: &WebviewWindow, _cap: &CapturedMonitor) {}
