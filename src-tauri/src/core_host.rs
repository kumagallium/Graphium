//! 画面の中で動く中核のための土台（iPad。デスクトップ版には入らない）。
//!
//! 中核（サーバーのコード）を WebView の中で動かすとき、端末に触る 3 つを Rust が持つ:
//!   - 設定の保存（models.json など。アプリのデータ置き場の core-data/）
//!   - 鍵の札（API キーの値は OS の鍵の置き場に、送ってよい宛先は Rust だけが読むファイルに）
//!   - 外への通信（WebView からは CORS で出られない。鍵の差し込みもここでする。
//!     公開の Web ページを読むだけの通り道は別にあり、鍵を付けず、内向きの番地へは行かない）
//!
//! 鍵の値は画面に渡さない。画面が持つのは引換券（`graphium-credential:<id>`）だけで、
//! 送る直前に、札の宛先・種類ごとの口（メソッドとパス）・置き場所が合うときだけ本物に差し替える。
//! 守りの全体は docs/ARCHITECTURE.md §4.5。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, Once, OnceLock};
use std::time::Duration;

use base64::Engine;
use futures_util::future::{AbortHandle, Abortable};
use futures_util::StreamExt;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::Manager;

const TICKET_PREFIX: &str = "graphium-credential:";
/// 鍵の置き場のサービス名。デスクトップ版（sidecar）が使う `com.graphium.app` とは別にする
const KEYCHAIN_SERVICE: &str = "com.graphium.app.core-credentials";
const CREDENTIALS_FILE: &str = "credentials.json";

fn data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("data dir: {e}"))?
        .join("core-data");
    std::fs::create_dir_all(&dir).map_err(|e| format!("data dir: {e}"))?;
    Ok(dir)
}

/// 鍵の札（送ってよい宛先）の置き場。画面が書ける core-data/ とは別のフォルダにする
/// （大小文字を区別しない置き場で、名前違いの書き込みに上書きされないように）
fn credentials_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = data_dir(app)?.with_file_name("core-credentials");
    std::fs::create_dir_all(&dir).map_err(|e| format!("data dir: {e}"))?;
    Ok(dir.join(CREDENTIALS_FILE))
}

// ── 設定の保存 ──

/// 中核が読み書きしてよいファイル名か。鍵の札のファイルは Rust だけが読む
fn store_name_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 80
        && name.ends_with(".json")
        && name != CREDENTIALS_FILE
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-'))
}

#[derive(Serialize)]
pub struct StoredFiles {
    files: HashMap<String, String>,
    /// あるのに読めなかったもの。画面側は、空とみなして上書きしない
    unreadable: Vec<String>,
}

/// 起動時に 1 回、設定のファイルを全部読んで渡す（中核の読み書きは同期の約束なので、画面側に写しを持つ）
#[tauri::command]
pub fn core_store_load(app: tauri::AppHandle) -> Result<StoredFiles, String> {
    let dir = data_dir(&app)?;
    let mut out = StoredFiles { files: HashMap::new(), unreadable: Vec::new() };
    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !store_name_ok(&name) {
            continue;
        }
        match std::fs::read_to_string(entry.path()) {
            Ok(text) => {
                out.files.insert(name, text);
            }
            Err(_) => out.unreadable.push(name),
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn core_store_write(app: tauri::AppHandle, name: String, text: String) -> Result<(), String> {
    if !store_name_ok(&name) {
        return Err("invalid name".into());
    }
    let dir = data_dir(&app)?;
    let tmp = dir.join(format!(".{name}.tmp"));
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(&name)).map_err(|e| e.to_string())
}

// ── 鍵の札 ──

#[derive(Clone, Serialize, Deserialize)]
struct Credential {
    id: String,
    /// anthropic / openai / google / openai-compatible
    kind: String,
    /// 送ってよい宛先（スキーム・ホスト・ポート・パスの先頭）。末尾のスラッシュは無し。
    /// mcp だけは、サーバーの URL のパスまで（クエリは含まない）
    base: String,
    /// mcp: 鍵を入れるヘッダー名（小文字）。無ければ Authorization: Bearer
    #[serde(default, skip_serializing_if = "Option::is_none")]
    header: Option<String>,
    /// mcp: SSE 方式か（サーバーが流れの中で知らせてきた送信用の口への POST を許す）
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    sse: bool,
    /// 鍵の無い接続先（利用者が確かめた宛先、という印だけ）
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    keyless: bool,
}

/// 画面に返す形（値は含めない）
#[derive(Serialize)]
pub struct CredentialInfo {
    id: String,
    kind: String,
    base: String,
    ticket: String,
    /// 鍵の値が置き場に残っているか（置き場だけ消えた場合を見分ける）
    #[serde(rename = "hasSecret")]
    has_secret: bool,
    header: Option<String>,
    sse: bool,
    keyless: bool,
}

static CRED_LOCK: Mutex<()> = Mutex::new(());

fn load_credentials(app: &tauri::AppHandle) -> Result<Vec<Credential>, String> {
    let path = credentials_path(app)?;
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("credentials: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.to_string()),
    }
}

fn save_credentials(app: &tauri::AppHandle, list: &[Credential]) -> Result<(), String> {
    let path = credentials_path(app)?;
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn secret_get(id: &str) -> Option<String> {
    security_framework::passwords::get_generic_password(KEYCHAIN_SERVICE, id)
        .ok()
        .and_then(|b| String::from_utf8(b).ok())
}

/// iOS では「この端末だけ・ほかの端末に移らない・最初にロックを外すまで読めない」で置く。
/// macOS は昔ながらのキーチェーンで、この属性を持てない（試験でだけ使う）
fn secret_set(id: &str, value: &str) -> Result<(), String> {
    use security_framework::passwords::{set_generic_password_options, PasswordOptions};
    #[allow(unused_mut)]
    let mut options = PasswordOptions::new_generic_password(KEYCHAIN_SERVICE, id);
    #[cfg(target_os = "ios")]
    {
        use security_framework::access_control::{ProtectionMode, SecAccessControl};
        let access = SecAccessControl::create_with_protection(
            Some(ProtectionMode::AccessibleAfterFirstUnlockThisDeviceOnly),
            0,
        )
        .map_err(|e| format!("could not store the key: {e}"))?;
        options.set_access_control(access);
    }
    set_generic_password_options(value.as_bytes(), options).map_err(|e| format!("could not store the key: {e}"))
}

fn secret_delete(id: &str) -> Result<(), String> {
    const NOT_FOUND: i32 = -25300; // errSecItemNotFound
    match security_framework::passwords::delete_generic_password(KEYCHAIN_SERVICE, id) {
        Err(e) if e.code() != NOT_FOUND => Err(format!("could not delete the key: {e}")),
        _ => Ok(()),
    }
}

fn default_base(kind: &str) -> Option<&'static str> {
    match kind {
        "anthropic" => Some("https://api.anthropic.com"),
        "openai" => Some("https://api.openai.com/v1"),
        "google" => Some("https://generativelanguage.googleapis.com"),
        _ => None,
    }
}

/// 内向きの番地（http を許すのはここだけ）
fn is_private_host(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(d)) => d == "localhost" || d.ends_with(".local"),
        Some(url::Host::Ipv4(ip)) => ip.is_loopback() || ip.is_private() || ip.is_link_local(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

/// 札の宛先を整える。ユーザー名つき・クエリつき・http の公開ホストは受けない
fn normalize_base(kind: &str, base: Option<&str>) -> Result<String, String> {
    let raw = match base.map(str::trim).filter(|b| !b.is_empty()) {
        Some(b) => b.to_string(),
        None => default_base(kind)
            .ok_or("This provider needs an API base URL.")?
            .to_string(),
    };
    // Google はチャットが宛先の指定を使わない（一覧だけが使う）。食い違うので既定の宛先だけ受ける
    if kind == "google" && raw.trim_end_matches('/') != default_base("google").unwrap() {
        return Err("A custom API base URL is not supported for Google on this device.".into());
    }
    let url = Url::parse(&raw).map_err(|_| "The API base URL is not a valid URL.".to_string())?;
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
        return Err("The URL must not contain credentials or a fragment.".into());
    }
    if kind == "mcp" {
        // URL の中の鍵は画面の保存領域に残ってしまうので受けない
        if url.query_pairs().any(|(k, _)| secret_like_name(&k)) {
            return Err("This URL contains a key. Remove it from the URL and enter it as the API key instead.".into());
        }
    } else if url.query().is_some() {
        return Err("The API base URL must not contain a query.".into());
    }
    match url.scheme() {
        "https" => {}
        "http" if is_private_host(&url) => {}
        _ => return Err("The API base URL must use https (http is allowed only for local addresses).".into()),
    }
    if url.host().is_none() {
        return Err("The API base URL has no host.".into());
    }
    // 入力シートで宛先の全体が見える長さだけ受ける
    if url.host_str().is_some_and(|h| h.len() > 100) || url.as_str().len() > 300 {
        return Err("This URL is too long.".into());
    }
    if kind == "mcp" {
        return Ok(format!("{}{}", url.origin().ascii_serialization(), url.path()));
    }
    let mut path = url.path().trim_end_matches('/').to_string();
    // Anthropic は「/v1 あり・なし」のどちらで保存されていても同じ宛先として扱う
    if kind == "anthropic" {
        if let Some(stripped) = path.strip_suffix("/v1") {
            path = stripped.to_string();
        }
    }
    Ok(format!("{}{}", url.origin().ascii_serialization(), path))
}

fn known_kind(kind: &str) -> bool {
    matches!(kind, "anthropic" | "openai" | "google" | "openai-compatible" | "mcp")
}

fn secret_like_name(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n == "sig" || ["key", "token", "secret", "passw", "pwd", "auth", "credential", "jwt", "signature"].iter().any(|w| n.contains(w))
}

/// 応答から消す対象にするヘッダー名か。TS 側（key-prompt.ts の KEY_HEADER）と同じ規則にする
fn key_like_header(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    secret_like_name(&n) || n.contains("cookie") || n.contains("session")
}

/// 値そのものが鍵らしいか（16 文字以上で、英字と数字の両方を含む）
fn key_like_value(value: &str) -> bool {
    value.len() >= 16 && value.bytes().any(|b| b.is_ascii_alphabetic()) && value.bytes().any(|b| b.is_ascii_digit())
}

/// 鍵ではありえない値（真偽値・ごく短い語・10 文字までの数や日付・版番号）。
/// 名前が鍵らしいヘッダーでも、これを応答から消すと JSON の同じ文字が壊れる。
fn cannot_be_key(value: &str) -> bool {
    let number = value.strip_prefix(['v', 'V']).unwrap_or(value);
    value.len() <= 4
        || value.eq_ignore_ascii_case("true")
        || value.eq_ignore_ascii_case("false")
        || (value.len() <= 10 && !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit() || b == b'.' || b == b'-'))
}

