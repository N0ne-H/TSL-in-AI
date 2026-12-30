use std::collections::HashMap;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::oneshot;

use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyRequest {
    pub method: String,
    pub url: String,
    pub headers: HashMap<String, String>,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyJsonResponse {
    pub status: u16,
    pub status_text: String,
    pub headers: HashMap<String, String>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStreamMeta {
    pub status: u16,
    pub status_text: String,
    pub headers: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamChunkEvent {
    stream_id: String,
    chunk_base64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamEndEvent {
    stream_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamErrorEvent {
    stream_id: String,
    message: String,
}

async fn build_request_builder(
    state: &AppState,
    req: &ProxyRequest,
    timeout_secs: u64,
) -> Result<reqwest::RequestBuilder, String> {
    let method = Method::from_bytes(req.method.trim().to_ascii_uppercase().as_bytes())
        .map_err(|e| format!("Invalid HTTP method: {e}"))?;

    let mut headers = HeaderMap::new();
    for (k, v) in &req.headers {
        if let (Ok(name), Ok(val)) = (
            HeaderName::from_bytes(k.as_bytes()),
            HeaderValue::from_str(v),
        ) {
            headers.insert(name, val);
        }
    }

    let target_url = tsl_desktop_core::normalize_loopback_url(&req.url);
    let (client, _) = state.resolve_remote_client_async(&target_url).await;
    let mut builder = client
        .request(method, &target_url)
        .headers(headers)
        .timeout(Duration::from_secs(timeout_secs));

    if let Some(body) = &req.body {
        builder = builder.body(body.clone());
    }

    Ok(builder)
}

fn collect_response_headers(headers: &HeaderMap) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for (name, val) in headers.iter() {
        if let Ok(text) = val.to_str() {
            out.insert(name.as_str().to_ascii_lowercase(), text.to_string());
        }
    }
    out
}

#[tauri::command]
pub async fn http_json_request(
    state: State<'_, AppState>,
    request: ProxyRequest,
) -> Result<ProxyJsonResponse, String> {
    let builder = build_request_builder(&state, &request, 60).await?;
    let res = builder.send().await.map_err(|e| format!("{e}"))?;
    let status = res.status().as_u16();
    let status_text = res
        .status()
        .canonical_reason()
        .unwrap_or("")
        .to_string();
    let headers = collect_response_headers(res.headers());
    let body = res.text().await.map_err(|e| format!("{e}"))?;

    Ok(ProxyJsonResponse {
        status,
        status_text,
        headers,
        body,
    })
}

#[tauri::command]
pub async fn http_stream_start(
    app: AppHandle,
    state: State<'_, AppState>,
    stream_id: String,
    request: ProxyRequest,
) -> Result<ProxyStreamMeta, String> {
    let builder = build_request_builder(&state, &request, 90).await?;
    let res = builder.send().await.map_err(|e| format!("{e}"))?;
    let status = res.status().as_u16();
    let status_text = res
        .status()
        .canonical_reason()
        .unwrap_or("")
        .to_string();
    let headers = collect_response_headers(res.headers());

    let (cancel_tx, mut cancel_rx) = oneshot::channel::<()>();
    {
        let mut streams = state
            .active_streams
            .lock()
            .map_err(|_| "Stream map lock poisoned".to_string())?;
        if let Some(prev) = streams.insert(stream_id.clone(), cancel_tx) {
            let _ = prev.send(());
        }
    }

    let app_clone = app.clone();
    let sid = stream_id.clone();
    tauri::async_runtime::spawn(async move {
        let mut byte_stream = res.bytes_stream();
        loop {
            tokio::select! {
                _ = &mut cancel_rx => {
                    break;
                }
                next_item = byte_stream.next() => {
                    match next_item {
                        Some(Ok(bytes)) => {
                            if !bytes.is_empty() {
                                let _ = app_clone.emit(
                                    "llm-stream-chunk",
                                    StreamChunkEvent {
                                        stream_id: sid.clone(),
                                        chunk_base64: BASE64_STANDARD.encode(&bytes),
                                    },
                                );
                            }
                        }
                        Some(Err(err)) => {
                            let _ = app_clone.emit(
                                "llm-stream-error",
                                StreamErrorEvent {
                                    stream_id: sid.clone(),
                                    message: format!("{err}"),
                                },
                            );
                            if let Ok(mut streams) = app_clone.state::<AppState>().active_streams.lock() {
                                streams.remove(&sid);
                            }
                            return;
                        }
                        None => {
                            break;
                        }
                    }
                }
            }
        }

        if let Ok(mut streams) = app_clone.state::<AppState>().active_streams.lock() {
            streams.remove(&sid);
        }
        let _ = app_clone.emit(
            "llm-stream-end",
            StreamEndEvent {
                stream_id: sid.clone(),
            },
        );
    });

    Ok(ProxyStreamMeta {
        status,
        status_text,
        headers,
    })
}

#[tauri::command]
pub fn http_stream_cancel(state: State<'_, AppState>, stream_id: String) -> Result<(), String> {
    let mut streams = state
        .active_streams
        .lock()
        .map_err(|_| "Stream map lock poisoned".to_string())?;
    if let Some(tx) = streams.remove(&stream_id) {
        let _ = tx.send(());
    }
    Ok(())
}
