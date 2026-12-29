use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

use crate::state::DesktopRuntimeConfig;

const ALLOWED_STORE_FILES: &[&str] = &[
    "settings.json",
    "cache.json",
    "mastered.json",
    "history.json",
];

fn validate_store_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if ALLOWED_STORE_FILES.contains(&trimmed) {
        Ok(trimmed.to_string())
    } else {
        Err(format!("Unsupported store file: {trimmed}"))
    }
}

fn store_path(app: &AppHandle, file_name: &str) -> Result<PathBuf, String> {
    let safe_name = validate_store_name(file_name)?;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data directory: {e}"))?;
    Ok(dir.join(safe_name))
}

pub fn read_store_file(app: &AppHandle, file_name: &str) -> Result<Option<String>, String> {
    let path = store_path(app, file_name)?;
    if !path.exists() {
        return Ok(None);
    }
    let content =
        fs::read_to_string(&path).map_err(|e| format!("Failed to read {file_name}: {e}"))?;
    Ok(Some(content))
}

pub fn write_store_file(app: &AppHandle, file_name: &str, content: &str) -> Result<(), String> {
    let path = store_path(app, file_name)?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, content.as_bytes())
        .map_err(|e| format!("Failed to write temp store file {file_name}: {e}"))?;

    if path.exists() {
        let _ = fs::remove_file(&path);
    }
    fs::rename(&tmp_path, &path)
        .map_err(|e| format!("Failed to finalize store file {file_name}: {e}"))?;
    Ok(())
}

pub fn load_runtime_config_from_settings(app: &AppHandle) -> DesktopRuntimeConfig {
    let raw = match read_store_file(app, "settings.json") {
        Ok(Some(text)) => text,
        _ => return DesktopRuntimeConfig::default(),
    };

    let parsed: serde_json::Value = match serde_json::from_str(&raw) {
        Ok(val) => val,
        Err(_) => return DesktopRuntimeConfig::default(),
    };

    let mut cfg = DesktopRuntimeConfig::default();
    if let Some(v) = parsed
        .get("autoSelectionEnabled")
        .and_then(|v| v.as_bool())
    {
        cfg.auto_selection_enabled = v;
    }
    if let Some(v) = parsed
        .get("selectionTriggerMode")
        .and_then(|v| v.as_str())
    {
        if v == "icon" || v == "direct" {
            cfg.selection_trigger_mode = v.to_string();
        }
    }
    if let Some(v) = parsed.get("lookupShortcut").and_then(|v| v.as_str()) {
        if !v.trim().is_empty() {
            cfg.lookup_shortcut = v.trim().to_string();
        }
    }
    if let Some(v) = parsed.get("snipShortcut").and_then(|v| v.as_str()) {
        if !v.trim().is_empty() {
            cfg.snip_shortcut = v.trim().to_string();
        }
    }
    if let Some(v) = parsed.get("skipTerminals").and_then(|v| v.as_bool()) {
        cfg.skip_terminals = v;
    }
    if let Some(v) = parsed.get("startMinimized").and_then(|v| v.as_bool()) {
        cfg.start_minimized = v;
    }
    if let Some(v) = parsed.get("autoCheckUpdates").and_then(|v| v.as_bool()) {
        cfg.auto_check_updates = v;
    }

    cfg
}

pub fn persist_auto_selection_flag(app: &AppHandle, enabled: bool) {
    let existing = read_store_file(app, "settings.json")
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok());

    let mut obj = match existing {
        Some(serde_json::Value::Object(map)) => map,
        _ => serde_json::Map::new(),
    };
    obj.insert(
        "autoSelectionEnabled".to_string(),
        serde_json::Value::Bool(enabled),
    );
    if let Ok(serialized) = serde_json::to_string_pretty(&serde_json::Value::Object(obj)) {
        let _ = write_store_file(app, "settings.json", &serialized);
    }
}
