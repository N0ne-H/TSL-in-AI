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
    pub remote_client: reqwest::Client,
}

impl AppState {
    pub fn new(initial_runtime: DesktopRuntimeConfig) -> Self {
        let local_client = reqwest::Client::builder()
            .no_proxy()
            .tcp_nodelay(true)
            .pool_idle_timeout(std::time::Duration::from_secs(90))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let remote_client = reqwest::Client::builder()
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
            remote_client,
        }
    }

    pub fn client_for_url(&self, url: &str) -> &reqwest::Client {
        if tsl_desktop_core::is_loopback_url(url) {
            &self.local_client
        } else {
            &self.remote_client
        }
    }
}
