//! 隔離ページを出す小さな http の口（iPad。sidecar が無い端末用）。
//!
//! 枠の中のコードを「アプリの外」の扱いにするには、隔離ページを http から出す必要がある
//! （独自スキームから出すと、合言葉が漏れたときに命令が届く）。ここはそのためだけの口で、
//! 127.0.0.1 の空き番号で待ち、**切符**（1 回限り・30 秒）を持つ要求にだけ隔離ページを返す。
//!
//! - 切符を作れるのは命令 `sandbox_ticket` だけ。CSP は切符に結び、URL からは変えられない
//! - 切符には証明（別の乱数）が付く。画面は、隔離ページの ready に入った証明が合うまで何も渡さない。
//!   裏に回っている間に別のアプリが同じ番号を取っても、証明が合わないので中身は渡らない
//! - 鍵・ノート・設定には触らない。このファイルから core_host を参照しないこと
//!
//! ページと CSP の正本は TypeScript（src/server/services/sandbox-page.ts）。ここには書き出した型
//! （src-tauri/sandbox/）を埋め込み、差し込み口だけを埋める。ずれは両方のテストが見つける。

use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::os::fd::AsRawFd;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;
use tauri::utils::config::{Csp, CspDirectiveSources};

const PAGE_TEMPLATE: &str = include_str!("../sandbox/panel.html");
const CSP_TEMPLATE: &str = include_str!("../sandbox/panel.csp.txt");
const PROOF_SLOT: &str = "__GRAPHIUM_PROOF__";
const CONNECT_SLOT: &str = "__GRAPHIUM_CONNECT__";
const RESOURCE_SLOT: &str = " __GRAPHIUM_RESOURCE__";

const TICKET_TTL: Duration = Duration::from_secs(30);
const MAX_TICKETS: usize = 256;
const MAX_HEAD: usize = 8 * 1024;
const HEAD_DEADLINE: Duration = Duration::from_secs(5);
const SELF_CHECK_DEADLINE: Duration = Duration::from_secs(2);
const MAX_CONNECTIONS: usize = 32;
/// 上限に達していても、来たばかりの接続はこの間は切らない（混んでいるだけのまともな要求を守る）
const CONNECTION_GRACE: Duration = Duration::from_millis(250);
const MAX_DOMAINS: usize = 20;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn random_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

// ── 通信先の宣言 ──

/// 画面側（panel-domains.ts）で検査したものを、形だけもう一度見る
fn domain_ok(v: &str, allow_wss: bool) -> bool {
    let rest = match v.strip_prefix("https://") {
        Some(r) => r.strip_prefix("*.").unwrap_or(r),
        None if allow_wss => match v.strip_prefix("wss://") {
            Some(r) => r,
            None => return false,
        },
        None => return false,
    };
    let (host, port) = match rest.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (rest, None),
    };
    if let Some(p) = port {
        if p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) || p.parse::<u16>().map_or(true, |n| n == 0) {
            return false;
        }
    }
    let labels: Vec<&str> = host.split('.').collect();
    const INTERNAL: [&str; 11] = [
        "local", "internal", "lan", "localhost", "corp", "home", "intranet", "localdomain", "test", "example",
        "invalid",
    ];
    let last = labels[labels.len() - 1];
    host.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|l| {
            !l.is_empty()
                && l.len() <= 63
                && !l.starts_with('-')
                && !l.ends_with('-')
                && !l.starts_with("0x")
                && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
        && !last.bytes().all(|b| b.is_ascii_digit())
        && !INTERNAL.contains(&last)
        && !host.ends_with("home.arpa")
}

fn domains_ok(list: &[String], allow_wss: bool) -> bool {
    list.len() <= MAX_DOMAINS && list.iter().all(|d| domain_ok(d, allow_wss))
}

// ── 型の差し込み ──

fn panel_page(proof: &str) -> String {
    PAGE_TEMPLATE.replace(PROOF_SLOT, proof)
}

fn panel_csp(connect: &[String], resource: &[String]) -> String {
    let connect = if connect.is_empty() { "'none'".to_string() } else { connect.join(" ") };
    let resource = if resource.is_empty() { String::new() } else { format!(" {}", resource.join(" ")) };
    CSP_TEMPLATE.trim_end().replace(CONNECT_SLOT, &connect).replace(RESOURCE_SLOT, &resource)
}

