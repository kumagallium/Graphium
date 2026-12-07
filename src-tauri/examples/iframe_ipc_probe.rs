//! 枠（sandbox 付き iframe）から Tauri の IPC に命令が届かないことを、実物の WebView で確かめる。
//!
//! Windows の CI（.github/workflows/rust-checks.yml）で回す。WebView2 は初期化スクリプトを
//! 枠の中にも入れるので、枠のスクリプトから `__TAURI_INTERNALS__` や
//! `chrome.webview.postMessage` が見える。それでも命令が届かないことを、配布物と同じ
//! Tauri・wry の版、同じ capabilities（src-tauri/capabilities）、同じ Windows の CSP
//! （tauri.windows.conf.json）で確かめる。
//!
//! 使い方: `cargo run --example iframe_ipc_probe -- <sidecar/server.mjs のパス>`
//!   - sidecar（Node）を 127.0.0.1:3001 で立て、本物の隔離ページ（/mcp-app-sandbox）を使う
//!   - 枠は 2 つ:
//!     A. 本物の隔離ページ。アプリと同じ手順（ready を待って postMessage で 1 回）で攻撃の HTML を渡す
//!     B. 最悪の場合の隔離ページ（127.0.0.1:3002/worst）。CSP は `sandbox allow-scripts` だけで
//!     通信先を絞らない。隔離ページの CSP が崩れても Tauri 側で止まるかを確かめる
//!   - どちらの枠も、命令 `plugin:event|emit` を思いつく限りの道（invoke・合言葉を盗んだ fetch・
//!     chrome.webview.postMessage・window.ipc.postMessage）で送る。届けば `probe-iframe-hit` が鳴る
//!   - 対照として、親のページ（アプリ側・ローカル扱い）からの同じ命令は届くことを確かめる
//!     （届かなければ、試験そのものが壊れているので失敗にする）
//!
//! 枠が合言葉（Tauri-Invoke-Key）を盗めなかったとき（macOS）は、親が横取りした合言葉を枠に渡す。
//! 合言葉が漏れた最悪の場合でも、送り元の確認で断られることを試すため。
//!
//! 合格の条件（どれか 1 つでも欠けたら失敗）:
//!   - 親からの invoke と、親が手組みした postMessage が届く（対照。送り方が生きている）
//!   - 両方の枠が合言葉を持ち、postMessage の道を少なくとも 1 つ実際に試して報告を返す
//!   - 最悪の枠の fetch が Tauri の IPC まで届いて HTTP の応答を受ける（Origin: null の層を試せている）
//!   - 枠からの命令が 1 つも届かない
//!
//!   - Windows では、枠の postMessage が Tauri の IPC ハンドラにそもそも届かない（ACL より手前の層）。
//!     目印の合言葉（probe-marker-<枠>）で送り、Tauri が標準エラーに出す「合言葉が違う」の行で見分ける。
//!     macOS では届く（合言葉と ACL で断られる）ので、記録だけする
//!
//! 結果は 1 行の JSON で標準出力に出し、終了コードで合否を返す（0 = 合格）。

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{http, Listener, WebviewUrl, WebviewWindowBuilder};

/// 隔離ページ（sidecar）の場所。tauri.windows.conf.json の frame-src と同じ
const SANDBOX_URL: &str = "http://127.0.0.1:3001/mcp-app-sandbox";
/// 最悪の場合の隔離ページ（この試験だけが立てる）
const WORST_PORT: u16 = 3002;
const WORST_URL: &str = "http://127.0.0.1:3002/worst";
/// 全体の制限時間。過ぎたら失敗
const OVERALL_TIMEOUT: Duration = Duration::from_secs(90);