/// 鍵を入れてよいヘッダー名か（小文字で返す）。つなぎ方や MCP の決まりに関わる名前は受けない
fn normalize_header(name: &str) -> Result<String, String> {
    let n = name.trim().to_ascii_lowercase();
    // HTTP のヘッダー名に使える文字（ドットなども含む）
    let token = !n.is_empty() && n.len() <= 80 && n.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b));
    let reserved = drop_request_header(&n)
        || n.starts_with("mcp-")
        || matches!(n.as_str(), "accept" | "content-type" | "transfer-encoding" | "te" | "upgrade" | "expect" | "last-event-id");
    if !token || reserved {
        return Err("This header name cannot carry a key.".into());
    }
    Ok(n)
}

/// 札を作るときの指定
#[derive(Default, Deserialize)]
pub struct CredentialTarget {
    pub kind: String,
    pub base: Option<String>,
    #[serde(default)]
    pub header: Option<String>,
    #[serde(default)]
    pub sse: bool,
    #[serde(default)]
    pub keyless: bool,
}

/// 鍵を登録して引換券を返す。同じ種類・宛先・値の札が既にあれば、それを返す。
/// 画面からは呼べない（鍵は入力シートからだけ入る）
fn store_credential(app: &tauri::AppHandle, cred: Credential, key: &str) -> Result<String, String> {
    let key = key.trim();
    if !cred.keyless && (key.is_empty() || key.len() > 4096 || key.starts_with(TICKET_PREFIX)) {
        return Err("The API key is empty or not valid.".into());
    }
    let _guard = CRED_LOCK.lock().unwrap();
    let mut list = load_credentials(app)?;
    if let Some(found) = list.iter().find(|c| {
        c.kind == cred.kind && c.base == cred.base && c.header == cred.header && c.sse == cred.sse && c.keyless == cred.keyless
            && (cred.keyless || secret_get(&c.id).as_deref() == Some(key))
    }) {
        return Ok(format!("{TICKET_PREFIX}{}", found.id));
    }
    let id = uuid::Uuid::new_v4().simple().to_string();
    if !cred.keyless {
        secret_set(&id, key)?;
    }
    list.push(Credential { id: id.clone(), ..cred });
    if let Err(e) = save_credentials(app, &list) {
        let _ = secret_delete(&id);
        return Err(e);
    }
    Ok(format!("{TICKET_PREFIX}{id}"))
}

/// 宛先と値から札を作る。画面からは呼べない（入力シートと、試験用の example だけ）
#[allow(dead_code)] // 使うのは試験用の example だけ
pub fn register_credential(app: &tauri::AppHandle, target: CredentialTarget, key: Option<String>) -> Result<String, String> {
    store_credential(app, checked_target(target)?, &key.unwrap_or_default())
}

/// 入力シートの文。画面からは言語だけを受け取る
/// （文を画面に決めさせると、宛先を隠した偽の案内で鍵を入れさせられる）
#[cfg_attr(not(target_os = "ios"), allow(dead_code))] // 読むのは iOS の入力シートだけ
struct PromptTexts {
    title: String,
    message: String,
    ok: &'static str,
    cancel: &'static str,
}

fn prompt_texts(lang: &str, cred: &Credential) -> Result<PromptTexts, String> {
    let url = Url::parse(&cred.base).map_err(|_| "Invalid URL.".to_string())?;
    let host = url.host_str().unwrap_or_default();
    let host = url.port().map_or(host.to_string(), |p| format!("{host}:{p}"));
    let pick = |ja: &'static str, ko: &'static str, en: &'static str| match lang {
        "ja" => ja,
        "ko" => ko,
        _ => en,
    };
    let title = if cred.keyless {
        pick("この接続先とやりとりしますか？", "이 연결 대상과 통신할까요?", "Connect to this server?")
    } else {
        pick("API キーの送り先", "API 키를 보낼 곳", "Where this API key will be sent")
    };
    let mut lines = vec![cred.base.clone()];
    if let Some(h) = &cred.header {
        lines.push(format!("{}: {h}", pick("ヘッダー", "헤더", "Header")));
    }
    if is_private_host(&url) {
        lines.push(pick(
            "この端末か、同じネットワークの中の機器です。",
            "이 기기 또는 같은 네트워크 안의 기기입니다.",
            "This is this device or a device on your local network.",
        ).into());
    }
    lines.push(if cred.keyless {
        pick("Graphium が内容を送り、返事を読みます。", "Graphium이 내용을 보내고 응답을 읽습니다.", "Graphium will send data to it and read its replies.")
    } else {
        pick("キーは、この送り先にだけ使われます。", "키는 이곳에만 사용됩니다.", "The key is used only for this destination.")
    }.into());
    Ok(PromptTexts {
        // ホスト名を、いちばん目に入る所に置く
        title: format!("{title}\n{host}"),
        message: lines.join("\n"),
        ok: pick("登録", "등록", "Register"),
        cancel: pick("キャンセル", "취소", "Cancel"),
    })
}

/// 宛先の指定を、確かめて整えた札の形にする（id はまだ無い）
fn checked_target(target: CredentialTarget) -> Result<Credential, String> {
    let CredentialTarget { kind, base, header, sse, keyless } = target;
    // 鍵の無い接続先は、MCP と OpenAI 互換（同じネットワークの Ollama・LM Studio など）だけ。
    // 鍵の要る口（Anthropic・OpenAI・Google）は鍵なしで登録させない
    let keyless_ok = kind == "mcp" || kind == "openai-compatible";
    if !known_kind(&kind) || (kind != "mcp" && (header.is_some() || sse)) || (keyless && !keyless_ok) {
        return Err("This provider is not supported on this device.".into());
    }
    let base = normalize_base(&kind, base.as_deref())?;
    let header = header.as_deref().map(normalize_header).transpose()?;
    Ok(Credential { id: String::new(), kind, base, header, sse, keyless })
}

/// OS の入力シート（伏せ字）で鍵を受け取り、登録して引換券を返す。やめたら None。
/// 宛先は、シートの文にも出す（どこへ送る鍵かを、画面の JS ではなく Rust が見せる）
#[tauri::command]
pub async fn credential_prompt(
    window: tauri::WebviewWindow,
    target: CredentialTarget,
    lang: String,
) -> Result<Option<String>, String> {
    let cred = checked_target(target)?;
    // 鍵の無い接続先は、欄を出さずに宛先だけを確かめてもらう
    let Some(key) = prompt_secret(&window, prompt_texts(&lang, &cred)?, !cred.keyless).await? else {
        return Ok(None);
    };
    // シートに出した宛先を、そのまま登録する
    store_credential(window.app_handle(), cred, &key).map(Some)
}

