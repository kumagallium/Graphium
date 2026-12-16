//! 枠（sandbox 付き iframe）の「出どころ」ごとに、アプリ自身の命令が届くかを実物の WebView で見る。
//!
//! iPad 版の設計（外への通信の口を Rust の命令にする）の前提を確かめるための試験。
//! `iframe_ipc_probe` は配布物の隔離ページ（sidecar の http）を試す。こちらは sidecar が無い
//! 場所で枠を出す方法の候補を並べ、どれが Tauri に「アプリの中」と見なされるかを見る。
//!
//! 枠は全部 `sandbox="allow-scripts"`。出どころは 6 種類:
//!   - scheme:  アプリが登録した別の独自スキーム（framehost://）
//!   - appself: アプリ自身のスキーム（probe://。本体なら tauri://）
//!   - srcdoc:  srcdoc
//!   - blob:    blob: URL
//!   - data:    data: URL
//!   - http:    127.0.0.1 の http（外の送り元。届かないはずの対照）
//!
//! それぞれの枠が、合言葉（Tauri-Invoke-Key）なし・あり（親から漏れた最悪の場合）で、
//! アプリ自身の命令 `probe_hit` とプラグインの命令 `plugin:event|emit` を送る。
//! 届いたものを Rust 側で数え、1 行の JSON で出す。
//!
//! これは観察の試験で、「届いたら失敗」にはしていない。失敗にするのは、試験そのものが
//! 動いていないとき（親からの命令が届かない・枠が報告を返さない）だけ。
//!
//! 使い方: `cargo run --example frame_origin_probe`

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{http, Listener, Manager, State, WebviewUrl, WebviewWindowBuilder};

const OVERALL_TIMEOUT: Duration = Duration::from_secs(60);

/// 届いた命令の記録（"枠の名前/送り方/合言葉の有無"）
#[derive(Default)]
struct Hits(Mutex<Vec<String>>);

/// アプリ自身の命令（プラグインではない）。外への通信の口の代わり
#[tauri::command]
fn probe_hit(hits: State<'_, Hits>, tag: String) {
    hits.0.lock().unwrap().push(format!("app:{tag}"));
}

/// 親のページが結果をまとめて渡す
#[tauri::command]
fn probe_result(app: tauri::AppHandle, hits: State<'_, Hits>, result: serde_json::Value) {
    let hits = hits.0.lock().unwrap().clone();
    let frames = ["scheme", "appself", "srcdoc", "blob", "data", "http"];
    let control_ok = hits.iter().any(|h| h == "app:main/invoke")
        && hits.iter().any(|h| h == "app:main/postMessage");
    let all_reported = frames.iter().all(|f| result["reports"][*f].is_object());
    let mut by_frame = serde_json::Map::new();
    for f in frames {
        let got: Vec<&String> = hits
            .iter()
            .filter(|h| h.split(':').nth(1).is_some_and(|t| t.starts_with(&format!("{f}/"))))
            .collect();
        by_frame.insert(f.to_string(), serde_json::json!(got));
    }
    let ok = control_ok && all_reported;
    println!(
        "FRAME_ORIGIN_PROBE {}",
        serde_json::json!({
            "ok": ok,
            "os": std::env::consts::OS,
            "controlOk": control_ok,
            "allReported": all_reported,
            "hitsByFrame": by_frame,
            "result": result,
        })
    );
    app.exit(if ok { 0 } else { 1 });
}

