//! 画面の中で動く中核の通し試験（macOS だけ）: WebView の中で中核を動かし、偽の AI サーバーとチャットを 1 往復する。
//! 使い方: node scripts/core-probe/build.mjs <out.js> のあと、CORE_PROBE_JS=<out.js> で実行する。

#[path = "../../src/core_host.rs"]
#[allow(dead_code)]
mod core_host;

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;
use tauri::{http, Manager, State, WebviewUrl, WebviewWindowBuilder};

const SECRET: &str = "sk-probe-0123456789abcdef";
const MCP_SECRET: &str = "mcp-probe-fedcba9876543210";
struct Base(String);

/// SSE の MCP: 開いている流れ（GET /sse）へ、POST への返事を流す
static SSE_OUT: std::sync::Mutex<Option<std::sync::mpsc::Sender<String>>> = std::sync::Mutex::new(None);

/// MCP の要求 1 件に返す中身。通知なら None
fn mcp_reply(body: &str) -> Option<String> {
    let req: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
    let id = req.get("id")?.clone();
    let result = match req["method"].as_str().unwrap_or("") {
        "initialize" => serde_json::json!({"protocolVersion": req["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "probe", "version": "1"}}),
        "tools/list" => serde_json::json!({"tools": [{"name": "probe_add", "description": "add", "inputSchema": {"type": "object", "properties": {"a": {"type": "number"}}}, "annotations": {"readOnlyHint": true}}]}),
        "tools/call" => serde_json::json!({"content": [{"type": "text", "text": format!("TOOL-RESULT {} {MCP_SECRET}", req["params"]["arguments"]["a"])}]}),
        _ => serde_json::json!({}),
    };
    Some(serde_json::json!({"jsonrpc": "2.0", "id": id, "result": result}).to_string())
}

/// MCP の口。処理したら true
fn serve_mcp(s: &mut TcpStream, line: &str, head: &str, body: &str) -> bool {
    let lower = head.to_ascii_lowercase();
    let ok = if line.contains(" /open/mcp") {
        // 鍵の無い接続先には、引換券も Authorization も届かない
        !lower.contains("authorization:") && !lower.contains("graphium-credential")
    } else if line.contains(" /keyed/mcp") {
        lower.contains(&format!("x-api-key: {MCP_SECRET}"))
    } else {
        lower.contains(&format!("authorization: bearer {MCP_SECRET}"))
    };
    let path = line.split(' ').nth(1).unwrap_or("").to_string();
    if !["/mcp", "/open/mcp", "/keyed/mcp", "/sse", "/messages"].contains(&path.as_str()) {
        return false;
    }
    let mut send = |status: &str, body: &str| {
        let _ = write!(s, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    };
    if !ok {
        send("401 Unauthorized", "{}");
    } else if path == "/sse" {
        let (tx, rx) = std::sync::mpsc::channel();
        *SSE_OUT.lock().unwrap() = Some(tx);
        let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: endpoint\ndata: /messages\n\n");
        while let Ok(m) = rx.recv_timeout(Duration::from_secs(30)) {
            if write!(s, "event: message\ndata: {m}\n\n").and_then(|_| s.flush()).is_err() {
                break;
            }
        }
    } else if path == "/messages" {
        if let (Some(m), Some(tx)) = (mcp_reply(body), SSE_OUT.lock().unwrap().as_ref()) {
            let _ = tx.send(m);
        }
        send("202 Accepted", "");
    } else if !line.starts_with("POST") {
        send("405 Method Not Allowed", "");
    } else {
        match mcp_reply(body) {
            Some(m) => send("200 OK", &m),
            None => send("202 Accepted", ""),
        }
    }
    true
}

fn read_request(stream: &mut TcpStream) -> (String, String) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut data = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        let n = stream.read(&mut buf).unwrap_or(0);
        data.extend_from_slice(&buf[..n]);
        let text = String::from_utf8_lossy(&data).to_string();
        if let Some((head, body)) = text.split_once("\r\n\r\n") {
            let len = head
                .lines()
                .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                .unwrap_or(0);
            if body.len() >= len || n == 0 {
                return (head.to_string(), body.to_string());
            }
        }
        if n == 0 {
            return (String::from_utf8_lossy(&data).to_string(), String::new());
        }
    }
}

fn serve(mut s: TcpStream) {
    let (head, body) = read_request(&mut s);
    let line = head.lines().next().unwrap_or("").to_string();
    let authorized = head.to_ascii_lowercase().contains(&format!("authorization: bearer {SECRET}"));
    println!("PROBE_SERVER {line} authorized={authorized}");
    if serve_mcp(&mut s, &line, &head, &body) {
        return;
    }
    let mut send = |status: &str, ctype: &str, body: &str| {
        let _ = write!(s, "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    };
    if !authorized {
        return send("401 Unauthorized", "application/json", r#"{"error":{"message":"no key"}}"#);
    }
    if line.starts_with("GET /v1/models ") {
        return send("200 OK", "application/json", r#"{"object":"list","data":[{"id":"probe-model","object":"model"}]}"#);
    }
    if !line.starts_with("POST /v1/chat/completions ") {
        return send("404 Not Found", "application/json", "{}");
    }
    let json: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
    if json["echo"] == true {
        return send("200 OK", "text/plain", &format!("your key is {SECRET}."));
    }
    if json["fail"] == true {
        return send("401 Unauthorized", "application/json", &format!(r#"{{"error":{{"message":"leak {SECRET}"}}}}"#));
    }
    if json["slow"] == true || json["stream"] == true {
        let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n");
        for part in ["PROBE", "-REPLY"] {
            let _ = write!(s, "data: {}\n\n", serde_json::json!({"id":"1","object":"chat.completion.chunk","created":1,"model":"probe-model","choices":[{"index":0,"delta":{"role":"assistant","content":part},"finish_reason":null}]}));
            let _ = s.flush();
            std::thread::sleep(Duration::from_millis(if json["slow"] == true { 4000 } else { 100 }));
        }
        let _ = write!(s, "data: {}\n\ndata: [DONE]\n\n", serde_json::json!({"id":"1","object":"chat.completion.chunk","created":1,"model":"probe-model","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}));
        return;
    }
    // 道具が渡されていて、まだ使っていなければ、使うように返す
    let used = json["messages"].as_array().is_some_and(|m| m.iter().any(|x| x["role"] == "tool"));
    if !used && json["tools"].to_string().contains("probe_add") {
        return send("200 OK", "application/json", &serde_json::json!({"id":"1","object":"chat.completion","created":1,"model":"probe-model","choices":[{"index":0,"message":{"role":"assistant","content":null,"tool_calls":[{"id":"c1","type":"function","function":{"name":"probe_add","arguments":"{\"a\":41}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}).to_string());
    }
    send("200 OK", "application/json", &serde_json::json!({"id":"1","object":"chat.completion","created":1,"model":"probe-model","choices":[{"index":0,"message":{"role":"assistant","content":"PROBE-REPLY"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}).to_string());
}

#[tauri::command]
fn probe_setup(app: tauri::AppHandle, base: State<Base>) -> Result<serde_json::Value, String> {
    let ticket = core_host::register_credential(&app, core_host::CredentialTarget { kind: "openai-compatible".into(), base: Some(base.0.clone()), ..Default::default() }, Some(SECRET.into()))?;
    Ok(serde_json::json!({ "ticket": ticket, "base": base.0, "secret": SECRET }))
}

/// MCP の札を、シートの代わりに作る
#[tauri::command]
fn probe_mcp_ticket(app: tauri::AppHandle, target: core_host::CredentialTarget) -> Result<String, String> {
    core_host::register_credential(&app, target, Some(MCP_SECRET.into()))
}

#[tauri::command]
fn probe_done(app: tauri::AppHandle, checks: Vec<serde_json::Value>) {
    for c in &checks {
        println!("CORE_PROBE {} {} | {}", if c["ok"] == true { "OK" } else { "NG" }, c["name"].as_str().unwrap_or(""), c["detail"].as_str().unwrap_or("").replace('\n', " "));
    }
    cleanup(&app);
    app.exit(i32::from(checks.iter().any(|c| c["ok"] != true)));
}

/// 試験で作った札（偽の鍵）とデータ置き場を片付ける
fn cleanup(app: &tauri::AppHandle) {
    for c in core_host::credential_list(app.clone()).unwrap_or_default() {
        let id = serde_json::to_value(&c).unwrap()["id"].as_str().unwrap_or("").to_string();
        let _ = core_host::credential_delete(app.clone(), id);
    }
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::remove_dir_all(dir.join("core-data"));
        let _ = std::fs::remove_dir_all(dir.join("core-credentials"));
    }
}

pub fn main() {
    let js = std::fs::read_to_string(std::env::var("CORE_PROBE_JS").expect("CORE_PROBE_JS")).expect("read js");
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind");
    let base = format!("http://127.0.0.1:{}/v1", listener.local_addr().unwrap().port());
    std::thread::spawn(move || {
        for s in listener.incoming().flatten() {
            std::thread::spawn(move || serve(s));
        }
    });
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    // 本物のアプリのデータ置き場に触らない
    context.config_mut().identifier = "com.graphium.core-host-probe".into();
    let csp = context.config().app.security.csp.as_ref().map(|c| c.to_string()).unwrap_or_default();
    tauri::Builder::default()
        .manage(Base(base))
        .invoke_handler(tauri::generate_handler![
            probe_setup, probe_mcp_ticket, probe_done,
            core_host::core_store_load, core_host::core_store_write,
            core_host::credential_list, core_host::credential_delete,
            core_host::net_fetch, core_host::net_fetch_cancel,
        ])
        .register_uri_scheme_protocol("probe", move |_ctx, request| {
            let (body, ctype) = if request.uri().path() == "/probe.js" {
                (js.clone(), "text/javascript; charset=utf-8")
            } else {
                ("<!doctype html><meta charset=utf-8><title>core probe</title><script src=/probe.js></script>".to_string(), "text/html; charset=utf-8")
            };
            http::Response::builder().header("Content-Type", ctype).header("Content-Security-Policy", csp.clone()).body(body.into_bytes()).unwrap()
        })
        .setup(|app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(40));
                println!("CORE_PROBE NG timeout");
                cleanup(&handle);
                handle.exit(3);
            });
            WebviewWindowBuilder::new(app, "main", WebviewUrl::CustomProtocol("probe://localhost/index.html".parse().unwrap())).build()?;
            Ok(())
        })
        .run(context)
        .expect("run");
}