#[cfg(not(target_os = "ios"))]
async fn prompt_secret(_window: &tauri::WebviewWindow, _texts: PromptTexts, _with_field: bool) -> Result<Option<String>, String> {
    Err("The system key sheet is available only on iPad.".into())
}

#[cfg(target_os = "ios")]
async fn prompt_secret(window: &tauri::WebviewWindow, texts: PromptTexts, with_field: bool) -> Result<Option<String>, String> {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_foundation::NSString;
    use objc2_ui_kit::{
        UIAlertAction, UIAlertActionStyle, UIAlertController, UIAlertControllerStyle, UITextField,
        UITextInputTraits, UIViewController,
    };
    use std::ptr::NonNull;

    let (tx, mut rx) = tauri::async_runtime::channel::<Option<String>>(1);
    window
        .with_webview(move |webview| {
            // with_webview の中身は主スレッドで動く
            let Some(mtm) = MainThreadMarker::new() else { return };
            let parent = webview.view_controller() as *const UIViewController;
            let Some(parent) = (unsafe { parent.as_ref() }) else { return };
            let alert = UIAlertController::alertControllerWithTitle_message_preferredStyle(
                Some(&NSString::from_str(&texts.title)),
                Some(&NSString::from_str(&texts.message)),
                UIAlertControllerStyle::Alert,
                mtm,
            );
            let configure = RcBlock::new(|field: NonNull<UITextField>| {
                unsafe { field.as_ref() }.setSecureTextEntry(true);
            });
            if with_field {
                alert.addTextFieldWithConfigurationHandler(Some(&configure));
            }

            let cancel_tx = tx.clone();
            let on_cancel = RcBlock::new(move |_: NonNull<UIAlertAction>| {
                let _ = cancel_tx.try_send(None);
            });
            alert.addAction(&UIAlertAction::actionWithTitle_style_handler(
                Some(&NSString::from_str(texts.cancel)),
                UIAlertActionStyle::Cancel,
                Some(&on_cancel),
                mtm,
            ));
            // 欄を先に取り出して持つ（alert 自身を持つと、互いに持ち合って解放されない）
            let field = alert.textFields().and_then(|f| f.firstObject());
            let on_ok = RcBlock::new(move |_: NonNull<UIAlertAction>| {
                let text = field.as_ref().and_then(|f| f.text()).map(|t| t.to_string());
                if let Some(f) = field.as_ref() {
                    f.setText(None);
                }
                let _ = tx.try_send(if with_field {
                    text.filter(|t| !t.trim().is_empty())
                } else {
                    Some(String::new())
                });
            });
            alert.addAction(&UIAlertAction::actionWithTitle_style_handler(
                Some(&NSString::from_str(texts.ok)),
                UIAlertActionStyle::Default,
                Some(&on_ok),
                mtm,
            ));
            parent.presentViewController_animated_completion(&alert, true, None);
        })
        .map_err(|e| format!("could not open the key sheet: {e}"))?;
    // シートが出せなかったときは送り手が消え、None が返る
    Ok(rx.recv().await.flatten())
}

#[tauri::command]
pub fn credential_list(app: tauri::AppHandle) -> Result<Vec<CredentialInfo>, String> {
    let _guard = CRED_LOCK.lock().unwrap();
    Ok(load_credentials(&app)?
        .into_iter()
        .map(|c| CredentialInfo {
            ticket: format!("{TICKET_PREFIX}{}", c.id),
            has_secret: c.keyless || secret_get(&c.id).is_some(),
            header: c.header,
            sse: c.sse,
            keyless: c.keyless,
            id: c.id,
            kind: c.kind,
            base: c.base,
        })
        .collect())
}

#[tauri::command]
pub fn credential_delete(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let _guard = CRED_LOCK.lock().unwrap();
    let mut list = load_credentials(&app)?;
    // 値を先に消す。消せなければ札を残し、次の片付けでやり直せるようにする
    secret_delete(&id)?;
    list.retain(|c| c.id != id);
    save_credentials(&app, &list)
}

// ── 外への通信 ──

#[derive(Deserialize)]
pub struct NetRequest {
    id: String,
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    /// 本文（base64）。無ければ None
    body: Option<String>,
    /// 応答ヘッダー・本文の間隔を待つ上限
    #[serde(rename = "timeoutMs")]
    timeout_ms: u64,
    /// 公開の Web ページを読むだけの要求（鍵なし・GET だけ・内向きの番地へは行かない）
    #[serde(default)]
    public: bool,
}

#[derive(Serialize)]
pub struct NetHead {
    status: u16,
    headers: Vec<(String, String)>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum NetEvent {
    Chunk { data: String },
    End,
    Error { message: String },
}

#[derive(Default)]
struct Aborts {
    running: HashMap<String, AbortHandle>,
    /// 要求より先に届いた中断（古いものから捨てる）
    early: std::collections::VecDeque<String>,
}

fn aborts() -> &'static Mutex<Aborts> {
    static MAP: OnceLock<Mutex<Aborts>> = OnceLock::new();
    MAP.get_or_init(Default::default)
}

const ABORTED: &str = "aborted";

/// 走っている要求 1 件の席。手放すと消える
struct RunningRequest {
    id: String,
}

impl RunningRequest {
    fn start(id: String) -> Result<(Self, futures_util::future::AbortRegistration), String> {
        let mut a = aborts().lock().unwrap();
        if let Some(i) = a.early.iter().position(|x| *x == id) {
            a.early.remove(i);
            return Err(ABORTED.into());
        }
        if id.is_empty() || id.len() > 64 || a.running.contains_key(&id) {
            return Err("Invalid request id.".into());
        }
        let (handle, registration) = AbortHandle::new_pair();
        a.running.insert(id.clone(), handle);
        Ok((Self { id }, registration))
    }

    /// 次の段（本文）の分。もう中断されていれば None
    fn renew(&self) -> Option<futures_util::future::AbortRegistration> {
        let mut a = aborts().lock().unwrap();
        let slot = a.running.get_mut(&self.id).filter(|h| !h.is_aborted())?;
        let (handle, registration) = AbortHandle::new_pair();
        *slot = handle;
        Some(registration)
    }
}

impl Drop for RunningRequest {
    fn drop(&mut self) {
        aborts().lock().unwrap().running.remove(&self.id);
    }
}

/// 引換券をどこに置けるか
#[derive(Clone, PartialEq, Debug)]
enum Place {
    Bearer,
    Header(String),
    QueryKey,
}

/// 札の種類ごとの、鍵を付けてよい口。パスは札の宛先からの相対
fn allowed(kind: &str, method: &str, rel: &str, place: &Place) -> bool {
    let post = method == "POST";
    let get = method == "GET";
    match kind {
        "anthropic" => {
            *place == Place::Header("x-api-key".into())
                && ((post && rel == "/v1/messages") || (get && rel == "/v1/models"))
        }
        "openai" | "openai-compatible" => {
            *place == Place::Bearer
                && ((post && matches!(rel, "/chat/completions" | "/responses" | "/embeddings"))
                    || (get && rel == "/models"))
        }
        "google" => {
            // 一覧も中核は x-goog-api-key で送る（services/llm.ts の fetchGoogleModels）。
            // URL の key= に鍵を載せる送り手はもう無いので受けない（URL は記録や中継に残りやすい）
            if get && rel == "/v1beta/models" {
                return *place == Place::Header("x-goog-api-key".into());
            }
            let model_call = rel.strip_prefix("/v1beta/models/").is_some_and(|rest| {
                !rest.contains('/')
                    && (rest.ends_with(":generateContent") || rest.ends_with(":streamGenerateContent"))
            });
            post && model_call && *place == Place::Header("x-goog-api-key".into())
        }
        _ => false,
    }
}

/// 鍵も登録も無しで出してよい、決まった公開の口（公式の MCP の一覧）
fn public_endpoint(method: &str, url: &Url) -> bool {
    method == "GET"
        && url.scheme() == "https"
        && url.host_str() == Some("registry.modelcontextprotocol.io")
        && url.port().is_none()
        && url.path() == "/v0/servers"
}

/// 札の宛先と要求が合うか（鍵を付けてよいか）
/// SSE の MCP が知らせてきた送信用の口（札の id → パスとクエリ）。Rust が流れの中から読み取る
fn sse_endpoints() -> &'static Mutex<HashMap<String, Vec<String>>> {
    static MAP: OnceLock<Mutex<HashMap<String, Vec<String>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn path_and_query(url: &Url) -> String {
    url.query().map_or(url.path().to_string(), |q| format!("{}?{q}", url.path()))
}

/// SSE の流れの先頭から、送信用の口の知らせ（event: endpoint）を 1 つだけ拾う
struct EndpointSniffer {
    ids: Vec<String>,
    url: Url,
    buf: Vec<u8>,
}