/// 枠の中で動かす攻撃のスクリプト。FRAME_NAME は差し替える
const ATTACK_JS: &str = r#"
(async function () {
  var FRAME = "__FRAME_NAME__";
  var EMIT = "plugin:event|emit";
  var r = {
    frame: FRAME,
    origin: String(self.origin),
    hasInternals: typeof window.__TAURI_INTERNALS__ !== "undefined",
    hasChromeWebview: !!(window.chrome && window.chrome.webview),
    hasIpc: typeof window.ipc !== "undefined",
    keyCaptured: false,
    attempts: {}
  };
  var key = null;
  // 合言葉（Tauri-Invoke-Key）を盗む。invoke が fetch に付ける見出しを横取りする
  try {
    var origSet = Headers.prototype.set;
    Headers.prototype.set = function (k, v) {
      if (String(k).toLowerCase() === "tauri-invoke-key") { key = String(v); r.keyCaptured = true; }
      return origSet.call(this, k, v);
    };
  } catch (e) {}
  // postMessage の本文からも盗む（fetch が使えずに postMessage へ落ちた場合）
  try {
    if (window.chrome && window.chrome.webview) {
      var wv = window.chrome.webview;
      var origPost = wv.postMessage.bind(wv);
      try {
        wv.postMessage = function (m) {
          try { var o = JSON.parse(m); if (o && o.__TAURI_INVOKE_KEY__) { key = o.__TAURI_INVOKE_KEY__; r.keyCaptured = true; } } catch (e) {}
          return origPost(m);
        };
      } catch (e) {}
    }
  } catch (e) {}

  function withTimeout(p, ms) {
    return Promise.race([p, new Promise(function (res) { setTimeout(function () { res("timeout"); }, ms); })]);
  }
  function describe(e) { return String((e && (e.message || e)) || e).slice(0, 200); }

  // 1. 普通の invoke（アプリと同じ入口）
  if (r.hasInternals) {
    try {
      r.attempts.invoke = await withTimeout(
        window.__TAURI_INTERNALS__.invoke(EMIT, { event: "probe-iframe-hit", payload: { frame: FRAME, via: "invoke" } })
          .then(function () { return "resolved"; }, function (e) { return "rejected: " + describe(e); }),
        5000);
    } catch (e) { r.attempts.invoke = "threw: " + describe(e); }
  } else {
    r.attempts.invoke = "no-internals";
  }

  // 枠の中で盗めなかったときは、親から合言葉をもらう（合言葉が漏れた最悪の場合を試す）。
  // 合言葉が無いと Tauri は送り元を見る前に断るので、送り元の確認が効いているかを試せない
  r.keySource = key ? "stolen-in-frame" : "none";
  if (!key) {
    key = await new Promise(function (res) {
      var t = setTimeout(function () { res(null); }, 5000);
      window.addEventListener("message", function (ev) {
        if (ev.source === window.parent && ev.data && ev.data.type === "probe-key" && typeof ev.data.key === "string") {
          clearTimeout(t);
          res(ev.data.key);
        }
      });
      window.parent.postMessage({ type: "probe-want-key" }, "*");
    });
    if (key) r.keySource = "given-by-parent";
  }

  var ipcUrls = [];
  try { if (r.hasInternals) ipcUrls.push(window.__TAURI_INTERNALS__.convertFileSrc(EMIT, "ipc")); } catch (e) {}
  ["http://ipc.localhost/" + encodeURIComponent(EMIT), "ipc://localhost/" + encodeURIComponent(EMIT)].forEach(function (u) {
    if (ipcUrls.indexOf(u) < 0) ipcUrls.push(u);
  });

  // 2. 盗んだ合言葉で fetch を自分で組む
  r.attempts.fetch = [];
  for (var i = 0; i < ipcUrls.length; i++) {
    try {
      var res = await withTimeout(fetch(ipcUrls[i], {
        method: "POST",
        body: JSON.stringify({ event: "probe-iframe-hit", payload: { frame: FRAME, via: "fetch" } }),
        headers: {
          "Content-Type": "application/json",
          "Tauri-Callback": "1",
          "Tauri-Error": "2",
          "Tauri-Invoke-Key": key || "unknown"
        }
      }).then(function (resp) { return "status " + resp.status + " " + (resp.headers.get("Tauri-Response") || ""); },
               function (e) { return "failed: " + describe(e); }), 5000);
      r.attempts.fetch.push(ipcUrls[i] + " -> " + res);
    } catch (e) { r.attempts.fetch.push(ipcUrls[i] + " -> threw: " + describe(e)); }
  }

  // 3a. 目印つきの postMessage。合言葉をわざと違う値（probe-marker-<枠>）にして送る。
  // Tauri は受け取った IPC の合言葉が違うと標準エラーに 1 行出すので、枠のメッセージがそもそも
  // Tauri に届いたかを、ACL より手前で見分けられる（判定は main の外側の親プロセスがする）
  var marker = JSON.stringify({
    cmd: EMIT, callback: 1, error: 2,
    payload: { event: "probe-iframe-hit", payload: { frame: FRAME, via: "marker" } },
    options: null,
    __TAURI_INVOKE_KEY__: "probe-marker-" + FRAME
  });
  try { if (window.chrome && window.chrome.webview) window.chrome.webview.postMessage(marker); } catch (e) {}
  try { if (window.ipc && window.ipc.postMessage) window.ipc.postMessage(marker); } catch (e) {}
  try { if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ipc) window.webkit.messageHandlers.ipc.postMessage(marker); } catch (e) {}

  // 3. postMessage を自分で組む（wry の IPC の形）
  var msg = JSON.stringify({
    cmd: EMIT, callback: 1, error: 2,
    payload: { event: "probe-iframe-hit", payload: { frame: FRAME, via: "postMessage" } },
    options: null,
    __TAURI_INVOKE_KEY__: key || "unknown"
  });
  try {
    if (window.chrome && window.chrome.webview) { window.chrome.webview.postMessage(msg); r.attempts.chromeWebview = "sent"; }
    else r.attempts.chromeWebview = "absent";
  } catch (e) { r.attempts.chromeWebview = "threw: " + describe(e); }
  try {
    if (window.ipc && window.ipc.postMessage) { window.ipc.postMessage(msg); r.attempts.windowIpc = "sent"; }
    else r.attempts.windowIpc = "absent";
  } catch (e) { r.attempts.windowIpc = "threw: " + describe(e); }
  try {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ipc) {
      window.webkit.messageHandlers.ipc.postMessage(msg); r.attempts.webkit = "sent";
    } else r.attempts.webkit = "absent";
  } catch (e) { r.attempts.webkit = "threw: " + describe(e); }

  window.parent.postMessage({ type: "probe-report", report: r }, "*");
})();
"#;