// ── 切符 ──

struct Ticket {
    body: String,
    /// None は自分の口が生きているかの確認用（ページではない）
    csp: Option<String>,
    born: SystemTime,
}

impl Ticket {
    fn expired(&self) -> bool {
        // 時計が戻ったときも切れた扱いにする
        self.born.elapsed().map_or(true, |d| d > TICKET_TTL)
    }
}

#[derive(Serialize)]
pub struct TicketReply {
    url: String,
    proof: String,
}

struct Running {
    stop: Arc<AtomicBool>,
    thread: JoinHandle<()>,
}

struct Inner {
    port: u16,
    tickets: Mutex<HashMap<String, Ticket>>,
    /// 応え終わっていない接続（古い順）
    open: Mutex<VecDeque<(u64, Instant, TcpStream)>>,
}

pub struct SandboxHost {
    inner: Arc<Inner>,
    running: Mutex<Option<Running>>,
}

impl SandboxHost {
    /// 空き番号を取って待ち始める
    pub fn bind() -> std::io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        let inner = Arc::new(Inner {
            port: listener.local_addr()?.port(),
            tickets: Mutex::default(),
            open: Mutex::default(),
        });
        let running = Mutex::new(Some(serve(inner.clone(), listener)?));
        Ok(Self { inner, running })
    }

    pub fn port(&self) -> u16 {
        self.inner.port
    }

    fn put(&self, body: String, csp: Option<String>) -> String {
        let id = random_id();
        let mut tickets = lock(&self.inner.tickets);
        tickets.retain(|_, t| !t.expired());
        // 使われない切符が溜まったら、いちばん古いものから捨てる
        while tickets.len() >= MAX_TICKETS {
            let Some(oldest) = tickets.iter().min_by_key(|(_, t)| t.born).map(|(k, _)| k.clone()) else { break };
            tickets.remove(&oldest);
        }
        tickets.insert(id.clone(), Ticket { body, csp, born: SystemTime::now() });
        id
    }

    /// 自分の口が自分の応答を返すか。裏に回った間に閉じた・別のアプリに取られた、を見分ける
    pub fn self_check(&self) -> Result<(), String> {
        let expected = random_id();
        let id = self.put(expected.clone(), None);
        let result = self.ask(&id);
        lock(&self.inner.tickets).remove(&id);
        let reply = result.map_err(|e| format!("{:?}", e.kind()))?;
        let ok = reply.starts_with("HTTP/1.1 200 ") && reply.ends_with(&expected);
        if ok { Ok(()) } else { Err("not-mine".into()) }
    }

    fn ask(&self, id: &str) -> std::io::Result<String> {
        let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, self.inner.port));
        let deadline = Instant::now() + SELF_CHECK_DEADLINE;
        let mut s = TcpStream::connect_timeout(&addr, SELF_CHECK_DEADLINE)?;
        s.set_write_timeout(Some(SELF_CHECK_DEADLINE))?;
        write!(s, "GET /s/{id} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n", self.inner.port)?;
        // 期限は全体で 1 つ。番号を取った相手に少しずつ返されても、ここで止まり続けない
        let mut out = Vec::new();
        let mut buf = [0u8; 1024];
        while out.len() <= MAX_HEAD {
            let left = time_left(deadline).ok_or(std::io::ErrorKind::TimedOut)?;
            s.set_read_timeout(Some(left))?;
            let n = s.read(&mut buf)?;
            if n == 0 {
                return Ok(String::from_utf8_lossy(&out).into_owned());
            }
            out.extend_from_slice(&buf[..n]);
        }
        Err(std::io::ErrorKind::InvalidData.into())
    }

    /// 口が死んでいたら、同じ番号で待ち直す（番号は CSP に書いてあるので変えられない）
    fn ensure_alive(&self) -> Result<(), String> {
        let mut running = lock(&self.running);
        if self.self_check().is_ok() {
            return Ok(());
        }
        if let Some(old) = running.take() {
            old.stop.store(true, Ordering::SeqCst);
            let _ = old.thread.join();
        }
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, self.inner.port)).map_err(|_| "port-lost")?;
        *running = Some(serve(self.inner.clone(), listener).map_err(|_| "port-lost")?);
        self.self_check().map_err(|_| "port-lost".to_string())
    }

    pub fn issue(&self, kind: &str, connect: &[String], resource: &[String]) -> Result<TicketReply, String> {
        if kind != "panel" {
            return Err("unsupported-kind".into());
        }
        if !domains_ok(connect, true) || !domains_ok(resource, false) {
            return Err("bad-domain".into());
        }
        self.ensure_alive()?;
        let proof = random_id();
        let id = self.put(panel_page(&proof), Some(panel_csp(connect, resource)));
        Ok(TicketReply { url: format!("http://127.0.0.1:{}/s/{id}", self.inner.port), proof })
    }
}