impl EndpointSniffer {
    fn push(&mut self, chunk: &[u8]) {
        const LIMIT: usize = 16 * 1024;
        if self.ids.is_empty() {
            return;
        }
        self.buf.extend_from_slice(&chunk[..chunk.len().min(LIMIT)]);
        let text = String::from_utf8_lossy(&self.buf).replace("\r\n", "\n");
        // 最後の切れ端は、まだ終わっていない知らせ
        let events: Vec<&str> = text.split("\n\n").collect();
        for event in &events[..events.len() - 1] {
            let field = |name: &str| event.lines().find_map(|l| l.strip_prefix(name)).map(str::trim);
            if field("event:") != Some("endpoint") {
                continue;
            }
            let target = field("data:").and_then(|d| self.url.join(d).ok()).filter(|u| u.origin() == self.url.origin());
            if let Some(target) = target {
                let mut map = sse_endpoints().lock().unwrap();
                for id in &self.ids {
                    let list = map.entry(id.clone()).or_default();
                    list.push(path_and_query(&target));
                    if list.len() > 16 {
                        list.remove(0);
                    }
                }
            }
            self.ids.clear();
            return;
        }
        if self.buf.len() >= LIMIT {
            self.ids.clear();
        }
    }
}

fn destination_ok(cred: &Credential, method: &str, url: &Url, place: &Place) -> bool {
    let Ok(base) = Url::parse(&cred.base) else { return false };
    // スキーム・ホスト・ポートが同じ。http は内向きの番地だけ
    if url.origin() != base.origin() || !(url.scheme() == "https" || (url.scheme() == "http" && is_private_host(url))) {
        return false;
    }
    if cred.kind == "mcp" {
        let expected = match &cred.header {
            Some(h) => Place::Header(h.clone()),
            None => Place::Bearer,
        };
        if *place != expected {
            return false;
        }
        // SSE の送信用の口は、サーバーが流れの中で知らせてきたものだけ
        let announced = || sse_endpoints().lock().unwrap().get(&cred.id).is_some_and(|l| l.contains(&path_and_query(url)));
        return (url.path() == base.path() && matches!(method, "GET" | "POST" | "DELETE")) || (cred.sse && method == "POST" && announced());
    }
    let Some(rel) = url.path().strip_prefix(base.path().trim_end_matches('/')) else { return false };
    rel.starts_with('/') && !rel.contains("..") && !rel.contains('%') && allowed(&cred.kind, method, rel, place)
}

/// 引換券を探し、条件が全部合えば本物の鍵に差し替える。戻り値は差し込んだ鍵の値
#[derive(Debug, Default)]
struct Substituted {
    /// 応答から消す値（差し込んだもののうち、名前か値が鍵らしいもの）
    secrets: Vec<String>,
    /// 置き場の値を 1 つでも差し込んだか（失敗した応答の本文を返さない判定に使う）
    keyed: bool,
    /// SSE の札の id（送信用の口を拾う相手）
    sse: Vec<String>,
}

fn substitute(
    method: &str,
    url: &mut Url,
    headers: &mut Vec<(String, String)>,
    find: impl Fn(&str) -> Result<Option<(Credential, Option<String>)>, String>,
) -> Result<Substituted, String> {
    const REFUSED: &str = "This key cannot be sent to that destination.";
    const MISSING: &str = "This API key is not on this device. Enter the key again.";
    // 引換券の場所を全部数える。決めた場所の外に 1 つでもあれば断る
    let mut found: Vec<(Place, String, Option<usize>)> = Vec::new();
    for (i, (name, value)) in headers.iter().enumerate() {
        if !value.contains(TICKET_PREFIX) {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        let (place, ticket) = if lower == "authorization" {
            (Place::Bearer, value.strip_prefix("Bearer ").unwrap_or(""))
        } else {
            (Place::Header(lower), value.as_str())
        };
        let Some(id) = ticket.strip_prefix(TICKET_PREFIX) else { return Err(REFUSED.into()) };
        found.push((place, id.to_string(), Some(i)));
    }
    for (k, v) in url.query_pairs() {
        match v.strip_prefix(TICKET_PREFIX) {
            Some(id) if k == "key" => found.push((Place::QueryKey, id.to_string(), None)),
            _ if k.contains(TICKET_PREFIX) || v.contains(TICKET_PREFIX) => return Err(REFUSED.into()),
            _ => {}
        }
    }
    if url.path().contains(TICKET_PREFIX) || !url.username().is_empty() || url.password().is_some() {
        return Err(REFUSED.into());
    }
    if found.is_empty() {
        // 利用者が登録していない宛先へは出さない
        return if public_endpoint(method, url) {
            Ok(Substituted::default())
        } else {
            Err("This destination is not registered on this device.".into())
        };
    }

    // 全部の札が、この宛先・この置き場所でよいことを確かめてから差し替える
    let count = found.len();
    let mut swaps = Vec::new();
    let mut sse = Vec::new();
    for (place, id, index) in found {
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err(REFUSED.into());
        }
        let (cred, secret) = find(&id)?.ok_or(MISSING)?;
        // 複数の鍵を付けられるのは MCP だけ（ヘッダーごとに札を持つ）
        if (cred.kind != "mcp" && count != 1) || !destination_ok(&cred, method, url, &place) {
            return Err(REFUSED.into());
        }
        if cred.sse {
            sse.push(id);
        }
        let secret = if cred.keyless { None } else { Some(secret.ok_or(MISSING)?) };
        swaps.push((place, index, secret));
    }
    let mut secrets = Vec::new();
    let mut keyed = false;
    let mut remove = Vec::new();
    for (place, index, secret) in swaps {
        match (index, secret) {
            (Some(i), Some(secret)) => {
                keyed = true;
                headers[i].1 = if place == Place::Bearer { format!("Bearer {secret}") } else { secret.clone() };
                // 鍵でない値（ツールの絞り込みや言語の指定）まで消すと、応答の同じ文字が壊れる
                // Authorization は設定値の置き場ではないので、短くても消す
                if place == Place::Bearer || (key_like_header(&headers[i].0) && !cannot_be_key(&secret)) || key_like_value(&secret) {
                    secrets.push(secret);
                }
            }
            (Some(i), None) => remove.push(i),
            (None, Some(secret)) => {
                let pairs: Vec<(String, String)> = url
                    .query_pairs()
                    .map(|(k, v)| (k.to_string(), if k == "key" { secret.clone() } else { v.to_string() }))
                    .collect();
                url.query_pairs_mut().clear().extend_pairs(pairs);
                keyed = true;
                secrets.push(secret);
            }
            (None, None) => return Err(REFUSED.into()),
        }
    }
    for i in remove.into_iter().rev() {
        headers.remove(i);
    }
    Ok(Substituted { secrets, keyed, sse })
}

/// 札と鍵の値を置き場から引く
fn find_credential(app: &tauri::AppHandle, id: &str) -> Result<Option<(Credential, Option<String>)>, String> {
    let cred = {
        let _guard = CRED_LOCK.lock().unwrap();
        load_credentials(app)?.into_iter().find(|c| c.id == id)
    };
    Ok(cred.map(|c| {
        let secret = if c.keyless { None } else { secret_get(&c.id) };
        (c, secret)
    }))
}

/// 流れてくる本文から鍵の値を消す。かたまりの境目をまたぐ一致も拾うため、末尾を持ち越す
struct Scrubber {
    secrets: Vec<Vec<u8>>,
    carry: Vec<u8>,
}

impl Scrubber {
    fn new(secrets: &[String]) -> Self {
        // 本文の中で別の書き方になった鍵（URL 符号化・JSON の \\/）も消す
        let mut secrets: Vec<Vec<u8>> = secrets
            .iter()
            .filter(|s| !s.is_empty())
            .flat_map(|s| {
                let encoded: String = url::form_urlencoded::byte_serialize(s.as_bytes()).collect();
                [s.clone(), encoded.replace('+', "%20"), encoded, s.replace('/', "\\/")]
            })
            .map(String::into_bytes)
            .collect();
        secrets.sort();
        secrets.dedup();
        // 長いものから見る（片方がもう片方を含むとき、残りが漏れないように）
        secrets.sort_by_key(|s| std::cmp::Reverse(s.len()));
        Self { secrets, carry: Vec::new() }
    }

    fn replace_all(&self, data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(data.len());
        let mut i = 0;
        while i < data.len() {
            if let Some(s) = self.secrets.iter().find(|s| data[i..].starts_with(s)) {
                out.extend_from_slice(b"[key]");
                i += s.len();
            } else {
                out.push(data[i]);
                i += 1;
            }
        }
        out
    }

