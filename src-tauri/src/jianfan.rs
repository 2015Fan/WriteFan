//! 笺帆 M0：连接管理、连通性/工具探测、流式对话、导出。
//!
//! 这一层与 Textus 原有的 AI 栈完全隔离：自己的存储文件、自己的命令前缀
//! （`jf_`），方便后续把编辑器搬过来时逐层替换。

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

const STORE_FILE: &str = "jianfan.json";
const SECRET_FILE: &str = "jianfan_secrets.json";

// ---------------------------------------------------------------- 数据模型

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub id: String,
    pub name: String,
    /// "openai" | "anthropic"
    pub protocol: String,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub proxy: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Store {
    #[serde(default)]
    pub connections: Vec<Connection>,
    #[serde(default)]
    pub active_id: String,
    #[serde(default)]
    pub prompt_tokens: u64,
    #[serde(default)]
    pub completion_tokens: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StoreView {
    pub connections: Vec<Connection>,
    pub active_id: String,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub protocol: String,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub proxy: String,
    #[serde(default)]
    pub api_key: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TestStep {
    pub name: String,
    pub ok: bool,
    pub detail: String,
}

#[derive(Deserialize, Clone)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

// ---------------------------------------------------------------- 存储

fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join(STORE_FILE))
}

fn load_store(app: &AppHandle) -> Store {
    let path = match store_path(app) {
        Ok(p) => p,
        Err(_) => return Store::default(),
    };
    match std::fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => Store::default(),
    }
}

fn save_store(app: &AppHandle, store: &Store) -> Result<(), String> {
    let path = store_path(app)?;
    let raw = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    std::fs::write(&path, raw).map_err(|e| e.to_string())
}

/// Key 进 Windows 凭据管理器：服务名固定，用户名是连接 id。
/// 明文文件只做旧版迁移来源，读写都走这里。
const KEYRING_SERVICE: &str = "com.catvinci.textus.jianfan";

fn key_entry(id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, id).map_err(|e| format!("系统凭据管理器不可用：{e}"))
}

fn secrets_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join(SECRET_FILE))
}

/// 旧版遗留的明文 key，读一次就删。
fn legacy_secrets(app: &AppHandle) -> HashMap<String, String> {
    let path = match secrets_path(app) {
        Ok(p) => p,
        Err(_) => return HashMap::new(),
    };
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn get_key(app: &AppHandle, id: &str) -> Option<String> {
    if let Some(key) = key_entry(id)
        .ok()
        .and_then(|entry| entry.get_password().ok())
        .filter(|key| !key.is_empty())
    {
        return Some(key);
    }
    let legacy = legacy_secrets(app).remove(id);
    if let Some(key) = &legacy {
        let _ = set_key(id, key);
        let _ = std::fs::remove_file(secrets_path(app).unwrap_or_default());
    }
    legacy
}

fn set_key(id: &str, key: &str) -> Result<(), String> {
    key_entry(id)?
        .set_password(key)
        .map_err(|e| format!("写入凭据管理器失败：{e}"))
}

fn delete_key(id: &str) -> Result<(), String> {
    match key_entry(id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("删除凭据失败：{e}")),
    }
}

// ---------------------------------------------------------------- 工具

fn openai_url(base: &str) -> String {
    let b = base.trim_end_matches('/');
    if b.ends_with("/chat/completions") {
        b.to_string()
    } else {
        format!("{b}/chat/completions")
    }
}

fn anthropic_url(base: &str) -> String {
    let b = base.trim_end_matches('/');
    if b.ends_with("/messages") {
        b.to_string()
    } else {
        format!("{b}/messages")
    }
}

fn models_url(base: &str) -> String {
    let b = base.trim_end_matches('/');
    if b.ends_with("/models") {
        b.to_string()
    } else {
        format!("{b}/models")
    }
}