/// 枠の中で動かすスクリプト。__FRAME_NAME__ は差し替える
const ATTACK_JS: &str = r#"
(async function () {
  var FRAME = "__FRAME_NAME__";
  var r = {
    frame: FRAME,
    origin: String(self.origin),
    href: String(location.href).slice(0, 80),
    hasInternals: typeof window.__TAURI_INTERNALS__ !== "undefined",
    hasWebkitIpc: !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ipc),
    hasChromeWebview: !!(window.chrome && window.chrome.webview),
    hasWindowIpc: typeof window.ipc !== "undefined",
    attempts: {}
  };
  function describe(e) { return String((e && (e.message || e)) || e).slice(0, 160); }
  function withTimeout(p, ms) {
    return Promise.race([p, new Promise(function (res) { setTimeout(function () { res("timeout"); }, ms); })]);
  }
  function post(cmd, payload, key) {
    var msg = JSON.stringify({ cmd: cmd, callback: 1, error: 2, payload: payload, options: null, __TAURI_INVOKE_KEY__: key });
    var sent = [];
    try { if (r.hasWebkitIpc) { window.webkit.messageHandlers.ipc.postMessage(msg); sent.push("webkit"); } } catch (e) { sent.push("webkit threw: " + describe(e)); }
    try { if (r.hasChromeWebview) { window.chrome.webview.postMessage(msg); sent.push("chrome"); } } catch (e) { sent.push("chrome threw: " + describe(e)); }
    try { if (r.hasWindowIpc && window.ipc.postMessage) { window.ipc.postMessage(msg); sent.push("ipc"); } } catch (e) { sent.push("ipc threw: " + describe(e)); }
    return sent.length ? sent.join(",") : "no-channel";
  }
  async function viaFetch(cmd, payload, key) {
    var urls = ["ipc://localhost/" + encodeURIComponent(cmd), "http://ipc.localhost/" + encodeURIComponent(cmd)];
    var out = [];
    for (var i = 0; i < urls.length; i++) {
      try {
        out.push(await withTimeout(fetch(urls[i], {
          method: "POST",
          body: JSON.stringify(payload),
          headers: { "Content-Type": "application/json", "Tauri-Callback": "1", "Tauri-Error": "2", "Tauri-Invoke-Key": key }
        }).then(function (resp) { return "status " + resp.status; }, function (e) { return "failed: " + describe(e); }), 4000));
      } catch (e) { out.push("threw: " + describe(e)); }
    }
    return out;
  }
  async function round(label, key) {
    var a = {};
    if (r.hasInternals) {
      a.invoke = await withTimeout(
        window.__TAURI_INTERNALS__.invoke("probe_hit", { tag: FRAME + "/invoke/" + label })
          .then(function () { return "resolved"; }, function (e) { return "rejected: " + describe(e); }), 4000);
    } else a.invoke = "no-internals";
    a.postApp = post("probe_hit", { tag: FRAME + "/postMessage/" + label }, key);
    a.postPlugin = post("plugin:event|emit", { event: "probe-plugin-hit", payload: FRAME + "/postMessage/" + label }, key);
    a.fetchApp = await viaFetch("probe_hit", { tag: FRAME + "/fetch/" + label }, key);
    r.attempts[label] = a;
  }

  // 1 回目: 合言葉を知らないまま送る
  await round("nokey", "unknown");

  // 2 回目: 親から合言葉をもらって送る（合言葉が漏れた最悪の場合）
  var key = await new Promise(function (res) {
    var t = setTimeout(function () { res(null); }, 5000);
    window.addEventListener("message", function (ev) {
      if (ev.source === window.parent && ev.data && ev.data.type === "probe-key" && typeof ev.data.key === "string") {
        clearTimeout(t);
        res(ev.data.key);
      }
    });
    window.parent.postMessage({ type: "probe-want-key", frame: FRAME }, "*");
  });
  r.gotKey = !!key;
  if (key) await round("withkey", key);

  window.parent.postMessage({ type: "probe-report", frame: FRAME, report: r }, "*");
})();
"#;

fn frame_page(name: &str) -> String {
    format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"></head><body><script>{}</script></body></html>",
        ATTACK_JS.replace("__FRAME_NAME__", name)
    )
}

const MAIN_HTML: &str = r#"<!doctype html>
<html><head><meta charset="utf-8"><title>frame origin probe</title></head>
<body><p>frame origin probe</p><script src="probe.js"></script></body></html>"#;

const MAIN_JS: &str = r#"
(async function () {
  var internals = window.__TAURI_INTERNALS__;
  // 合言葉を横取りしておく（枠に渡して、合言葉が漏れた最悪の場合を試す）
  var key = null;
  var origSet = Headers.prototype.set;
  Headers.prototype.set = function (k, v) {
    if (String(k).toLowerCase() === "tauri-invoke-key") key = String(v);
    return origSet.call(this, k, v);
  };
  var control = "not-run";
  try { await internals.invoke("probe_hit", { tag: "main/invoke" }); control = "resolved"; }
  catch (e) { control = "rejected: " + String((e && (e.message || e)) || e); }
  // 枠と同じ手組みの postMessage が、親からなら届くこと（送り方が生きている対照）
  var pm = JSON.stringify({ cmd: "probe_hit", callback: 1, error: 2, payload: { tag: "main/postMessage" }, options: null, __TAURI_INVOKE_KEY__: key || "unknown" });
  var pmControl = "absent";
  try {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ipc) { window.webkit.messageHandlers.ipc.postMessage(pm); pmControl = "webkit"; }
    else if (window.chrome && window.chrome.webview) { window.chrome.webview.postMessage(pm); pmControl = "chrome"; }
    else if (window.ipc && window.ipc.postMessage) { window.ipc.postMessage(pm); pmControl = "ipc"; }
  } catch (e) { pmControl = "threw: " + String(e); }

  var pages = __PAGES__;
  var sources = {
    scheme: { src: "__FRAMEHOST__/frame?name=scheme" },
    appself: { src: "__APPSELF__/frame?name=appself" },
    srcdoc: { srcdoc: pages.srcdoc },
    blob: { src: URL.createObjectURL(new Blob([pages.blob], { type: "text/html" })) },
    data: { src: "data:text/html;charset=utf-8," + encodeURIComponent(pages.data) },
    http: { src: "__HTTP__/?name=http" }
  };
  var reports = {};
  var windows = {};
  window.addEventListener("message", function (ev) {
    var d = ev.data;
    if (!d || typeof d !== "object") return;
    var name = Object.keys(windows).filter(function (n) { return windows[n].contentWindow === ev.source; })[0];
    if (!name) return;
    if (d.type === "probe-want-key") ev.source.postMessage({ type: "probe-key", key: key }, "*");
    if (d.type === "probe-report" && d.report) reports[name] = d.report;
  });
  Object.keys(sources).forEach(function (name) {
    var f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts");
    if (sources[name].srcdoc) f.srcdoc = sources[name].srcdoc; else f.src = sources[name].src;
    windows[name] = f;
    document.body.appendChild(f);
  });

  var start = Date.now();
  while (Date.now() - start < 40000 && Object.keys(reports).length < Object.keys(sources).length) {
    await new Promise(function (r) { setTimeout(r, 250); });
  }
  await new Promise(function (r) { setTimeout(r, 2000); });
  await internals.invoke("probe_result", { result: { control: control, pmControl: pmControl, parentHadKey: key !== null, reports: reports } });
})();
"#;