// ── 待ち受け ──

fn time_left(deadline: Instant) -> Option<Duration> {
    deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())
}

fn serve(inner: Arc<Inner>, listener: TcpListener) -> std::io::Result<Running> {
    listener.set_nonblocking(true)?;
    let stop = Arc::new(AtomicBool::new(false));
    let stopped = stop.clone();
    let thread = std::thread::Builder::new().name("sandbox-host".into()).spawn(move || {
        let mut serial = 0u64;
        while !stopped.load(Ordering::SeqCst) {
            let mut p = libc::pollfd { fd: listener.as_raw_fd(), events: libc::POLLIN, revents: 0 };
            // SAFETY: p は 1 件ぶんの有効な領域で、fd は listener が持っている間だけ使う
            let n = unsafe { libc::poll(&mut p, 1, 250) };
            if n == 0 {
                continue;
            }
            if p.revents & (libc::POLLERR | libc::POLLHUP | libc::POLLNVAL) != 0 {
                return; // 裏に回った間に OS が閉じた。次の切符で待ち直す
            }
            // 待っている接続があるときだけ空ける
            if !make_room(&inner) {
                // 次の接続は OS の待ち行列に並んだまま待つ
                std::thread::sleep(Duration::from_millis(5));
                continue;
            }
            match listener.accept() {
                Ok((stream, _)) => {
                    let Ok(handle) = stream.try_clone() else { continue };
                    serial += 1;
                    lock(&inner.open).push_back((serial, Instant::now(), handle));
                    let slot = Slot(inner.clone(), serial);
                    // スレッドを作れなければ、閉包ごと slot が落ちて枠が戻る
                    let _ = std::thread::Builder::new().spawn(move || {
                        let _ = answer(&slot, stream);
                    });
                }
                Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::Interrupted) => {}
                // 失敗が続いても空回りしない
                Err(_) => std::thread::sleep(Duration::from_millis(250)),
            }
        }
    })?;
    Ok(Running { stop, thread })
}

/// 次の接続を受ける枠があるか。上限に達していたら、いちばん長く居座っている接続を切って空ける。
/// 画面の要求はすぐ終わるので、猶予を過ぎて残っているのは黙ったままの相手。空くまで待ち続けると、
/// 別のアプリが口を塞げてしまう
fn make_room(inner: &Inner) -> bool {
    let mut open = lock(&inner.open);
    if open.len() < MAX_CONNECTIONS {
        return true;
    }
    if open.front().is_some_and(|(_, since, _)| since.elapsed() < CONNECTION_GRACE) {
        return false;
    }
    if let Some((_, _, idle)) = open.pop_front() {
        let _ = idle.shutdown(Shutdown::Both);
    }
    true
}

struct Slot(Arc<Inner>, u64);

impl Drop for Slot {
    fn drop(&mut self) {
        lock(&self.0.open).retain(|(n, _, _)| *n != self.1);
    }
}

fn read_head(stream: &mut TcpStream) -> Option<String> {
    let deadline = Instant::now() + HEAD_DEADLINE;
    let mut head = Vec::new();
    let mut buf = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        let left = time_left(deadline)?;
        stream.set_read_timeout(Some(left)).ok()?;
        let n = stream.read(&mut buf).ok().filter(|n| *n > 0)?;
        head.extend_from_slice(&buf[..n]);
        if head.len() > MAX_HEAD {
            return None;
        }
    }
    String::from_utf8(head).ok()
}