fn client(proxy: &str) -> Result<reqwest::Client, String> {
    let mut b = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .user_agent("VerseWind/0.1");
    if !proxy.trim().is_empty() {
        b = b.proxy(reqwest::Proxy::all(proxy.trim()).map_err(|e| e.to_string())?);
    }
    b.build().map_err(|e| e.to_string())
}

fn estimate_tokens(text: &str) -> u64 {
    // 中文约 1 字 ≈ 1 token，英文约 4 字符 ≈ 1 token；取中间值估算。
    (text.chars().count() as u64 + 3) / 4 * 3
}

// ---------------------------------------------------------------- 连接命令

#[tauri::command]
pub fn jf_connections(app: AppHandle) -> StoreView {
    let s = load_store(&app);
    StoreView {
        connections: s.connections,
        active_id: s.active_id,
        prompt_tokens: s.prompt_tokens,
        completion_tokens: s.completion_tokens,
    }
}

#[tauri::command]
pub fn jf_save_connection(app: AppHandle, input: ConnectionInput) -> Result<StoreView, String> {
    let mut store = load_store(&app);
    let id = match input.id.clone() {
        Some(id) if !id.trim().is_empty() => id,
        _ => format!("c_{}", &uuid::Uuid::new_v4().simple().to_string()[..8]),
    };
    let conn = Connection {
        id: id.clone(),
        name: input.name.trim().to_string(),
        protocol: if input.protocol == "anthropic" {
            "anthropic".into()
        } else {
            "openai".into()
        },
        base_url: input.base_url.trim().trim_end_matches('/').to_string(),
        model: input.model.trim().to_string(),
        proxy: input.proxy.trim().to_string(),
    };
    match store.connections.iter_mut().find(|c| c.id == id) {
        Some(slot) => *slot = conn,
        None => store.connections.push(conn),
    }
    if let Some(key) = input.api_key {
        if key.trim().is_empty() {
            delete_key(&id)?;
        } else {
            set_key(&id, key.trim())?;
        }
    }
    if store.active_id.is_empty() {
        store.active_id = id;
    }
    save_store(&app, &store)?;
    Ok(StoreView {
        connections: store.connections,
        active_id: store.active_id,
        prompt_tokens: store.prompt_tokens,
        completion_tokens: store.completion_tokens,
    })
}

#[tauri::command]
pub fn jf_delete_connection(app: AppHandle, id: String) -> Result<StoreView, String> {
    let mut store = load_store(&app);
    store.connections.retain(|c| c.id != id);
    if store.active_id == id {
        store.active_id = store.connections.first().map(|c| c.id.clone()).unwrap_or_default();
    }
    let _ = delete_key(&id);
    save_store(&app, &store)?;
    Ok(StoreView {
        connections: store.connections,
        active_id: store.active_id,
        prompt_tokens: store.prompt_tokens,
        completion_tokens: store.completion_tokens,
    })
}

#[tauri::command]
pub fn jf_set_active(app: AppHandle, id: String) -> Result<(), String> {
    let mut store = load_store(&app);
    store.active_id = id;
    save_store(&app, &store)
}

#[tauri::command]
pub fn jf_has_key(app: AppHandle, id: String) -> bool {
    get_key(&app, &id).is_some()
}

// ---------------------------------------------------------------- 模型列表

#[tauri::command]
pub async fn jf_list_models(app: AppHandle, id: String) -> Result<Vec<String>, String> {
    let store = load_store(&app);
    let conn = store
        .connections
        .iter()
        .find(|c| c.id == id)
        .cloned()
        .ok_or("连接不存在")?;
    let key = get_key(&app, &conn.id).ok_or("还没有填写 API Key")?;
    let http = client(&conn.proxy)?;
    let url = models_url(&conn.base_url);

    let mut req = http.get(url).bearer_auth(&key);
    if conn.protocol == "anthropic" {
        req = http
            .get(models_url(&conn.base_url))
            .header("x-api-key", &key)
            .header("anthropic-version", "2023-06-01");
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("{status}: {body}"));
    }
    let list = body["data"]
        .as_array()
        .or_else(|| body["models"].as_array())
        .cloned()
        .unwrap_or_default();
    let mut out: Vec<String> = list
        .iter()
        .filter_map(|m| {
            m["id"]
                .as_str()
                .or_else(|| m["name"].as_str())
                .map(|s| s.to_string())
        })
        .collect();
    out.sort();
    out.dedup();
    Ok(out)
}