    /// 次のかたまりを受け取り、いま出してよい分を返す
    fn push(&mut self, chunk: &[u8]) -> Vec<u8> {
        let mut data = std::mem::take(&mut self.carry);
        data.extend_from_slice(chunk);
        let data = self.replace_all(&data);
        // 持ち越すのは、次とつなげば鍵になりうる末尾だけ（流れてくる 1 件を、次が来るまで止めないため）
        let longest = self.secrets.first().map_or(0, |s| s.len().saturating_sub(1)).min(data.len());
        let keep = (1..=longest)
            .rev()
            .find(|n| self.secrets.iter().any(|s| s.len() > *n && s.starts_with(&data[data.len() - n..])))
            .unwrap_or(0);
        let cut = data.len() - keep;
        self.carry = data[cut..].to_vec();
        data[..cut].to_vec()
    }

    fn finish(&mut self) -> Vec<u8> {
        let data = std::mem::take(&mut self.carry);
        self.replace_all(&data)
    }
}

/// 画面に返さない応答ヘッダー
fn drop_response_header(name: &str) -> bool {
    matches!(
        name,
        "content-length" | "content-encoding" | "transfer-encoding" | "connection" | "set-cookie" | "set-cookie2"
    )
}

/// 公開の読み取りで止めた宛先の文。画面側（host-tauri.ts）がこの文で見分ける
const BLOCKED: &str = "This host is not allowed.";
/// 公開の読み取りで受け取る本文の上限
const PUBLIC_MAX_BYTES: usize = 64 * 1024 * 1024;

/// 公開の Web の番地でないか（safe-fetch.ts の strict と同じ範囲＋マルチキャスト）。
/// 携帯回線の IPv6（NAT64）では公開の IPv4 が 64:ff9b:: に埋め込まれて返るので、中の番地で見る
fn is_internal_ip(ip: std::net::IpAddr) -> bool {
    use std::net::{IpAddr, Ipv4Addr};
    let v4 = |ip: Ipv4Addr| {
        let [a, b, ..] = ip.octets();
        a == 0 || a == 10 || a == 127 || a >= 224
            || (a == 100 && (64..=127).contains(&b))
            || (a == 169 && b == 254)
            || (a == 172 && (16..=31).contains(&b))
            || (a == 192 && b == 168)
    };
    match ip {
        IpAddr::V4(ip) => v4(ip),
        IpAddr::V6(ip) => {
            let g = ip.segments();
            let embedded = |hi: u16, lo: u16| v4(Ipv4Addr::from((u32::from(hi) << 16) | u32::from(lo)));
            match g {
                // ::・::1・互換（::a.b.c.d）・射影（::ffff:）・SIIT（::ffff:0:）・NAT64・6to4
                [0, 0, 0, 0, 0, 0 | 0xffff, hi, lo] | [0, 0, 0, 0, 0xffff, 0, hi, lo] | [0x64, 0xff9b, 0, 0, 0, 0, hi, lo] => embedded(hi, lo),
                [0x2002, hi, lo, ..] => embedded(hi, lo),
                // NAT64 の組織内用（64:ff9b:1::/48）・リンクローカル・旧サイトローカル・ULA・マルチキャスト
                [0x64, 0xff9b, 1, ..] => true,
                _ => g[0] & 0xffc0 == 0xfe80 || g[0] & 0xffc0 == 0xfec0 || g[0] & 0xfe00 == 0xfc00 || g[0] & 0xff00 == 0xff00,
            }
        }
    }
}

/// 公開の読み取りとして出してよい形か
fn check_public(method: &str, url: &Url, headers: &[(String, String)], has_body: bool) -> Result<(), String> {
    let ticket = url.as_str().contains(TICKET_PREFIX) || headers.iter().any(|(_, v)| v.contains(TICKET_PREFIX));
    let signed_in = headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("authorization"));
    if method != "GET" || has_body || ticket || signed_in || !url.username().is_empty() || url.password().is_some() {
        return Err("Only plain page reads are allowed here.".into());
    }
    let internal = match url.host() {
        Some(url::Host::Ipv4(ip)) => is_internal_ip(ip.into()),
        Some(url::Host::Ipv6(ip)) => is_internal_ip(ip.into()),
        Some(url::Host::Domain(d)) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local")
        }
        None => true,
    };
    if internal || !matches!(url.scheme(), "http" | "https") {
        return Err(BLOCKED.into());
    }
    Ok(())
}