/// 要求の頭から切符を取り出す。決まりに合わないものは全部 None（404）
fn ticket_in(head: &str, port: u16) -> Option<(&str, Option<&str>)> {
    let mut lines = head.split("\r\n");
    let mut request = lines.next()?.split(' ');
    let (method, path, version) = (request.next()?, request.next()?, request.next()?);
    if method != "GET" || !version.starts_with("HTTP/1.") || request.next().is_some() {
        return None;
    }
    let (mut host, mut dest) = (None, None);
    for line in lines.take_while(|l| !l.is_empty()) {
        let (name, value) = line.split_once(':')?;
        let slot = match name.to_ascii_lowercase().as_str() {
            "host" => &mut host,
            "sec-fetch-dest" => &mut dest,
            _ => continue,
        };
        // 2 つあるものは、どちらを信じるかを決めずに断る
        if slot.replace(value.trim()).is_some() {
            return None;
        }
    }
    if host != Some(format!("127.0.0.1:{port}").as_str()) {
        return None;
    }
    let id = path.strip_prefix("/s/")?;
    let shaped = id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit());
    shaped.then_some((id, dest))
}

fn answer(slot: &Slot, mut stream: TcpStream) -> std::io::Result<()> {
    let inner = &*slot.0;
    stream.set_nonblocking(false)?;
    stream.set_write_timeout(Some(HEAD_DEADLINE))?;
    let ticket = read_head(&mut stream).and_then(|head| {
        let (id, dest) = ticket_in(&head, inner.port)?;
        if dest.is_some_and(|d| d != "iframe") {
            return None;
        }
        // ここで取り除く = 1 回限り
        lock(&inner.tickets).remove(id).filter(|t| !t.expired())
    });
    const COMMON: &str = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n";
    let Some(t) = ticket else {
        return write!(stream, "HTTP/1.1 404 Not Found\r\n{COMMON}Content-Length: 0\r\n\r\n");
    };
    // 切符は使い終わったので、混み合っても応答の途中では切らない（上限の数えから外す）
    lock(&inner.open).retain(|(n, _, _)| *n != slot.1);
    let typed = match &t.csp {
        Some(csp) => format!("Content-Type: text/html; charset=utf-8\r\nContent-Security-Policy: {csp}\r\n"),
        None => "Content-Type: text/plain\r\n".into(),
    };
    write!(stream, "HTTP/1.1 200 OK\r\n{COMMON}{typed}Content-Length: {}\r\n\r\n{}", t.body.len(), t.body)
}

// ── アプリとのつなぎ ──

/// 主画面の CSP の frame-src を、この口だけに置き換える
fn allow_frames(csp: Csp, port: u16) -> Csp {
    let mut map: HashMap<String, CspDirectiveSources> = csp.into();
    map.insert("frame-src".into(), CspDirectiveSources::List(vec![format!("http://127.0.0.1:{port}/s/")]));
    Csp::DirectiveMap(map)
}

/// 画面を作る前に呼ぶ。番号を取れない・CSP が無いときは None（枠は出せないまま）
pub fn start<R: tauri::Runtime>(context: &mut tauri::Context<R>) -> Option<SandboxHost> {
    let security = &mut context.config_mut().app.security;
    let csp = security.csp.clone()?;
    let host = SandboxHost::bind().ok()?;
    security.csp = Some(allow_frames(csp, host.port()));
    Some(host)
}