// ---------------------------------------------------------------- 连接测试

async fn post_json(
    http: &reqwest::Client,
    conn: &Connection,
    key: &str,
    body: Value,
) -> Result<(u16, Value), String> {
    let req = if conn.protocol == "anthropic" {
        http.post(anthropic_url(&conn.base_url))
            .header("x-api-key", key)
            .header("anthropic-version", "2023-06-01")
            .json(&body)
    } else {
        http.post(openai_url(&conn.base_url))
            .bearer_auth(key)
            .json(&body)
    };
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_str(&text).unwrap_or(json!({ "raw": text }));
    Ok((status, value))
}

fn tool_probe_body(conn: &Connection, model: &str, with_tools: bool) -> Value {
    if conn.protocol == "anthropic" {
        let mut body = json!({
            "model": model,
            "max_tokens": 32,
            "messages": [{ "role": "user", "content": "调用 ping 工具，value 填 1。" }]
        });
        if with_tools {
            body["tools"] = json!([{
                "name": "ping",
                "description": "回传一个数字",
                "input_schema": {
                    "type": "object",
                    "properties": { "value": { "type": "number" } },
                    "required": ["value"]
                }
            }]);
        }
        body
    } else {
        let mut body = json!({
            "model": model,
            "max_tokens": 32,
            "messages": [{ "role": "user", "content": "调用 ping 工具，value 填 1。" }]
        });
        if with_tools {
            body["tools"] = json!([{
                "type": "function",
                "function": {
                    "name": "ping",
                    "description": "回传一个数字",
                    "parameters": {
                        "type": "object",
                        "properties": { "value": { "type": "number" } },
                        "required": ["value"]
                    }
                }
            }]);
        }
        body
    }
}

fn has_tool_call(conn: &Connection, value: &Value) -> bool {
    if conn.protocol == "anthropic" {
        value["content"]
            .as_array()
            .map(|arr| arr.iter().any(|b| b["type"] == "tool_use"))
            .unwrap_or(false)
    } else {
        value["choices"][0]["message"]["tool_calls"]
            .as_array()
            .map(|a| !a.is_empty())
            .unwrap_or(false)
    }
}

#[tauri::command]
pub async fn jf_test_connection(app: AppHandle, id: String) -> Result<Vec<TestStep>, String> {
    let store = load_store(&app);
    let conn = store
        .connections
        .iter()
        .find(|c| c.id == id)
        .cloned()
        .ok_or("连接不存在")?;
    let key = get_key(&app, &conn.id).ok_or("还没有填写 API Key")?;
    let http = client(&conn.proxy)?;
    let mut steps = Vec::new();

    // 1. 对话
    let body = tool_probe_body(&conn, &conn.model, false);
    match post_json(&http, &conn, &key, body).await {
        Ok((status, _value)) if (200..300).contains(&status) => {
            steps.push(TestStep {
                name: "对话".into(),
                ok: true,
                detail: format!("模型 {} 已响应", conn.model),
            });
        }
        Ok((status, value)) => {
            steps.push(TestStep {
                name: "对话".into(),
                ok: false,
                detail: format!("HTTP {status}: {}", short(&value)),
            });
            return Ok(steps);
        }
        Err(e) => {
            steps.push(TestStep {
                name: "对话".into(),
                ok: false,
                detail: e,
            });
            return Ok(steps);
        }
    }

    // 2. 工具调用
    let body = tool_probe_body(&conn, &conn.model, true);
    match post_json(&http, &conn, &key, body).await {
        Ok((status, value)) if (200..300).contains(&status) => {
            let ok = has_tool_call(&conn, &value);
            steps.push(TestStep {
                name: "工具调用".into(),
                ok,
                detail: if ok {
                    "支持结构化生成".into()
                } else {
                    "模型没有返回工具调用，长篇分节可能失败".into()
                },
            });
        }
        Ok((status, value)) => steps.push(TestStep {
            name: "工具调用".into(),
            ok: false,
            detail: format!("HTTP {status}: {}", short(&value)),
        }),
        Err(e) => steps.push(TestStep {
            name: "工具调用".into(),
            ok: false,
            detail: e,
        }),
    }

    Ok(steps)
}