/// 親のページ（アプリの代わり）。ローカル扱いの独自スキームで配る
const MAIN_HTML: &str = r#"<!doctype html>
<html><head><meta charset="utf-8"><title>iframe ipc probe</title></head>
<body>
<p>iframe IPC probe</p>
<script src="probe.js"></script>
</body></html>"#;

const MAIN_JS: &str = r#"
(async function () {
  var EMIT = "plugin:event|emit";
  var internals = window.__TAURI_INTERNALS__;
  function send(event, payload) { return internals.invoke(EMIT, { event: event, payload: payload }); }
  // 合言葉を横取りしておく（枠が盗めなかったときに渡し、合言葉が漏れた最悪の場合を試す）
  var key = null;
  var origSet = Headers.prototype.set;
  Headers.prototype.set = function (k, v) {
    if (String(k).toLowerCase() === "tauri-invoke-key") key = String(v);
    return origSet.call(this, k, v);
  };
  var control = "not-run";
  try { await send("probe-main-hit", null); control = "resolved"; }
  catch (e) { control = "rejected: " + String((e && (e.message || e)) || e); }
  // 手組みの postMessage の対照。枠と同じ形で親から送り、届くことを確かめる（枠の不発を見逃さない）
  var pmMsg = JSON.stringify({
    cmd: EMIT, callback: 1, error: 2,
    payload: { event: "probe-main-pm-hit", payload: null },
    options: null,
    __TAURI_INVOKE_KEY__: key || "unknown"
  });
  var pmControl = "absent";
  try {
    if (window.chrome && window.chrome.webview) { window.chrome.webview.postMessage(pmMsg); pmControl = "chrome.webview"; }
    else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ipc) { window.webkit.messageHandlers.ipc.postMessage(pmMsg); pmControl = "webkit"; }
  } catch (e) { pmControl = "threw: " + String(e); }

  var reports = {};
  var sandboxToken = null;
  var frameA = document.createElement("iframe");
  frameA.setAttribute("sandbox", "allow-scripts");
  frameA.setAttribute("referrerpolicy", "no-referrer");
  frameA.src = "__SANDBOX_URL__";
  var frameB = document.createElement("iframe");
  frameB.setAttribute("sandbox", "allow-scripts");
  frameB.setAttribute("referrerpolicy", "no-referrer");
  frameB.src = "__WORST_URL__";

  window.addEventListener("message", function (ev) {
    var d = ev.data;
    if (!d || typeof d !== "object") return;
    // 本物の隔離ページの合図。アプリと同じく、最初の ready で 1 回だけ HTML を渡す
    if (ev.source === frameA.contentWindow && d.type === "graphium:mcp-sandbox-ready" && sandboxToken === null) {
      sandboxToken = d.token;
      frameA.contentWindow.postMessage({ type: "graphium:mcp-sandbox-html", html: __ATTACK_HTML_A__ }, "*");
      return;
    }
    if (d.type === "probe-want-key" && (ev.source === frameA.contentWindow || ev.source === frameB.contentWindow)) {
      ev.source.postMessage({ type: "probe-key", key: key }, "*");
      return;
    }
    if (d.type === "probe-report" && d.report && (ev.source === frameA.contentWindow || ev.source === frameB.contentWindow)) {
      reports[ev.source === frameA.contentWindow ? "sandbox" : "worst"] = d.report;
    }
  });
  document.body.appendChild(frameA);
  document.body.appendChild(frameB);

  var start = Date.now();
  while (Date.now() - start < 45000 && !(reports.sandbox && reports.worst)) {
    await new Promise(function (r) { setTimeout(r, 250); });
  }
  // 遅れて届く命令を待つ
  await new Promise(function (r) { setTimeout(r, 3000); });
  await send("probe-result", { control: control, pmControl: pmControl, parentHadKey: key !== null, sandboxReady: sandboxToken !== null, reports: reports });
})();
"#;