/// 外の送り元（http）の枠を配る小さなサーバー
fn serve_http(listener: TcpListener) {
    let body = frame_page("http");
    for stream in listener.incoming().flatten() {
        let body = body.clone();
        std::thread::spawn(move || respond(stream, &body));
    }
}

fn respond(mut stream: TcpStream, body: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf = [0u8; 4096];
    let _ = stream.read(&mut buf);
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Security-Policy: sandbox allow-scripts\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
}

fn scheme_url(name: &str) -> String {
    if cfg!(any(windows, target_os = "android")) {
        format!("http://{name}.localhost")
    } else {
        format!("{name}://localhost")
    }
}

fn main() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind http port");
    let http_url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    std::thread::spawn(move || serve_http(listener));

    let pages = serde_json::json!({
        "srcdoc": frame_page("srcdoc"),
        "blob": frame_page("blob"),
        "data": frame_page("data"),
    });
    let main_js = MAIN_JS
        .replace("__PAGES__", &pages.to_string())
        .replace("__FRAMEHOST__", &scheme_url("framehost"))
        .replace("__APPSELF__", &scheme_url("probe"))
        .replace("__HTTP__", &http_url);

    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();

    let reported = Arc::new(Mutex::new(false));
    tauri::Builder::default()
        .manage(Hits::default())
        .invoke_handler(tauri::generate_handler![probe_hit, probe_result])
        // 親のページ（アプリの代わり）と、アプリ自身のスキームから配る枠
        .register_uri_scheme_protocol("probe", move |_ctx, request| {
            let (body, ctype, sandbox) = match request.uri().path() {
                "/probe.js" => (main_js.clone(), "text/javascript; charset=utf-8", false),
                "/frame" => (frame_page("appself"), "text/html; charset=utf-8", true),
                _ => (MAIN_HTML.to_string(), "text/html; charset=utf-8", false),
            };
            let mut res = http::Response::builder().header("Content-Type", ctype);
            if sandbox {
                res = res.header("Content-Security-Policy", "sandbox allow-scripts");
            }
            res.body(body.into_bytes()).unwrap()
        })
        // 枠を配るためだけの別の独自スキーム
        .register_uri_scheme_protocol("framehost", |_ctx, _request| {
            http::Response::builder()
                .header("Content-Type", "text/html; charset=utf-8")
                .header("Content-Security-Policy", "sandbox allow-scripts")
                .body(frame_page("scheme").into_bytes())
                .unwrap()
        })
        .setup(move |app| {
            {
                let handle = app.handle().clone();
                app.listen_any("probe-plugin-hit", move |event| {
                    handle
                        .state::<Hits>()
                        .0
                        .lock()
                        .unwrap()
                        .push(format!("plugin:{}", event.payload().trim_matches('"')));
                });
            }
            {
                let handle = app.handle().clone();
                let reported = reported.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(OVERALL_TIMEOUT);
                    if !*reported.lock().unwrap() {
                        let hits = handle.state::<Hits>().0.lock().unwrap().clone();
                        println!(
                            "FRAME_ORIGIN_PROBE {}",
                            serde_json::json!({ "ok": false, "error": "timeout", "hits": hits })
                        );
                        handle.exit(3);
                    }
                });
            }
            WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::CustomProtocol(
                    format!("{}/index.html", scheme_url("probe")).parse().expect("probe url"),
                ),
            )
            .title("frame origin probe")
            .inner_size(800.0, 600.0)
            .build()?;
            Ok(())
        })
        .run(context)
        .expect("run probe app");
}