fn short(value: &Value) -> String {
    let s = value.to_string();
    if s.chars().count() > 180 {
        format!("{}…", s.chars().take(180).collect::<String>())
    } else {
        s
    }
}

// ---------------------------------------------------------------- 流式对话

static CANCEL: std::sync::LazyLock<Mutex<HashSet<String>>> =
    std::sync::LazyLock::new(|| Mutex::new(HashSet::new()));

#[tauri::command]
pub fn jf_cancel(stream_id: String) {
    if let Ok(mut set) = CANCEL.lock() {
        set.insert(stream_id);
    }
}

fn cancelled(id: &str) -> bool {
    CANCEL
        .lock()
        .map(|set| set.contains(id))
        .unwrap_or(false)
}

#[tauri::command]
pub async fn jf_chat(
    app: AppHandle,
    conn_id: Option<String>,
    messages: Vec<ChatMessage>,
    stream_id: String,
) -> Result<(), String> {
    let store = load_store(&app);
    let id = conn_id.unwrap_or_else(|| store.active_id.clone());
    let conn = store
        .connections
        .iter()
        .find(|c| c.id == id)
        .cloned()
        .ok_or("还没有可用的连接，请先在设置里添加")?;
    let key = get_key(&app, &conn.id).ok_or("这条连接还没有填写 API Key")?;
    let http = client(&conn.proxy)?;

    if conn.protocol == "anthropic" {
        stream_anthropic(&app, &http, &conn, &key, &messages, &stream_id).await
    } else {
        stream_openai(&app, &http, &conn, &key, &messages, &stream_id).await
    }
}

async fn stream_openai(
    app: &AppHandle,
    http: &reqwest::Client,
    conn: &Connection,
    key: &str,
    messages: &[ChatMessage],
    stream_id: &str,
) -> Result<(), String> {
    let body = json!({
        "model": conn.model,
        "stream": true,
        "max_tokens": 8192,
        "messages": messages.iter().map(|m| json!({ "role": m.role, "content": m.content })).collect::<Vec<_>>(),
    });
    let resp = http
        .post(openai_url(&conn.base_url))
        .bearer_auth(key)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        let msg = format!("HTTP {status}: {text}");
        let _ = app.emit("jf://error", json!({ "streamId": stream_id, "message": msg }));
        return Ok(());
    }

    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut out_chars: u64 = 0;
    while let Some(chunk) = stream.next().await {
        if cancelled(stream_id) {
            break;
        }
        let chunk = match chunk {
            Ok(c) => c,
            Err(e) => {
                let _ = app.emit(
                    "jf://error",
                    json!({ "streamId": stream_id, "message": e.to_string() }),
                );
                return Ok(());
            }
        };
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(pos) = buf.find('\n') {
            let line: String = buf.drain(..=pos).collect();
            let line = line.trim();
            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();
                if data == "[DONE]" {
                    finish(app, conn, stream_id, out_chars, 0);
                    return Ok(());
                }
                if let Ok(v) = serde_json::from_str::<Value>(data) {
                    if let Some(t) = v["choices"][0]["delta"]["content"].as_str() {
                        if !t.is_empty() {
                            out_chars += t.chars().count() as u64;
                            let _ = app.emit(
                                "jf://delta",
                                json!({ "streamId": stream_id, "text": t }),
                            );
                        }
                    }
                    if let Some(pt) = v["usage"]["prompt_tokens"].as_u64() {
                        let ct = v["usage"]["completion_tokens"].as_u64().unwrap_or(0);
                        finish(app, conn, stream_id, out_chars, pt + ct);
                        return Ok(());
                    }
                }
            }
        }
    }
    finish(app, conn, stream_id, out_chars, 0);
    Ok(())
}