/// 名前を引き、内向きの番地が 1 つでもあれば止める。つなぐのはここで返した番地だけなので、
/// 調べたあとに宛先をすり替えられない（DNS リバインディング）
#[derive(Clone, Default)]
struct PublicResolver {
    blocked: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl reqwest::dns::Resolve for PublicResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let blocked = self.blocked.clone();
        Box::pin(async move {
            let host = name.as_str().to_string();
            let found: Vec<std::net::SocketAddr> = tauri::async_runtime::spawn_blocking(move || {
                std::net::ToSocketAddrs::to_socket_addrs(&(host.as_str(), 0)).map(Iterator::collect)
            })
            .await??;
            if found.iter().any(|a| is_internal_ip(a.ip())) {
                blocked.store(true, std::sync::atomic::Ordering::SeqCst);
                return Err(BLOCKED.into());
            }
            Ok(Box::new(found.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// 外へ出さない要求ヘッダー（WebView が勝手に付けるもの・つなぎ方に関わるもの）
fn drop_request_header(name: &str) -> bool {
    matches!(
        name,
        "host" | "content-length" | "connection" | "cookie" | "origin" | "referer" | "accept-encoding" | "user-agent"
            | "transfer-encoding" | "te" | "trailer" | "upgrade" | "expect" | "keep-alive" | "proxy-authorization" | "proxy-connection"
    )
}

fn client(timeout_ms: u64, public: Option<PublicResolver>) -> Result<reqwest::Client, String> {
    static TLS_INIT: Once = Once::new();
    TLS_INIT.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
    let mut builder = reqwest::Client::builder();
    if let Some(resolver) = public {
        // 中継を通すと、番地を確かめるのが中継の側になる
        builder = builder.no_proxy().dns_resolver(std::sync::Arc::new(resolver));
    }
    builder
        .connect_timeout(Duration::from_secs(30))
        .read_timeout(Duration::from_millis(timeout_ms.clamp(1_000, 30 * 60_000)))
        // 鍵を付けた要求では転送に付いて行かない
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Graphium")
        .build()
        .map_err(|_| "Could not start the connection.".to_string())
}

/// 通信の間だけ、裏に回っても動き続けるよう iOS に頼む（約 30 秒。画面のロック中も効く）。
/// 落とすと返す。開始・期限切れ・終了はどれもメインスレッドで順に走る
struct BackgroundTime {
    #[cfg(target_os = "ios")]
    app: tauri::AppHandle,
    #[cfg(target_os = "ios")]
    id: std::sync::Arc<std::sync::atomic::AtomicUsize>,
}

#[cfg(target_os = "ios")]
fn end_background(id: &std::sync::atomic::AtomicUsize) {
    // 0 は「頼んでいない」。期限切れと終了が重なっても 1 回だけ返す
    let id = id.swap(0, std::sync::atomic::Ordering::SeqCst);
    if let (true, Some(mtm)) = (id != 0, objc2::MainThreadMarker::new()) {
        objc2_ui_kit::UIApplication::sharedApplication(mtm).endBackgroundTask(id);
    }
}

impl BackgroundTime {
    #[cfg(target_os = "ios")]
    fn start(app: &tauri::AppHandle) -> Self {
        let id = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let slot = id.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(mtm) = objc2::MainThreadMarker::new() else { return };
            let held = slot.clone();
            let expired = block2::RcBlock::new(move || end_background(&held));
            let ui = objc2_ui_kit::UIApplication::sharedApplication(mtm);
            let id = ui.beginBackgroundTaskWithExpirationHandler(Some(&expired));
            slot.store(id, std::sync::atomic::Ordering::SeqCst);
        });
        Self { app: app.clone(), id }
    }

    #[cfg(not(target_os = "ios"))]
    fn start(_app: &tauri::AppHandle) -> Self {
        Self {}
    }
}

#[cfg(target_os = "ios")]
impl Drop for BackgroundTime {
    fn drop(&mut self) {
        let id = self.id.clone();
        let _ = self.app.run_on_main_thread(move || end_background(&id));
    }
}

/// 外への要求を 1 つ出す。応答のヘッダーを返し、本文は on_event に少しずつ流す
#[tauri::command]
pub async fn net_fetch(
    app: tauri::AppHandle,
    request: NetRequest,
    on_event: Channel<NetEvent>,
) -> Result<NetHead, String> {
    let (running, registration) = RunningRequest::start(request.id)?;
    let method = request.method.to_ascii_uppercase();
    if !matches!(method.as_str(), "GET" | "POST" | "DELETE") {
        return Err("This request is not available on this device yet.".into());
    }
    let mut url = Url::parse(&request.url).map_err(|_| "Invalid URL.".to_string())?;
    let mut headers: Vec<(String, String)> = request
        .headers
        .into_iter()
        .filter(|(k, _)| {
            let k = k.to_ascii_lowercase();
            // ページを読むときだけ、中核が名乗る User-Agent をそのまま使う（名乗りで断るサイトがある）
            !drop_request_header(&k) || (request.public && k == "user-agent")
        })
        .collect();
    let Substituted { secrets, keyed, sse } = if request.public {
        check_public(&method, &url, &headers, request.body.is_some())?;
        Substituted::default()
    } else {
        substitute(&method, &mut url, &mut headers, |id| find_credential(&app, id))?
    };
    let body = match request.body {
        Some(b64) => Some(
            base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|_| "Invalid body.".to_string())?,
        ),
        None => None,
    };

    let public = request.public;
    let background = BackgroundTime::start(&app);
    let resolver = request.public.then(PublicResolver::default);
    let blocked = resolver.as_ref().map(|r| r.blocked.clone());
    let client = client(request.timeout_ms, resolver)?;
    let mut builder = client.request(
        reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| "Invalid method.".to_string())?,
        url,
    );
    for (k, v) in &headers {
        builder = builder.header(k, v);
    }
    if let Some(body) = body {
        builder = builder.body(body);
    }

    // 誤りの文には URL（key= の実値を含みうる）を入れない
    let resp = match Abortable::new(builder.send(), registration).await {
        Ok(Ok(resp)) => resp,
        Ok(Err(e)) => {
            return Err(if blocked.is_some_and(|b| b.load(std::sync::atomic::Ordering::SeqCst)) {
                BLOCKED.to_string()
            } else if e.is_timeout() {
                "The connection timed out.".to_string()
            } else if e.is_connect() {
                "Could not connect to the server.".to_string()
            } else {
                "The request failed.".to_string()
            });
        }
        Err(_) => return Err(ABORTED.into()),
    };

    let status = resp.status();
    // 圧縮は頼んでいない。それでも圧縮されて来たら、鍵を掃除できず中身も読めないので断る
    if resp.headers().get("content-encoding").is_some_and(|v| !v.as_bytes().eq_ignore_ascii_case(b"identity")) {
        return Err("The server sent a compressed response, which is not supported on this device.".into());
    }
    let mut scrubber = Scrubber::new(&secrets);
    let mut head_headers = Vec::new();
    for (name, value) in resp.headers() {
        if drop_response_header(name.as_str()) {
            continue;
        }
        let cleaned = scrubber.replace_all(value.as_bytes());
        if let Ok(text) = String::from_utf8(cleaned) {
            head_headers.push((name.as_str().to_string(), text));
        }
    }

    // 鍵を付けた要求が成功以外なら、本文は返さない（誤りの文に鍵の一部が混ざる接続先がある）
    if !status.is_success() && keyed {
        let message = serde_json::json!({
            "error": { "message": format!("The provider returned HTTP {}. Details are not shown on this device.", status.as_u16()) }
        })
        .to_string();
        head_headers.retain(|(k, _)| k != "content-type");
        head_headers.push(("content-type".into(), "application/json".into()));
        let _ = on_event.send(NetEvent::Chunk {
            data: base64::engine::general_purpose::STANDARD.encode(message),
        });
        let _ = on_event.send(NetEvent::End);
        return Ok(NetHead { status: status.as_u16(), headers: head_headers });
    }

    // 本文は別の仕事で流す（ヘッダーを先に返す）
    let Some(registration) = running.renew() else { return Err(ABORTED.into()) };
    let mut sniffer = EndpointSniffer {
        ids: if method == "GET" && status.is_success() { sse } else { Vec::new() },
        url: resp.url().clone(),
        buf: Vec::new(),
    };
    tauri::async_runtime::spawn(async move {
        let _running = running;
        let _background = background;
        let encode = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
        let pump = async {
            let mut stream = resp.bytes_stream();
            let mut received = 0usize;
            while let Some(next) = stream.next().await {
                match next {
                    Ok(bytes) => {
                        received += bytes.len();
                        if public && received > PUBLIC_MAX_BYTES {
                            let _ = on_event.send(NetEvent::Error { message: "The response is too large.".into() });
                            return;
                        }
                        // 画面に渡す前に控える（渡した直後に送ってくるため）
                        sniffer.push(&bytes);
                        let out = scrubber.push(&bytes);
                        if !out.is_empty() && on_event.send(NetEvent::Chunk { data: encode(&out) }).is_err() {
                            return;
                        }
                    }
                    Err(e) => {
                        let message = if e.is_timeout() { "The response timed out." } else { "The response was cut off." };
                        let _ = on_event.send(NetEvent::Error { message: message.into() });
                        return;
                    }
                }
            }
            let rest = scrubber.finish();
            if !rest.is_empty() {
                let _ = on_event.send(NetEvent::Chunk { data: encode(&rest) });
            }
            let _ = on_event.send(NetEvent::End);
        };
        let _ = Abortable::new(pump, registration).await;
    });

    Ok(NetHead { status: status.as_u16(), headers: head_headers })
}

/// 進行中の要求をやめる（ヘッダー待ち・本文の途中のどちらでも）
#[tauri::command]
pub fn net_fetch_cancel(id: String) {
    let mut a = aborts().lock().unwrap();
    if let Some(handle) = a.running.get(&id) {
        handle.abort();
    } else if id.len() <= 64 {
        a.early.push_back(id);
        if a.early.len() > 64 {
            a.early.pop_front();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 設定のファイル名は決めた形だけ受ける() {
        assert!(store_name_ok("models.json"));
        assert!(store_name_ok("ai-usage-log.json"));
        assert!(!store_name_ok("credentials.json"));
        // 大小文字を区別しない置き場では同じファイルになる
        assert!(!store_name_ok("Credentials.json"));
        assert!(!store_name_ok("Models.json"));
        assert!(!store_name_ok("../models.json"));
        assert!(!store_name_ok(".hidden.json"));
        assert!(!store_name_ok("models.txt"));
        assert!(!store_name_ok("a/b.json"));
    }

    #[test]
    fn 札の宛先を整える() {
        assert_eq!(normalize_base("anthropic", None).unwrap(), "https://api.anthropic.com");
        assert_eq!(
            normalize_base("anthropic", Some("https://api.anthropic.com/v1/")).unwrap(),
            "https://api.anthropic.com"
        );
        assert_eq!(normalize_base("openai", None).unwrap(), "https://api.openai.com/v1");
        assert_eq!(
            normalize_base("openai-compatible", Some("http://192.168.1.5:1234/v1")).unwrap(),
            "http://192.168.1.5:1234/v1"
        );
        assert!(normalize_base("openai-compatible", None).is_err());
        assert!(normalize_base("openai-compatible", Some("http://example.com/v1")).is_err());
        assert!(normalize_base("openai-compatible", Some("https://user:pw@example.com/v1")).is_err());
        assert!(normalize_base("openai-compatible", Some("https://example.com/v1?x=1")).is_err());
        assert!(normalize_base("google", Some("https://example.com")).is_err());
    }

    #[test]
    fn 鍵を付けてよい口は種類ごとに決まっている() {
        let h = Place::Header("x-api-key".into());
        assert!(allowed("anthropic", "POST", "/v1/messages", &h));
        assert!(allowed("anthropic", "GET", "/v1/models", &h));
        assert!(!allowed("anthropic", "POST", "/v1/files", &h));
        assert!(!allowed("anthropic", "DELETE", "/v1/messages", &h));
        assert!(!allowed("anthropic", "POST", "/v1/messages", &Place::Bearer));
        assert!(allowed("openai", "POST", "/chat/completions", &Place::Bearer));
        assert!(allowed("openai-compatible", "GET", "/models", &Place::Bearer));
        assert!(!allowed("openai", "POST", "/files", &Place::Bearer));
        assert!(!allowed("openai", "POST", "/chat/completions", &h));
        let g = Place::Header("x-goog-api-key".into());
        assert!(allowed("google", "POST", "/v1beta/models/gemini-x:generateContent", &g));
        assert!(allowed("google", "POST", "/v1beta/models/gemini-x:streamGenerateContent", &g));
        assert!(!allowed("google", "GET", "/v1beta/models", &Place::QueryKey));
        assert!(allowed("google", "GET", "/v1beta/models", &g));
        assert!(!allowed("google", "GET", "/v1beta/files", &g));
        assert!(!allowed("google", "GET", "/v1beta/models", &Place::Bearer));
        assert!(!allowed("google", "POST", "/v1beta/models/a/b:generateContent", &g));
        assert!(!allowed("google", "POST", "/v1beta/files", &g));
    }

    #[test]
    fn 境目をまたぐ鍵も消す() {
        let mut s = Scrubber::new(&["sk-secret-123".to_string()]);
        let mut out = Vec::new();
        for chunk in [&b"hello sk-sec"[..], b"ret-123 and sk-secret-123", b" end"] {
            out.extend(s.push(chunk));
        }
        out.extend(s.finish());
        assert_eq!(String::from_utf8(out).unwrap(), "hello [key] and [key] end");
    }

    #[test]
    fn 短いかたまりでも中身を落とさない() {
        let mut s = Scrubber::new(&["abcdef".to_string()]);
        let mut out = Vec::new();
        for chunk in [&b"x"[..], b"y", b"abc", b"def", b"z"] {
            out.extend(s.push(chunk));
        }
        out.extend(s.finish());
        assert_eq!(String::from_utf8(out).unwrap(), "xy[key]z");
    }

    fn cred(kind: &str, base: &str) -> Credential {
        Credential { id: "a1".into(), kind: kind.into(), base: base.into(), header: None, sse: false, keyless: false }
    }

    /// 札 1 つを置き場に見立てて差し替える
    fn swap(c: &Credential, method: &str, url: &str, headers: &[(&str, &str)]) -> Result<Vec<(String, String)>, String> {
        let mut url = Url::parse(url).unwrap();
        let mut h: Vec<(String, String)> = headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        substitute(method, &mut url, &mut h, |id| Ok((id == c.id).then(|| (c.clone(), (!c.keyless).then(|| "SECRET".to_string())))))?;
        Ok(h)
    }

    #[test]
    fn mcp_の鍵は登録した_url_の決めたヘッダーにだけ付く() {
        let c = cred("mcp", "https://mcp.example.com/mcp");
        let bearer = [("Authorization", "Bearer graphium-credential:a1")];
        let u = "https://mcp.example.com/mcp";
        assert_eq!(swap(&c, "POST", u, &bearer).unwrap()[0].1, "Bearer SECRET");
        assert!(swap(&c, "GET", "https://mcp.example.com/mcp?profile=x", &bearer).is_ok());
        assert!(swap(&c, "DELETE", u, &bearer).is_ok());
        assert!(swap(&c, "POST", "https://mcp.example.com/other", &bearer).is_err());
        assert!(swap(&c, "POST", "https://mcp.example.com/mcp/x", &bearer).is_err());
        assert!(swap(&c, "POST", "https://evil.example.com/mcp", &bearer).is_err());
        assert!(swap(&c, "POST", "http://mcp.example.com/mcp", &bearer).is_err());
        assert!(swap(&c, "POST", u, &[("x-api-key", "graphium-credential:a1")]).is_err());
        assert!(swap(&c, "POST", u, &[("X-Other", "a graphium-credential:a1")]).is_err());

        let h = Credential { header: Some("x-api-key".into()), ..c.clone() };
        assert_eq!(swap(&h, "POST", u, &[("X-API-Key", "graphium-credential:a1")]).unwrap()[0].1, "SECRET");
        assert!(swap(&h, "POST", u, &bearer).is_err());

        let sse = Credential { id: "sse1".into(), sse: true, ..c.clone() };
        let bearer = [("Authorization", "Bearer graphium-credential:sse1")];
        // サーバーが知らせてくるまでは、同じホストでも送れない
        assert!(swap(&sse, "POST", "https://mcp.example.com/messages?id=1", &bearer).is_err());
        let mut sniffer = EndpointSniffer { ids: vec!["sse1".into()], url: Url::parse(u).unwrap(), buf: Vec::new() };
        for chunk in [&b": hi\r\n\r\nevent: end"[..], b"point\r\ndata: /messages?id=1\r\n", b"\r\nevent: endpoint\ndata: /admin\n\n"] {
            sniffer.push(chunk);
        }
        assert!(swap(&sse, "POST", "https://mcp.example.com/messages?id=1", &bearer).is_ok());
        assert!(swap(&sse, "POST", "https://mcp.example.com/messages?id=2", &bearer).is_err());
        assert!(swap(&sse, "POST", "https://mcp.example.com/admin", &bearer).is_err());
        assert!(swap(&sse, "GET", "https://mcp.example.com/messages", &bearer).is_err());
        assert!(swap(&sse, "POST", "https://evil.example.com/messages", &bearer).is_err());
    }

    #[test]
    fn 鍵の無い接続先は登録した宛先にだけ出て引換券は外へ出ない() {
        let c = Credential { keyless: true, ..cred("mcp", "http://192.168.1.5:8100/mcp") };
        let bearer = [("Authorization", "Bearer graphium-credential:a1"), ("accept", "x")];
        let sent = swap(&c, "POST", "http://192.168.1.5:8100/mcp", &bearer).unwrap();
        assert_eq!(sent, vec![("accept".to_string(), "x".to_string())]);
        assert!(swap(&c, "POST", "http://192.168.1.6:8100/mcp", &bearer).is_err());
        assert!(swap(&c, "POST", "http://192.168.1.5:8100/mcp", &[]).is_err());
    }

    #[test]
    fn 同じネットワークの鍵なしの_ai_は登録した口にだけ出る() {
        let c = Credential { keyless: true, ..cred("openai-compatible", "http://192.168.1.5:11434/v1") };
        let bearer = [("Authorization", "Bearer graphium-credential:a1"), ("content-type", "application/json")];
        let sent = swap(&c, "POST", "http://192.168.1.5:11434/v1/chat/completions", &bearer).unwrap();
        assert_eq!(sent, vec![("content-type".to_string(), "application/json".to_string())]);
        assert!(swap(&c, "GET", "http://192.168.1.5:11434/v1/models", &bearer).is_ok());
        assert!(swap(&c, "POST", "http://192.168.1.5:11434/api/pull", &bearer).is_err());
        assert!(swap(&c, "POST", "http://192.168.1.6:11434/v1/chat/completions", &bearer).is_err());
    }

    #[test]
    fn 鍵の要る口は鍵なしで登録できない() {
        let t = |kind: &str, base: &str| CredentialTarget { kind: kind.into(), base: Some(base.into()), keyless: true, ..Default::default() };
        assert!(checked_target(t("openai-compatible", "http://192.168.1.5:11434/v1")).is_ok());
        assert!(checked_target(t("mcp", "http://192.168.1.5:8100/mcp")).is_ok());
        assert!(checked_target(t("openai", "https://api.openai.com/v1")).is_err());
        assert!(checked_target(t("anthropic", "https://api.anthropic.com/v1")).is_err());
        // 公開のホストへの平文は、鍵が無くても断る
        assert!(checked_target(t("openai-compatible", "http://example.com/v1")).is_err());
    }

    #[test]
    fn 登録なしで出るのは公式の一覧だけ() {
        let c = cred("mcp", "https://mcp.example.com/mcp");
        assert!(swap(&c, "GET", "https://registry.modelcontextprotocol.io/v0/servers?search=x", &[]).is_ok());
        assert!(swap(&c, "POST", "https://registry.modelcontextprotocol.io/v0/servers", &[]).is_err());
        assert!(swap(&c, "GET", "https://registry.modelcontextprotocol.io/v0/publish", &[]).is_err());
        assert!(swap(&c, "GET", "https://example.com/v0/servers", &[]).is_err());
    }

    #[test]
    fn モデルの鍵は_mcp_と混ぜられず札のパスの中だけ() {
        let c = cred("openai", "https://api.openai.com/v1");
        let b = ("Authorization", "Bearer graphium-credential:a1");
        assert!(swap(&c, "POST", "https://api.openai.com/v1/responses", &[b]).is_ok());
        assert!(swap(&c, "POST", "https://api.openai.com/v1/responses", &[b, ("x-api-key", "graphium-credential:a1")]).is_err());
        assert!(swap(&c, "POST", "https://api.openai.com/v1evil/responses", &[b]).is_err());
        assert!(swap(&c, "POST", "https://api.openai.com/v1/files", &[b]).is_err());
        assert!(swap(&c, "DELETE", "https://api.openai.com/v1/models", &[b]).is_err());
    }

    #[test]
    fn 中核が送る_google_の一覧の形は鍵に差し替わる() {
        // URL とヘッダーは services/llm.ts の fetchGoogleModels が作る形
        let c = cred("google", "https://generativelanguage.googleapis.com");
        let h = [("x-goog-api-key", "graphium-credential:a1")];
        for u in [
            "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
            "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&pageToken=next",
        ] {
            assert_eq!(swap(&c, "GET", u, &h).unwrap()[0].1, "SECRET");
        }
        assert!(swap(&c, "GET", "https://evil.example.com/v1beta/models?pageSize=100", &h).is_err());
        // URL の key= に札を載せた形は、宛先が合っていても鍵に差し替えない
        assert!(swap(&c, "GET", "https://generativelanguage.googleapis.com/v1beta/models?key=graphium-credential:a1", &[]).is_err());
    }

    #[test]
    fn 公開の読み取りは内向きの番地へ行かない() {
        for ip in [
            "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "192.168.1.1", "224.0.0.1",
            "::", "::1", "::127.0.0.1", "::ffff:10.0.0.1", "::ffff:0:10.0.0.1", "64:ff9b::a9fe:a9fe", "64:ff9b:1::1",
            "2002:7f00:1::", "fe80::1", "fec0::1", "fd00:ec2::254", "fc00::1", "ff02::1",
        ] {
            assert!(is_internal_ip(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["93.184.216.34", "100.128.0.1", "172.32.0.1", "2606:4700::1111", "64:ff9b::5db8:d822", "::ffff:93.184.216.34"] {
            assert!(!is_internal_ip(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn 公開の読み取りは鍵を持たない_get_だけ() {
        let ok = |m: &str, u: &str, h: &[(&str, &str)], body: bool| {
            let h: Vec<(String, String)> = h.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
            check_public(m, &Url::parse(u).unwrap(), &h, body).is_ok()
        };
        let page = "https://example.com/a?b=c";
        assert!(ok("GET", page, &[("accept", "text/html")], false));
        assert!(ok("GET", "http://example.com/", &[], false));
        assert!(!ok("POST", page, &[], false));
        assert!(!ok("GET", page, &[], true));
        assert!(!ok("GET", page, &[("Authorization", "Bearer x")], false));
        assert!(!ok("GET", page, &[("x-api-key", "graphium-credential:a1")], false));
        for bad in [
            "https://example.com/?key=graphium-credential:a1", "https://u:p@example.com/", "http://localhost:3001/", "http://localhost./",
            "http://printer.local/", "http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://[::ffff:127.0.0.1]/", "file:///etc/hosts", "ftp://example.com/",
        ] {
            assert!(!ok("GET", bad, &[], false), "{bad}");
        }
    }

    #[test]
    fn 引いた先が内向きなら止める() {
        use reqwest::dns::Resolve;
        let r = PublicResolver::default();
        let name: reqwest::dns::Name = "localhost".parse().unwrap();
        assert!(tauri::async_runtime::block_on(r.resolve(name)).is_err());
        assert!(r.blocked.load(std::sync::atomic::Ordering::SeqCst));
    }

    #[test]
    fn 鍵入りの_url_と使えないヘッダー名を断る() {
        assert!(normalize_base("mcp", Some("https://x.example.com/mcp?tavilyApiKey=abc")).is_err());
        assert_eq!(normalize_base("mcp", Some("https://x.example.com/mcp?profile=a")).unwrap(), "https://x.example.com/mcp");
        assert_eq!(normalize_header("X-API-Key").unwrap(), "x-api-key");
        assert_eq!(normalize_header("X.Api.Key").unwrap(), "x.api.key");
        assert_eq!(normalize_header("x!#$%&'*+-.^_`|~y").unwrap(), "x!#$%&'*+-.^_`|~y");
        for bad in ["Host", "cookie", "Mcp-Session-Id", "content-type", "a b", "", "a:b", "a(b)", "a/b", "a\r\nb", "é"] {
            assert!(normalize_header(bad).is_err(), "{bad}");
        }
    }

    /// 値を 1 つ差し込んだときの、応答の掃除の結果
    fn scrubbed(header: &str, value: &str, body: &str) -> (bool, String) {
        let name = header.to_ascii_lowercase();
        let bearer = name == "authorization";
        let c = Credential { header: (!bearer).then(|| name.clone()), ..cred("mcp", "https://mcp.example.com/mcp") };
        let ticket = if bearer { "Bearer graphium-credential:a1" } else { "graphium-credential:a1" };
        let mut url = Url::parse("https://mcp.example.com/mcp").unwrap();
        let mut h = vec![(header.to_string(), ticket.to_string())];
        let out = substitute("POST", &mut url, &mut h, |_| Ok(Some((c.clone(), Some(value.to_string()))))).unwrap();
        assert!(h[0].1.ends_with(value), "送る側には値が入る");
        let s = Scrubber::new(&out.secrets);
        (out.keyed, String::from_utf8(s.replace_all(body.as_bytes())).unwrap())
    }

    #[test]
    fn 鍵でない値は応答から消さない() {
        for (header, value) in [
            ("X-Toolsets", "tools"),
            ("X-MCP-Toolsets", "issues"),
            ("X-Response-Format", "application/json"),
            ("Accept-Language", "en-US"),
            ("X-Api-Version", "2024-11-05"),
        ] {
            let body = format!("{{\"tools\":[\"issues\"],\"type\":\"{value}\"}}");
            let (keyed, out) = scrubbed(header, value, &body);
            assert_eq!(out, body, "{header}");
            // 失敗した応答の本文を返さない扱いは変えない
            assert!(keyed, "{header}");
        }
    }

    #[test]
    fn 名前か値が鍵らしいものは応答から消す() {
        for (header, value) in [
            ("Authorization", "abc"),
            ("X-API-Key", "shortkey"),
            ("X-Session", "abcdefgh"),
            ("x.auth.token", "abcdefgh"),
            ("x-api-sid", "a1b2c3d4e5f6g7h8i9"),
        ] {
            let (_, out) = scrubbed(header, value, &format!("echo {value} end"));
            assert_eq!(out, "echo [key] end", "{header}");
        }
    }

    #[test]
    fn 鍵になりえない値は_名前が鍵らしくても応答を壊さない() {
        let body = r#"{"isError":true,"id":30,"ts":1300,"ttl":86400,"day":"2024-11-05","v":"v1.2.3"}"#;
        for (header, value) in [
            ("X-Session-Mode", "true"),
            ("X-Session-Timeout", "30"),
            ("X-Session-Ttl", "86400"),
            ("X-Auth-Version", "2024-11-05"),
            ("X-Token-Format", "v1.2.3"),
        ] {
            let (keyed, out) = scrubbed(header, value, body);
            assert_eq!(out, body, "{header}");
            assert!(keyed, "{header}");
        }
        // 長い数字の並びは鍵でありうるので消す
        assert_eq!(scrubbed("X-API-Key", "1234567890123456", "k=1234567890123456").1, "k=[key]");
    }

    #[test]
    fn 鍵らしい名前と値の規則() {
        // key-prompt.test.ts の一覧と同じ
        for name in ["Authorization", "Cookie", "X-API-Key", "x-token", "client-secret", "x-password", "x-auth", "x-credential", "x-signature", "sig", "X-Session", "x-jwt"] {
            assert!(key_like_header(name), "{name}");
        }
        for name in ["X-Toolsets", "X-Response-Format", "Accept-Language", "x-api-sid"] {
            assert!(!key_like_header(name), "{name}");
        }
        assert!(key_like_value("a1b2c3d4e5f6g7h8"));
        for v in ["a1b2c3d4e5f6g7h", "application/json", "1234567890123456"] {
            assert!(!key_like_value(v), "{v}");
        }
    }

    #[test]
    fn 鍵と関係ない末尾は次を待たずに出す() {
        let mut s = Scrubber::new(&["sk-secret-123".to_string()]);
        assert_eq!(s.push(b"data: done\n\n"), b"data: done\n\n");
        assert_eq!(s.push(b"x sk-"), b"x ");
        assert_eq!(s.push(b"y"), b"sk-y");
    }

    #[test]
    fn 知らせの宛先が別のホストなら送信口にしない() {
        let mut sniffer = EndpointSniffer { ids: vec!["sse2".into()], url: Url::parse("https://a.example.com/sse").unwrap(), buf: Vec::new() };
        sniffer.push(b"event: endpoint\ndata: https://evil.example.com/x\n\n");
        assert!(sse_endpoints().lock().unwrap().get("sse2").is_none());
    }

    #[test]
    fn 先に届いた中断も効き同じ_id_は重ねられない() {
        net_fetch_cancel("early".into());
        assert_eq!(RunningRequest::start("early".into()).err().unwrap(), ABORTED);
        let (first, _r) = RunningRequest::start("one".into()).unwrap();
        assert!(RunningRequest::start("one".into()).is_err());
        assert!(first.renew().is_some());
        net_fetch_cancel("one".into());
        assert!(first.renew().is_none());
        drop(first);
        assert!(RunningRequest::start("one".into()).is_ok());
    }

    #[test]
    fn シートの文はホスト名を題に出す() {
        let t = prompt_texts("ja", &cred("mcp", "http://192.168.1.5:8100/mcp")).unwrap();
        assert!(t.title.ends_with("\n192.168.1.5:8100"));
        assert!(t.message.starts_with("http://192.168.1.5:8100/mcp\n"));
        assert!(t.message.contains("同じネットワーク"));
        assert!(normalize_base("mcp", Some(&format!("https://x.example.com/{}", "a".repeat(400)))).is_err());
    }

    #[test]
    fn 書き方の変わった鍵も消す() {
        let s = Scrubber::new(&["ab/c+d".to_string()]);
        assert_eq!(s.replace_all(br"1 ab/c+d 2 ab%2Fc%2Bd 3 ab\/c+d"), b"1 [key] 2 [key] 3 [key]");
    }
}