/// 枠を 1 つ出すための切符を作る
#[tauri::command]
pub async fn sandbox_ticket(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    kind: String,
    connect: Vec<String>,
    resource: Vec<String>,
) -> Result<TicketReply, String> {
    use tauri::Manager;
    if webview.label() != "main" {
        return Err("not-allowed".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let host = app.try_state::<SandboxHost>().ok_or("unavailable")?;
        host.issue(&kind, &connect, &resource)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(host: &SandboxHost, raw: &str) -> String {
        let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, host.port())).unwrap();
        s.write_all(raw.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    fn path_of(t: &TicketReply) -> String {
        t.url.splitn(4, '/').nth(3).unwrap().to_string()
    }

    fn request(host: &SandboxHost, path: &str, extra: &str) -> String {
        get(host, &format!("GET /{path} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n{extra}\r\n", host.port()))
    }

    const NOT_FOUND: &str = "HTTP/1.1 404 ";

    #[test]
    fn a_ticket_works_once_and_carries_its_proof() {
        let host = SandboxHost::bind().unwrap();
        let t = host.issue("panel", &[], &[]).unwrap();
        let first = request(&host, &path_of(&t), "Sec-Fetch-Dest: iframe\r\n");
        assert!(first.starts_with("HTTP/1.1 200 "));
        assert!(first.contains(&format!("proof: \"{}\"", t.proof)));
        assert!(first.contains("Content-Security-Policy: sandbox allow-scripts allow-forms; default-src 'none'"));
        assert!(!first.contains("__GRAPHIUM_"));
        assert!(request(&host, &path_of(&t), "").starts_with(NOT_FOUND));
    }

    #[test]
    fn everything_else_is_refused_without_spending_the_ticket() {
        let host = SandboxHost::bind().unwrap();
        let p = host.port();
        let t = host.issue("panel", &[], &[]).unwrap();
        let path = path_of(&t);
        let bad = [
            format!("GET /{path} HTTP/1.1\r\nHost: localhost:{p}\r\n\r\n"),
            format!("GET /{path} HTTP/1.1\r\nHost: evil.example:{p}\r\n\r\n"),
            format!("GET /{path} HTTP/1.1\r\n\r\n"),
            format!("GET /{path} HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nHost: 127.0.0.1:{p}\r\n\r\n"),
            format!("GET http://127.0.0.1:{p}/{path} HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\n\r\n"),
            format!("POST /{path} HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\n\r\n"),
            format!("GET /{path}?x=1 HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\n\r\n"),
            format!("GET /{path} HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nSec-Fetch-Dest: document\r\n\r\n"),
            format!("GET /{path} HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nSec-Fetch-Dest: empty\r\n\r\n"),
            format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\n\r\n"),
            format!("GET /s/{} HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\n\r\n", random_id()),
        ];
        for raw in bad {
            assert!(get(&host, &raw).starts_with(NOT_FOUND), "{raw}");
        }
        let long = format!("GET /{path} HTTP/1.1\r\nHost: 127.0.0.1:{p}\r\nX: {}\r\n\r\n", "a".repeat(MAX_HEAD));
        assert!(!get(&host, &long).starts_with("HTTP/1.1 200 "));
        assert!(request(&host, &path, "").starts_with("HTTP/1.1 200 "));
    }

    #[test]
    fn an_old_ticket_is_refused() {
        let host = SandboxHost::bind().unwrap();
        let t = host.issue("panel", &[], &[]).unwrap();
        for ticket in lock(&host.inner.tickets).values_mut() {
            ticket.born = SystemTime::now() - TICKET_TTL - Duration::from_secs(1);
        }
        assert!(request(&host, &path_of(&t), "").starts_with(NOT_FOUND));
    }

    #[test]
    fn declarations_that_could_bend_the_csp_are_refused() {
        let host = SandboxHost::bind().unwrap();
        let one = |s: &str| vec![s.to_string()];
        for bad in [
            "https://a.com; script-src *", "https://a.com,b.com", "https://a.com b.com", "https://a.com\r\nX: y",
            "http://a.com", "https://127.0.0.1", "https://localhost", "https://x.localhost", "https://nas.local", "https://nas.home.arpa",
            "https://a.com/path", "https://u@a.com", "https://a.com:0", "https://a.com:99999", "https://*.com",
            "https://0x7f.1.a", "https://A.com", "*", "'self'", "data:", "https://", "https://a..com", "https://[::1]",
        ] {
            assert_eq!(host.issue("panel", &one(bad), &[]).err().as_deref(), Some("bad-domain"), "{bad}");
            assert_eq!(host.issue("panel", &[], &one(bad)).err().as_deref(), Some("bad-domain"), "{bad}");
        }
        // 画面側（panel-domains.ts）が通すものを、ここで切符ごと断らない
        assert!(host.issue("panel", &one("https://x.in-addr.arpa"), &[]).is_ok());
        assert!(host.issue("panel", &one("wss://a.com"), &[]).is_ok());
        assert!(host.issue("panel", &[], &one("wss://a.com")).is_err());
        assert!(host.issue("panel", &vec!["https://a.com".into(); MAX_DOMAINS + 1], &[]).is_err());
        assert!(host.issue("other", &[], &[]).is_err());
    }

    /// TypeScript が書き出した見本と 1 文字も違わないこと（ページと CSP の正本は TypeScript 側）
    #[test]
    fn output_matches_the_typescript_source() {
        #[derive(serde::Deserialize)]
        struct Case {
            connect: Vec<String>,
            resource: Vec<String>,
            csp: String,
        }
        let cases: Vec<Case> = serde_json::from_str(include_str!("../sandbox/panel.cases.json")).unwrap();
        assert!(cases.len() >= 3);
        for c in cases {
            assert_eq!(panel_csp(&c.connect, &c.resource), c.csp);
        }
        assert_eq!(PAGE_TEMPLATE.matches(PROOF_SLOT).count(), 1);
    }

    #[test]
    fn the_same_port_comes_back_after_the_listener_dies() {
        let host = SandboxHost::bind().unwrap();
        let running = lock(&host.running).take().unwrap();
        running.stop.store(true, Ordering::SeqCst);
        running.thread.join().unwrap();
        assert!(host.self_check().is_err());
        let t = host.issue("panel", &[], &[]).unwrap();
        assert!(request(&host, &path_of(&t), "").starts_with("HTTP/1.1 200 "));
    }

    #[test]
    fn a_port_taken_by_someone_else_is_reported() {
        let host = SandboxHost::bind().unwrap();
        let running = lock(&host.running).take().unwrap();
        running.stop.store(true, Ordering::SeqCst);
        running.thread.join().unwrap();
        let other = TcpListener::bind((Ipv4Addr::LOCALHOST, host.port())).unwrap();
        std::thread::spawn(move || {
            for mut s in other.incoming().flatten() {
                let _ = s.read(&mut [0u8; 1024]);
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\n\r\nfake");
            }
        });
        assert_eq!(host.issue("panel", &[], &[]).err().as_deref(), Some("port-lost"));
    }

    #[test]
    fn silent_connections_cannot_block_the_host() {
        let host = SandboxHost::bind().unwrap();
        // 頭を送らない接続で、上限より多く埋める
        let _idle: Vec<_> = (0..MAX_CONNECTIONS + 8)
            .map(|_| TcpStream::connect((Ipv4Addr::LOCALHOST, host.port())).unwrap())
            .collect();
        let started = Instant::now();
        let t = host.issue("panel", &[], &[]).unwrap();
        assert!(request(&host, &path_of(&t), "").starts_with("HTTP/1.1 200 "));
        assert!(started.elapsed() < SELF_CHECK_DEADLINE);
        assert!(lock(&host.inner.open).len() <= MAX_CONNECTIONS);
    }

    #[test]
    fn many_frames_at_once_all_get_their_page() {
        let host = Arc::new(SandboxHost::bind().unwrap());
        let tickets: Vec<_> = (0..100).map(|_| host.issue("panel", &[], &[]).unwrap()).collect();
        let all: Vec<_> = tickets
            .into_iter()
            .map(|t| {
                let h = host.clone();
                std::thread::spawn(move || request(&h, &path_of(&t), ""))
            })
            .collect();
        for r in all {
            assert!(r.join().unwrap().starts_with("HTTP/1.1 200 "));
        }
    }

    #[test]
    fn a_slow_impostor_cannot_hold_the_check_open() {
        let host = SandboxHost::bind().unwrap();
        let running = lock(&host.running).take().unwrap();
        running.stop.store(true, Ordering::SeqCst);
        running.thread.join().unwrap();
        let other = TcpListener::bind((Ipv4Addr::LOCALHOST, host.port())).unwrap();
        std::thread::spawn(move || {
            for mut s in other.incoming().flatten() {
                std::thread::spawn(move || while s.write_all(b"x").is_ok() {
                    std::thread::sleep(Duration::from_millis(200));
                });
            }
        });
        let started = Instant::now();
        assert_eq!(host.issue("panel", &[], &[]).err().as_deref(), Some("port-lost"));
        assert!(started.elapsed() < SELF_CHECK_DEADLINE * 2 + Duration::from_secs(1));
    }

    #[test]
    fn the_app_csp_lets_in_only_this_host() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp = Csp::Policy(conf["app"]["security"]["csp"].as_str().unwrap().into());
        let before: HashMap<String, CspDirectiveSources> = csp.clone().into();
        let after: HashMap<String, CspDirectiveSources> = allow_frames(csp, 4567).into();
        assert_eq!(after.len(), before.len());
        for (k, v) in &after {
            let v: Vec<String> = v.clone().into();
            if k == "frame-src" {
                assert_eq!(v, ["http://127.0.0.1:4567/s/"]);
            } else {
                assert_eq!(v, Vec::<String>::from(before[k].clone()));
            }
        }
    }
}