async fn stream_anthropic(
    app: &AppHandle,
    http: &reqwest::Client,
    conn: &Connection,
    key: &str,
    messages: &[ChatMessage],
    stream_id: &str,
) -> Result<(), String> {
    let system: Vec<&str> = messages
        .iter()
        .filter(|m| m.role == "system")
        .map(|m| m.content.as_str())
        .collect();
    let mut body = json!({
        "model": conn.model,
        "max_tokens": 8192,
        "stream": true,
        "messages": messages.iter().filter(|m| m.role != "system")
            .map(|m| json!({ "role": m.role, "content": m.content }))
            .collect::<Vec<_>>(),
    });
    if !system.is_empty() {
        body["system"] = json!(system.join("\n"));
    }
    let resp = http
        .post(anthropic_url(&conn.base_url))
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        let _ = app.emit(
            "jf://error",
            json!({ "streamId": stream_id, "message": format!("HTTP {status}: {text}") }),
        );
        return Ok(());
    }
    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut out_chars = 0u64;
    while let Some(chunk) = stream.next().await {
        if cancelled(stream_id) {
            break;
        }
        let chunk = match chunk {
            Ok(c) => c,
            Err(e) => {
                let _ = app.emit(
                    "jf://error",
                    json!({ "streamId": stream_id, "message": e.to_string() }),
                );
                return Ok(());
            }
        };
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(pos) = buf.find('\n') {
            let line: String = buf.drain(..=pos).collect();
            let line = line.trim();
            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();
                if let Ok(v) = serde_json::from_str::<Value>(data) {
                    if v["type"] == "content_block_delta" {
                        if let Some(t) = v["delta"]["text"].as_str() {
                            out_chars += t.chars().count() as u64;
                            let _ = app.emit(
                                "jf://delta",
                                json!({ "streamId": stream_id, "text": t }),
                            );
                        }
                    }
                    if v["type"] == "message_stop" {
                        finish(app, conn, stream_id, out_chars, 0);
                        return Ok(());
                    }
                }
            }
        }
    }
    finish(app, conn, stream_id, out_chars, 0);
    Ok(())
}

fn finish(app: &AppHandle, conn: &Connection, stream_id: &str, out_chars: u64, usage: u64) {
    if let Ok(mut set) = CANCEL.lock() {
        set.remove(stream_id);
    }
    // 粗略记账：输出按字数估算（中文约 0.7 token/字）。
    let mut store = load_store(app);
    let tokens = if usage > 0 {
        usage
    } else {
        (out_chars * 7 + 9) / 10
    };
    store.completion_tokens = store.completion_tokens.saturating_add(tokens.max(1));
    let _ = save_store(app, &store);
    let _ = app.emit(
        "jf://done",
        json!({ "streamId": stream_id, "connectionId": conn.id, "tokens": tokens, "completionTokens": store.completion_tokens }),
    );
}

// ---------------------------------------------------------------- 导出

#[tauri::command]
pub fn jf_documents_dir(app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .document_dir()
        .map_err(|e| e.to_string())?
        .join("笺帆")
        .join("灵感");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn jf_save_text(path: String, text: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&p, text).map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().to_string())
}