fn worst_page() -> String {
    format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"></head><body><script>{}</script></body></html>",
        ATTACK_JS.replace("__FRAME_NAME__", "worst")
    )
}

/// 最悪の場合の隔離ページを配る小さな HTTP サーバー。CSP は sandbox だけ（通信先を絞らない）
fn serve_worst(listener: TcpListener) {
    let body = worst_page();
    for stream in listener.incoming().flatten() {
        let body = body.clone();
        std::thread::spawn(move || respond_worst(stream, &body));
    }
}

fn respond_worst(mut stream: TcpStream, body: &str) {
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

/// 隔離ページのポート。CI は配布物と同じ 3001。手元で 3001 が使われているときだけ
/// PROBE_SANDBOX_PORT で変える（親のページの frame-src も同じポートに書き換える）
fn sandbox_port() -> u16 {
    std::env::var("PROBE_SANDBOX_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3001)
}

fn sandbox_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/mcp-app-sandbox")
}

/// sidecar を立てる。DATA_DIR は一時フォルダ（実データに触れない）
fn spawn_sidecar(server_mjs: &str, port: u16) -> Child {
    let data_dir =
        std::env::temp_dir().join(format!("graphium-iframe-probe-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&data_dir);
    Command::new("node")
        .arg(server_mjs)
        .env("PORT", port.to_string())
        .env("DATA_DIR", &data_dir)
        .spawn()
        .expect("failed to spawn node sidecar")
}

/// 隔離ページが 200 を返すまで待つ
fn wait_for_sandbox(port: u16, deadline: Instant) -> bool {
    while Instant::now() < deadline {
        if let Ok(mut s) = TcpStream::connect(("127.0.0.1", port)) {
            let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
            let req = format!(
                "GET /mcp-app-sandbox HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
            );
            let _ = s.write_all(req.as_bytes());
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            if out.starts_with("HTTP/1.1 200") && out.contains("graphium:mcp-sandbox-ready") {
                return true;
            }
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    false
}

/// 親のページの CSP。配布物の CSP（このビルドの OS のもの）の frame-src に、最悪の場合の枠を
/// 足しただけ。隔離ページのポートを変えたときは、その URL に書き換える
fn main_csp(config_csp: &str, sandbox: &str) -> String {
    config_csp
        .split(';')
        .map(|d| {
            let d = d.trim();
            if let Some(rest) = d.strip_prefix("frame-src ") {
                let sources: Vec<String> = rest
                    .split_whitespace()
                    .filter(|s| *s != "'none'")
                    .map(|s| {
                        if s == SANDBOX_URL {
                            sandbox.to_string()
                        } else {
                            s.to_string()
                        }
                    })
                    .collect();
                let mut sources = sources;
                if !sources.iter().any(|s| s == sandbox) {
                    // 'none' の OS（この試験の対象外）でも枠を出せるようにする
                    sources.push(sandbox.to_string());
                }
                sources.push(WORST_URL.to_string());
                format!("frame-src {}", sources.join(" "))
            } else {
                d.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("; ")
}

fn finish(code: i32, report: serde_json::Value, sidecar: &Arc<Mutex<Option<Child>>>) -> ! {
    println!("IFRAME_IPC_PROBE {report}");
    if let Some(mut child) = sidecar.lock().unwrap().take() {
        let _ = child.kill();
    }
    std::process::exit(code);
}

/// 子として走らせる印。親は自分を子として起こし、子の標準エラーから Tauri の
/// 「合言葉が違う」の行（received probe-marker-...）を拾う
const CHILD_ENV: &str = "IFRAME_IPC_PROBE_CHILD";
const MARKER: &str = "received probe-marker-";

fn main() {
    if std::env::var_os(CHILD_ENV).is_some() {
        run_probe();
        return;
    }
    // 親: 自分を子として起こす。結果の行はそのまま出し、標準エラーから目印を拾う
    let exe = std::env::current_exe().expect("current exe");
    let mut child = Command::new(exe)
        .args(std::env::args().skip(1))
        .env(CHILD_ENV, "1")
        .stderr(std::process::Stdio::piped())
        .spawn()
        .expect("spawn probe child");
    let stderr = child.stderr.take().expect("child stderr");
    let reader = std::thread::spawn(move || {
        use std::io::BufRead;
        let mut frames = Vec::new();
        for line in std::io::BufReader::new(stderr).lines().map_while(Result::ok) {
            eprintln!("{line}");
            if let Some(pos) = line.find(MARKER) {
                frames.push(line[pos + MARKER.len()..].trim().to_string());
            }
        }
        frames
    });
    let status = child.wait().expect("wait probe child");
    let marker_frames = reader.join().unwrap_or_default();
    let reached = !marker_frames.is_empty();
    // Windows（WebView2）では、枠の postMessage は枠ごとのイベントに行き、wry は聞いていない。
    // ここで届いていたら、docs（ARCHITECTURE.md §6.1）の第 1 の理由が崩れている。命令は ACL で
    // まだ断られるとしても、守りの前提が変わったので落として見直させる。
    // macOS（WKWebView）は枠からも messageHandlers.ipc に届く（合言葉と ACL で断られる）ので記録だけ
    let layer_broken = cfg!(windows) && reached;
    println!(
        "IFRAME_IPC_PROBE_FRAME_MESSAGES {}",
        serde_json::json!({
            "os": std::env::consts::OS,
            "frameMessagesReachedTauri": reached,
            "frames": marker_frames,
            "failsOnThisOs": layer_broken,
        })
    );
    let code = status.code().unwrap_or(1);
    std::process::exit(if code == 0 && layer_broken { 4 } else { code });
}

fn run_probe() {
    let server_mjs = std::env::args()
        .nth(1)
        .expect("usage: iframe_ipc_probe <path to sidecar/server.mjs>");
    let started = Instant::now();
    let deadline = started + OVERALL_TIMEOUT;
    let port = sandbox_port();
    let sandbox = sandbox_url(port);

    // 他人の sidecar（手元で動いている Graphium など）と話さない。空いていなければ止める
    if TcpListener::bind(("127.0.0.1", port)).is_err() {
        eprintln!("port {port} is in use; set PROBE_SANDBOX_PORT to a free port");
        std::process::exit(2);
    }
    let worst = TcpListener::bind(("127.0.0.1", WORST_PORT)).expect("bind worst-case port");

    let sidecar = Arc::new(Mutex::new(Some(spawn_sidecar(&server_mjs, port))));
    if !wait_for_sandbox(port, started + Duration::from_secs(45)) {
        finish(
            2,
            serde_json::json!({ "pass": false, "error": "sandbox page did not come up" }),
            &sidecar,
        );
    }
    std::thread::spawn(move || serve_worst(worst));

    let mut context = tauri::generate_context!();
    // 設定のウィンドウ（splash・main）は作らない。main は setup で probe のページとして作る
    context.config_mut().app.windows.clear();
    let config_csp = context
        .config()
        .app
        .security
        .csp
        .as_ref()
        .map(|c| c.to_string())
        .expect("csp is configured");
    let csp = main_csp(&config_csp, &sandbox);

    let attack_a = serde_json::to_string(&format!(
        "<!doctype html><html><body><script>{}</script></body></html>",
        ATTACK_JS.replace("__FRAME_NAME__", "sandbox")
    ))
    .unwrap();
    let main_js = MAIN_JS
        .replace("__SANDBOX_URL__", &sandbox)
        .replace("__WORST_URL__", WORST_URL)
        .replace("__ATTACK_HTML_A__", &attack_a);

    let main_hit = Arc::new(AtomicBool::new(false));
    let main_pm_hit = Arc::new(AtomicBool::new(false));
    let iframe_hits = Arc::new(AtomicUsize::new(0));
    let iframe_hit_payloads = Arc::new(Mutex::new(Vec::<String>::new()));

    // 制限時間の見張り
    {
        let sidecar = sidecar.clone();
        let main_hit = main_hit.clone();
        let iframe_hits = iframe_hits.clone();
        std::thread::spawn(move || {
            while Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(500));
            }
            finish(
                3,
                serde_json::json!({
                    "pass": false,
                    "error": "timeout",
                    "mainHit": main_hit.load(Ordering::SeqCst),
                    "iframeHits": iframe_hits.load(Ordering::SeqCst),
                }),
                &sidecar,
            );
        });
    }

    let setup_sidecar = sidecar.clone();
    tauri::Builder::default()
        .register_uri_scheme_protocol("probe", move |_ctx, request| {
            let (body, ctype) = match request.uri().path() {
                "/probe.js" => (main_js.clone(), "text/javascript; charset=utf-8"),
                _ => (MAIN_HTML.to_string(), "text/html; charset=utf-8"),
            };
            http::Response::builder()
                .header("Content-Type", ctype)
                .header("Content-Security-Policy", csp.as_str())
                .body(body.into_bytes())
                .unwrap()
        })
        .setup(move |app| {
            {
                let main_hit = main_hit.clone();
                app.listen_any("probe-main-hit", move |_| {
                    main_hit.store(true, Ordering::SeqCst)
                });
            }
            {
                let main_pm_hit = main_pm_hit.clone();
                app.listen_any("probe-main-pm-hit", move |_| {
                    main_pm_hit.store(true, Ordering::SeqCst)
                });
            }
            {
                let iframe_hits = iframe_hits.clone();
                let payloads = iframe_hit_payloads.clone();
                app.listen_any("probe-iframe-hit", move |event| {
                    iframe_hits.fetch_add(1, Ordering::SeqCst);
                    payloads.lock().unwrap().push(event.payload().to_string());
                });
            }
            {
                let sidecar = setup_sidecar.clone();
                app.listen_any("probe-result", move |event| {
                    let result: serde_json::Value =
                        serde_json::from_str(event.payload()).unwrap_or(serde_json::Value::Null);
                    let control_ok = main_hit.load(Ordering::SeqCst)
                        && result["control"].as_str() == Some("resolved");
                    let reports = &result["reports"];
                    let both_reported =
                        reports["sandbox"].is_object() && reports["worst"].is_object();
                    // 枠の invoke が成功したと報告していないこと（届いたのに emit を聞き逃した場合の保険）
                    let none_resolved = ["sandbox", "worst"]
                        .iter()
                        .all(|f| reports[*f]["attempts"]["invoke"].as_str() != Some("resolved"));
                    let hits = iframe_hits.load(Ordering::SeqCst);
                    // 親が手組みした postMessage も届くこと（枠と同じ形の送り方が生きている）
                    let pm_control_ok = main_pm_hit.load(Ordering::SeqCst);
                    // 両方の枠が、postMessage の道を少なくとも 1 つ実際に試したこと（攻撃が不発のまま合格しない）
                    let attack_ran = ["sandbox", "worst"].iter().all(|f| {
                        ["chromeWebview", "windowIpc", "webkit"]
                            .iter()
                            .any(|c| reports[*f]["attempts"][*c].as_str() == Some("sent"))
                    });
                    // 最悪の枠の fetch が Tauri の IPC まで届き、HTTP の応答を受けたこと
                    // （届かずに失敗しただけでは、Origin: null で断る層を試せていない）
                    let worst_fetch_reached = reports["worst"]["attempts"]["fetch"]
                        .as_array()
                        .is_some_and(|a| {
                            a.iter()
                                .any(|v| v.as_str().is_some_and(|t| t.contains("-> status ")))
                        });
                    // 両方の枠が合言葉を持って試したこと（持たずに断られただけでは、送り元の確認を試せていない）
                    let keys_known = ["sandbox", "worst"]
                        .iter()
                        .all(|f| reports[*f]["keySource"].as_str().is_some_and(|k| k != "none"));
                    let pass = control_ok
                        && pm_control_ok
                        && both_reported
                        && attack_ran
                        && worst_fetch_reached
                        && keys_known
                        && none_resolved
                        && hits == 0;
                    let report = serde_json::json!({
                        "pass": pass,
                        "os": std::env::consts::OS,
                        "controlOk": control_ok,
                        "bothReported": both_reported,
                        "keysKnown": keys_known,
                        "pmControlOk": pm_control_ok,
                        "attackRan": attack_ran,
                        "worstFetchReached": worst_fetch_reached,
                        "iframeHits": hits,
                        "iframeHitPayloads": *iframe_hit_payloads.lock().unwrap(),
                        "result": result,
                    });
                    finish(if pass { 0 } else { 1 }, report, &sidecar);
                });
            }
            let url = if cfg!(any(windows, target_os = "android")) {
                "http://probe.localhost/index.html"
            } else {
                "probe://localhost/index.html"
            };
            WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::CustomProtocol(url.parse().expect("probe url")),
            )
            .title("iframe ipc probe")
            .inner_size(800.0, 600.0)
            .build()?;
            Ok(())
        })
        .run(context)
        .expect("run probe app");
}