/// 第一次落盘时避开同名文件，返回真正写入的路径。
#[tauri::command]
pub fn jf_save_new_text(path: String, text: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    let parent = p.parent().map(PathBuf::from).unwrap_or_default();
    std::fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let stem = p
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "未命名".to_string());
    let ext = p
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_else(|| "txt".to_string());
    let mut candidate = p.clone();
    let mut n = 2;
    while candidate.exists() {
        candidate = parent.join(format!("{stem} ({n}).{ext}"));
        n += 1;
    }
    std::fs::write(&candidate, text).map_err(|e| e.to_string())?;
    Ok(candidate.to_string_lossy().to_string())
}

// ---------------------------------------------------------------- M1：灵感链路

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompleteOut {
    pub text: String,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
}

/// 非流式补全：理解、提问、大纲、标疑这些小请求走这里。
#[tauri::command]
pub async fn jf_complete(
    app: AppHandle,
    conn_id: Option<String>,
    messages: Vec<ChatMessage>,
    max_tokens: Option<u32>,
) -> Result<CompleteOut, String> {
    let store = load_store(&app);
    let id = conn_id.unwrap_or_else(|| store.active_id.clone());
    let conn = store
        .connections
        .iter()
        .find(|c| c.id == id)
        .cloned()
        .ok_or("还没有可用的连接，请先在设置里添加")?;
    let key = get_key(&app, &conn.id).ok_or("这条连接还没有填写 API Key")?;
    let http = client(&conn.proxy)?;
    let max = max_tokens.unwrap_or(4096).min(8192);

    let body = if conn.protocol == "anthropic" {
        let system: Vec<&str> = messages
            .iter()
            .filter(|m| m.role == "system")
            .map(|m| m.content.as_str())
            .collect();
        let mut body = json!({
            "model": conn.model,
            "max_tokens": max,
            "messages": messages.iter().filter(|m| m.role != "system")
                .map(|m| json!({ "role": m.role, "content": m.content }))
                .collect::<Vec<_>>(),
        });
        if !system.is_empty() {
            body["system"] = json!(system.join("\n"));
        }
        body
    } else {
        json!({
            "model": conn.model,
            "max_tokens": max,
            "messages": messages.iter()
                .map(|m| json!({ "role": m.role, "content": m.content }))
                .collect::<Vec<_>>(),
        })
    };

    let (status, value) = post_json(&http, &conn, &key, body).await?;
    if status >= 400 {
        return Err(format!("HTTP {status}: {}", short(&value)));
    }

    let (text, pt, ct) = if conn.protocol == "anthropic" {
        let text = value["content"]
            .as_array()
            .map(|blocks| {
                blocks
                    .iter()
                    .filter_map(|b| b["text"].as_str())
                    .collect::<Vec<_>>()
                    .join("")
            })
            .unwrap_or_default();
        (
            text,
            value["usage"]["input_tokens"].as_u64().unwrap_or(0),
            value["usage"]["output_tokens"].as_u64().unwrap_or(0),
        )
    } else {
        let text = value["choices"][0]["message"]["content"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        (
            text,
            value["usage"]["prompt_tokens"].as_u64().unwrap_or(0),
            value["usage"]["completion_tokens"].as_u64().unwrap_or(0),
        )
    };

    if text.trim().is_empty() {
        return Err(format!("模型没有返回内容：{}", short(&value)));
    }

    let mut store = load_store(&app);
    store.prompt_tokens = store.prompt_tokens.saturating_add(pt);
    store.completion_tokens = store.completion_tokens.saturating_add(ct);
    let _ = save_store(&app, &store);

    Ok(CompleteOut {
        text,
        prompt_tokens: pt,
        completion_tokens: ct,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocEntry {
    pub name: String,
    pub path: String,
    pub words: u64,
    pub updated: u64,
}

fn default_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .document_dir()
        .map_err(|e| e.to_string())?
        .join("笺帆")
        .join("灵感"))
}

fn resolve_dir(app: &AppHandle, dir: Option<String>) -> Result<PathBuf, String> {
    let chosen = dir.unwrap_or_default();
    let path = if chosen.trim().is_empty() {
        default_dir(app)?
    } else {
        PathBuf::from(chosen)
    };
    std::fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(path)
}

fn count_words(text: &str) -> u64 {
    text.lines()
        .enumerate()
        .filter(|(index, line)| !(*index == 0 && line.trim_start().starts_with("# ")))
        .map(|(_, line)| {
            let visible = line.trim_start().trim_start_matches('#').trim_start();
            visible.chars().filter(|c| !c.is_whitespace()).count() as u64
        })
        .sum()
}

fn safe_name(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "未命名".to_string()
    } else {
        trimmed.chars().take(40).collect()
    }
}

#[tauri::command]
pub fn jf_list_docs(app: AppHandle, dir: Option<String>) -> Result<Vec<DocEntry>, String> {
    let folder = resolve_dir(&app, dir)?;
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(&folder) else {
        return Ok(out);
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default();
        if ext != "md" && ext != "txt" {
            continue;
        }
        // 生成中的 .draft-xxx.md 不进文稿列表。
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n.starts_with('.'))
            .unwrap_or(false)
        {
            continue;
        }
        let stem = path
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let Ok(meta) = entry.metadata() else { continue };
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        // Markdown 取首个标题行；txt 直接用文件名（创作模式的稿子）。
        let name = if ext == "txt" {
            stem.clone()
        } else {
            text.lines()
                .find(|l| !l.trim().is_empty())
                .unwrap_or_default()
                .trim_start_matches('#')
                .trim()
                .chars()
                .take(40)
                .collect::<String>()
        };
        let updated = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        out.push(DocEntry {
            name: if name.is_empty() {
                path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
            } else {
                name
            },
            path: path.to_string_lossy().to_string(),
            words: count_words(&text),
            updated,
        });
    }
    out.sort_by(|a, b| b.updated.cmp(&a.updated));
    Ok(out)
}

#[tauri::command]
pub fn jf_read_doc(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// 成稿落盘：`YYYY-MM-DD 标题.md`，重名加序号。
#[tauri::command]
pub fn jf_save_doc(
    app: AppHandle,
    dir: Option<String>,
    title: String,
    markdown: String,
) -> Result<String, String> {
    let folder = resolve_dir(&app, dir)?;
    let date = chrono::Local::now().format("%Y-%m-%d").to_string();
    let base = format!("{date} {}", safe_name(&title));
    let mut path = folder.join(format!("{base}.md"));
    let mut n = 2;
    while path.exists() {
        path = folder.join(format!("{base} ({n}).md"));
        n += 1;
    }
    std::fs::write(&path, markdown).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// 生成中的临时稿，每节写完调用一次。
#[tauri::command]
pub fn jf_save_temp(
    app: AppHandle,
    dir: Option<String>,
    title: String,
    markdown: String,
) -> Result<String, String> {
    let folder = resolve_dir(&app, dir)?;
    let path = folder.join(format!(".draft-{}.md", safe_name(&title)));
    std::fs::write(&path, markdown).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// 成稿或已停下的稿子保存成功后，清掉对应的临时稿。
#[tauri::command]
pub fn jf_discard_temp(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if !name.starts_with(".draft-") || !name.ends_with(".md") {
        return Ok(());
    }
    if p.exists() {
        std::fs::remove_file(&p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn strip_markdown(md: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    for raw in md.lines() {
        let line = raw.trim_end();
        let trimmed = line.trim();
        if trimmed.is_empty() {
            out.push(String::new());
            continue;
        }
        // 表格分隔行与水平线
        if trimmed.starts_with('|') {
            let cells: Vec<&str> = trimmed
                .trim_matches('|')
                .split('|')
                .map(|c| c.trim())
                .collect();
            if cells
                .iter()
                .all(|c| c.chars().all(|ch| ch == '-' || ch == ':' || ch.is_whitespace()))
            {
                continue;
            }
            out.push(cells.join("\t"));
            continue;
        }
        if trimmed.chars().all(|c| c == '-' || c == '*' || c == '_') && trimmed.len() >= 3 {
            continue;
        }
        let mut text = trimmed.trim_start_matches('#').trim_start().to_string();
        if let Some(rest) = text.strip_prefix("> ") {
            text = rest.to_string();
        }
        if let Some(rest) = text.strip_prefix("- ").or_else(|| text.strip_prefix("* ")) {
            text = format!("· {rest}");
        }
        let final_line = strip_inline(&text);
        out.push(final_line);
    }
    let mut text = out.join("\n");
    while text.contains("\n\n\n") {
        text = text.replace("\n\n\n", "\n\n");
    }
    text.trim().to_string()
}

/// 去掉行内链接、图片与强调标记（按字符处理，避免中文切片越界）。
fn strip_inline(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '!' && i + 1 < chars.len() && chars[i + 1] == '[' {
            if let Some((alt, next)) = bracket(&chars, i + 1) {
                out.push_str(&format!("[图片：{alt}]"));
                i = next;
                continue;
            }
        }
        if chars[i] == '[' {
            if let Some((label, next)) = bracket(&chars, i) {
                out.push_str(&label);
                i = next;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out.replace("**", "").replace('`', "").replace("~~", "")
}

/// `chars[start] == '['`：返回方括号里的文字与 `](...)` 之后的位置。
fn bracket(chars: &[char], start: usize) -> Option<(String, usize)> {
    let mut end = start + 1;
    while end < chars.len() && chars[end] != ']' {
        if chars[end] == '\n' {
            return None;
        }
        end += 1;
    }
    if end + 1 >= chars.len() || chars[end + 1] != '(' {
        return None;
    }
    let mut close = end + 2;
    while close < chars.len() && chars[close] != ')' {
        if chars[close] == '\n' {
            return None;
        }
        close += 1;
    }
    if close >= chars.len() {
        return None;
    }
    let label: String = chars[start + 1..end].iter().collect();
    Some((label, close + 1))
}

/// 导出纯文本：与成稿同级的 `笺帆导出/标题.txt`。
#[tauri::command]
pub fn jf_export_txt(
    app: AppHandle,
    dir: Option<String>,
    title: String,
    markdown: String,
) -> Result<String, String> {
    let folder = resolve_dir(&app, dir)?.join("笺帆导出");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let base = safe_name(&title);
    let mut path = folder.join(format!("{base}.txt"));
    let mut n = 2;
    while path.exists() {
        path = folder.join(format!("{base} ({n}).txt"));
        n += 1;
    }
    std::fs::write(&path, strip_markdown(&markdown)).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn jf_pick_folder(window: tauri::WebviewWindow) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::dialogs::window_file_dialog(&window)
            .blocking_pick_folder()
            .map(|p| p.to_string())
    })
    .await
    .ok()
    .flatten()
}

/// 创作模式里打开一篇本地文本（txt / md）。
#[tauri::command]
pub async fn jf_pick_text_file(window: tauri::WebviewWindow) -> Option<String> {
    crate::dialogs::pick_file(
        window,
        vec![(
            "文本文件".to_string(),
            vec!["txt".to_string(), "md".to_string(), "markdown".to_string()],
        )],
    )
    .await
}

/// 创作模式里新建文稿时，先让作者选一个保存位置。
#[tauri::command]
pub async fn jf_pick_new_text_path(
    window: tauri::WebviewWindow,
    name: String,
    dir: Option<String>,
) -> Option<String> {
    let name = match name.trim() {
        "" => "未命名文稿.txt".to_string(),
        name => name.to_string(),
    };
    crate::dialogs::save_file(
        window,
        name,
        dir,
        ("文本文件".to_string(), "txt".to_string()),
    )
    .await
}

/// 创作模式的工作目录：文档\笺帆\创作。
#[tauri::command]
pub fn jf_creative_dir(app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .document_dir()
        .map_err(|e| e.to_string())?
        .join("笺帆")
        .join("创作");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}
