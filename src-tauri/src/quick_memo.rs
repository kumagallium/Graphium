// どのアプリからでもメモ（OS 全体のショートカットで開く、小さなメモの窓）
//
// - ショートカットは利用者が設定でオンにするまで登録しない（既定はオフ）。OS 全体で登録すると、
//   同じキーを使うほかのアプリから奪うため。登録は Rust だけが行い、プラグインのコマンドは
//   どの窓の capabilities にも足さない（画面側のスクリプトからキーを登録できない）
// - OS へ登録するのは 1 つの組み合わせだけで、入力全般は監視しない（macOS は RegisterEventHotKey、
//   Windows は RegisterHotKey）。メディアキーは macOS で入力イベントの監視（CGEventTap）になるため、
//   使えるキーを許可リストで絞って断る
// - 窓（quick-memo）は入力欄だけを出す。ノートの題も過去のメモも出さない。capabilities を持たず、
//   自前のコマンドも送信と片付けの 2 つしか通さない（is_command_allowed。lib.rs の invoke_handler）
// - 保存はメインの窓が行う（メモの索引はメインだけが書く）。窓 → submit → main へイベント →
//   main が保存して result を返す。保存できたと返るまで、窓は書きかけを消さない

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{Emitter, Manager};

/// メモの窓のラベル。1 枚だけ持ち、閉じずに隠す
pub const QUICK_MEMO_LABEL: &str = "quick-memo";

const PAGE: &str = "app/quick-memo.html";
const SETTINGS_FILE_NAME: &str = "quick-memo.json";
/// メインへ渡すイベント（src/features/quick-memo-window/main-bridge.ts と揃える）
const SUBMIT_EVENT: &str = "quick-memo-submit";
/// メインの窓を使っている最中に押されたとき、メインへ送るアクション（src/lib/menu-events.ts）。
/// メニューの new-memo と分けるのは、設定でキーを決めている間に見分けるため
const HOTKEY_ACTION: &str = "new-memo-hotkey";
/// メインが保存の成否を返すまで待つ上限
const RESULT_TIMEOUT: Duration = Duration::from_secs(20);
/// 1 件の長さの上限（バイト）
const MAX_TEXT_BYTES: usize = 1_000_000;
const MAX_ID_LEN: usize = 64;

const WIDTH: f64 = 460.0;
const HEIGHT: f64 = 230.0;

/// この窓から呼んでよいコマンドだけを通す。ほかの窓は従来どおり（各コマンドの判定に任せる）
pub fn is_command_allowed(label: &str, command: &str) -> bool {
    label != QUICK_MEMO_LABEL || matches!(command, "quick_memo_submit" | "quick_memo_hide")
}

// --- ショートカットの検査 ---

/// 断る理由。フロントはこの文字列で文言を選ぶ（src/features/quick-memo-window/settings-api.ts）
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Rejected {
    /// 形が壊れている・使えないキー
    Invalid,
    /// 修飾キーが 2 つ未満
    TooFewModifiers,
    /// ほかの大事な操作に使われている組み合わせ
    Reserved,
}

impl Rejected {
    pub fn code(self) -> &'static str {
        match self {
            Rejected::Invalid => "invalid",
            Rejected::TooFewModifiers => "too-few-modifiers",
            Rejected::Reserved => "reserved",
        }
    }
}

fn is_allowed_key(code: &str) -> bool {
    if let Some(c) = code.strip_prefix("Key") {
        return c.len() == 1 && c.bytes().all(|b| b.is_ascii_uppercase());
    }
    if let Some(c) = code.strip_prefix("Digit") {
        return c.len() == 1 && c.bytes().all(|b| b.is_ascii_digit());
    }
    if let Some(n) = code.strip_prefix('F') {
        return n.parse::<u8>().is_ok_and(|v| (1..=12).contains(&v)) && !n.starts_with(['0', '+']);
    }
    code == "Space"
}

/// `Control+Shift+KeyM` の形を検査し、修飾キーの並びを揃えて返す。
/// 修飾キーは Control / Alt / Shift / Super、キーは物理キーの名前（KeyboardEvent.code）。
pub fn normalize_accelerator(raw: &str, mac: bool) -> Result<String, Rejected> {
    if raw.len() > 64 {
        return Err(Rejected::Invalid);
    }
    let mut parts: Vec<&str> = raw.split('+').collect();
    let key = parts.pop().ok_or(Rejected::Invalid)?;
    let mut mods = HashSet::new();
    for m in parts {
        if !matches!(m, "Control" | "Alt" | "Shift" | "Super") || !mods.insert(m) {
            return Err(Rejected::Invalid);
        }
    }
    if !is_allowed_key(key) {
        return Err(Rejected::Invalid);
    }
    if mods.len() < 2 {
        return Err(Rejected::TooFewModifiers);
    }
    let is = |set: &[&str]| mods.len() == set.len() && set.iter().all(|m| mods.contains(m));
    let reserved =
        // macOS は VoiceOver の操作キー、Windows は AltGr（文字入力）
        is(&["Control", "Alt"])
        // macOS はこの 2 つだけの組み合わせを文字入力に使い、登録も断られる
        || (mac && is(&["Alt", "Shift"]));
    if reserved {
        return Err(Rejected::Reserved);
    }
    let ordered: Vec<&str> = ["Control", "Alt", "Shift", "Super"]
        .into_iter()
        .filter(|m| mods.contains(m))
        .collect();
    Ok(format!("{}+{key}", ordered.join("+")))
}

// --- 設定の記憶 ---

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct QuickMemoSettings {
    #[serde(default)]
    pub enabled: bool,
    /// 例: `Control+Shift+KeyM`。まだ決めていなければ None
    #[serde(default)]
    pub accelerator: Option<String>,
}

/// 壊れている・使えない組み合わせはオフに倒す
fn parse_settings(content: &str, mac: bool) -> QuickMemoSettings {
    let mut s: QuickMemoSettings = serde_json::from_str(content).unwrap_or_default();
    s.accelerator = s
        .accelerator
        .and_then(|a| normalize_accelerator(&a, mac).ok());
    s.enabled = s.enabled && s.accelerator.is_some();
    s
}

fn settings_path() -> Result<PathBuf, String> {
    Ok(super::app_config_dir()?.join(SETTINGS_FILE_NAME))
}

fn load_settings() -> QuickMemoSettings {
    settings_path()
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .map(|c| parse_settings(&c, cfg!(target_os = "macos")))
        .unwrap_or_default()
}

fn save_settings(settings: &QuickMemoSettings) -> Result<(), String> {
    let path = settings_path()?;
    let tmp = path.with_extension("json.tmp");
    let content = serde_json::to_string(settings).map_err(|e| e.to_string())?;
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

// --- 状態 ---

#[derive(Default)]
pub struct QuickMemoState {
    settings: Mutex<QuickMemoSettings>,
    /// 起動時の登録に失敗したときの内容（設定画面に出す）
    error: Mutex<Option<String>>,
    /// 設定の変更を 1 件ずつにする
    change: Mutex<()>,
    /// 保存の返事を待っているメモ
    pending: Mutex<HashMap<String, Sender<bool>>>,
    /// 窓を出す前に前面にいた、ほかのアプリ（macOS は pid、Windows は HWND）
    previous: Mutex<Option<isize>>,
    /// 窓を作っている最中（連打で 2 枚作らない）
    creating: std::sync::atomic::AtomicBool,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Serialize)]
pub struct QuickMemoInfo {
    supported: bool,
    enabled: bool,
    accelerator: Option<String>,
    error: Option<String>,
}

fn info(app: &tauri::AppHandle) -> QuickMemoInfo {
    let state = app.state::<QuickMemoState>();
    let settings = lock(&state.settings).clone();
    let error = lock(&state.error).clone();
    QuickMemoInfo {
        supported: cfg!(any(target_os = "macos", target_os = "windows")),
        enabled: settings.enabled,
        accelerator: settings.accelerator,
        error,
    }
}

// --- OS への登録 ---

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod os_hotkey {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    pub fn init(app: &tauri::AppHandle) -> Result<(), String> {
        app.plugin(tauri_plugin_global_shortcut::Builder::new().build())
            .map_err(|e| e.to_string())
    }

    pub fn register(app: &tauri::AppHandle, accelerator: &str) -> Result<(), String> {
        app.global_shortcut()
            .on_shortcut(accelerator, |app, _, event| {
                if event.state() == ShortcutState::Pressed {
                    super::open(app);
                }
            })
            .map_err(|e| e.to_string())
    }

    pub fn unregister(app: &tauri::AppHandle, accelerator: &str) -> Result<(), String> {
        app.global_shortcut()
            .unregister(accelerator)
            .map_err(|e| e.to_string())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod os_hotkey {
    pub fn init(_: &tauri::AppHandle) -> Result<(), String> {
        Ok(())
    }
    pub fn register(_: &tauri::AppHandle, _: &str) -> Result<(), String> {
        Err("unsupported".into())
    }
    pub fn unregister(_: &tauri::AppHandle, _: &str) -> Result<(), String> {
        Ok(())
    }
}

/// setup から呼ぶ。失敗してもアプリの起動は止めない（理由は設定画面に出す）
pub fn restore_at_startup(app: &tauri::AppHandle) {
    let settings = load_settings();
    let result = os_hotkey::init(app).and_then(|()| match (&settings.accelerator, settings.enabled) {
        (Some(a), true) => os_hotkey::register(app, a),
        _ => Ok(()),
    });
    let state = app.state::<QuickMemoState>();
    if let Err(e) = result {
        eprintln!("[quick-memo] shortcut registration failed: {e}");
        *lock(&state.error) = Some(e);
    }
    *lock(&state.settings) = settings;
}

fn apply(app: &tauri::AppHandle, next: QuickMemoSettings) -> Result<(), String> {
    let state = app.state::<QuickMemoState>();
    let _guard = lock(&state.change);
    let prev = lock(&state.settings).clone();
    let was_registered = prev.enabled && lock(&state.error).is_none();

    if was_registered {
        if let Some(a) = &prev.accelerator {
            os_hotkey::unregister(app, a)?;
        }
    }
    let applied = match (&next.accelerator, next.enabled) {
        (Some(a), true) => os_hotkey::register(app, a),
        _ => Ok(()),
    };
    let saved = applied.and_then(|()| {
        save_settings(&next).inspect_err(|_| {
            if let (Some(a), true) = (&next.accelerator, next.enabled) {
                let _ = os_hotkey::unregister(app, a);
            }
        })
    });
    if let Err(e) = saved {
        // 変える前の状態に戻す
        if was_registered {
            if let Some(a) = &prev.accelerator {
                if let Err(back) = os_hotkey::register(app, a) {
                    *lock(&state.error) = Some(back);
                }
            }
        }
        return Err(e);
    }
    *lock(&state.error) = None;
    *lock(&state.settings) = next;
    Ok(())
}

// --- 窓 ---

/// いまカーソルのある画面の、上寄りの中央
fn place(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(m) = monitor else { return };
    let scale = m.scale_factor();
    let x = m.position().x as f64 + (m.size().width as f64 - WIDTH * scale) / 2.0;
    let y = m.position().y as f64 + m.size().height as f64 * 0.18;
    let _ = window.set_size(tauri::LogicalSize::new(WIDTH, HEIGHT));
    let _ = window.set_position(tauri::PhysicalPosition::new(x as i32, y as i32));
}

fn present(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    if !window.is_visible().unwrap_or(false) {
        place(app, window);
    }
    // unminimize はデスクトップ専用
    #[cfg(desktop)]
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// ショートカットが押された。メモの窓を出す（出ているならフォーカスだけ移す）。
/// Graphium のメインの窓を使っている最中なら、アプリの中のクイックメモ（見ているものに付く）を開く
fn open(app: &tauri::AppHandle) {
    if let Some(main) = app.get_webview_window(super::MAIN_LABEL) {
        if main.is_focused().unwrap_or(false) {
            let _ = main.emit("menu-action", HOTKEY_ACTION);
            return;
        }
    }
    let state = app.state::<QuickMemoState>();
    if let Some(prev) = previous_app::current() {
        *lock(&state.previous) = Some(prev);
    } else if !app
        .get_webview_window(QUICK_MEMO_LABEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false))
    {
        // Graphium 自身が前面にいる。片付けたあとは Graphium に残る
        *lock(&state.previous) = None;
    }
    if let Some(window) = app.get_webview_window(QUICK_MEMO_LABEL) {
        present(app, &window);
        return;
    }
    use std::sync::atomic::Ordering;
    if state.creating.swap(true, Ordering::SeqCst) {
        return;
    }
    // イベントの処理の中で窓を作ると Windows で固まるので、別スレッドで作る
    let app = app.clone();
    std::thread::spawn(move || {
        let built = tauri::WebviewWindowBuilder::new(
            &app,
            QUICK_MEMO_LABEL,
            tauri::WebviewUrl::App(PAGE.into()),
        )
        .title("Graphium")
        .inner_size(WIDTH, HEIGHT)
        .min_inner_size(320.0, 180.0);
        // 常に手前・全ワークスペース表示などはデスクトップ専用
        #[cfg(desktop)]
        let built = built
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .skip_taskbar(true)
            .maximizable(false)
            .minimizable(false);
        let built = built.visible(false).build();
        match built {
            Ok(window) => {
                let handle = window.clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        // 書きかけを残すため、閉じずに隠す
                        api.prevent_close();
                        hide(handle.app_handle());
                    }
                });
                present(&app, &window);
            }
            Err(e) => eprintln!("[quick-memo] window creation failed: {e}"),
        }
        app.state::<QuickMemoState>()
            .creating
            .store(false, Ordering::SeqCst);
    });
}

/// 窓を隠し、出す前に使っていたアプリへ戻す
fn hide(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window(QUICK_MEMO_LABEL) else {
        return;
    };
    let previous = lock(&app.state::<QuickMemoState>().previous).take();
    // 先に戻してから隠す。隠すのが先だと、次の窓としてノートの画面が前に出てしまう。
    // 途中でほかの窓へ移っていたら、そこから動かさない
    if let Some(prev) = previous {
        if window.is_focused().unwrap_or(false) {
            previous_app::activate(app, prev);
        }
    }
    let _ = window.hide();
}

/// 窓を出す前に前面にいたアプリを覚えて、片付けたあとに戻す
#[cfg(target_os = "macos")]
mod previous_app {
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication, NSWorkspace};

    /// 前面にいる、ほかのアプリ（自分が前面なら None）
    pub fn current() -> Option<isize> {
        let pid = NSWorkspace::sharedWorkspace()
            .frontmostApplication()?
            .processIdentifier();
        (pid > 0 && pid as u32 != std::process::id()).then_some(pid as isize)
    }

    pub fn activate(app: &tauri::AppHandle, pid: isize) {
        let _ = app.run_on_main_thread(move || {
            if let Some(target) =
                NSRunningApplication::runningApplicationWithProcessIdentifier(pid as i32)
            {
                target.activateWithOptions(NSApplicationActivationOptions::empty());
            }
        });
    }
}

#[cfg(target_os = "windows")]
mod previous_app {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId, IsWindow, SetForegroundWindow,
    };

    pub fn current() -> Option<isize> {
        // SAFETY: 引数の無い問い合わせと、有効な変数への書き込みだけ
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, &mut pid);
            (pid != std::process::id()).then_some(hwnd as isize)
        }
    }

    pub fn activate(_: &tauri::AppHandle, hwnd: isize) {
        // SAFETY: 窓が残っているかを確かめてから渡す。失敗しても戻り値で返るだけ
        unsafe {
            let hwnd = hwnd as *mut core::ffi::c_void;
            if IsWindow(hwnd) != 0 {
                SetForegroundWindow(hwnd);
            }
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod previous_app {
    pub fn current() -> Option<isize> {
        None
    }
    pub fn activate(_: &tauri::AppHandle, _: isize) {}
}

// --- コマンド ---

fn require_quick_memo(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == QUICK_MEMO_LABEL {
        Ok(())
    } else {
        Err("このウィンドウからは実行できません".into())
    }
}

/// 設定画面用。登録は OS のメインスレッドへ問い合わせるので async（同期だとメインスレッドで待ってしまう）
#[tauri::command]
pub async fn quick_memo_get_settings(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<QuickMemoInfo, String> {
    super::require_main_window(&window)?;
    Ok(info(&app))
}

#[tauri::command]
pub async fn quick_memo_set_settings(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    enabled: bool,
    accelerator: Option<String>,
) -> Result<QuickMemoInfo, String> {
    super::require_main_window(&window)?;
    let accelerator = match accelerator {
        Some(a) => Some(
            normalize_accelerator(&a, cfg!(target_os = "macos")).map_err(|r| r.code().to_string())?,
        ),
        None => None,
    };
    if enabled && accelerator.is_none() {
        return Err(Rejected::Invalid.code().into());
    }
    apply(
        &app,
        QuickMemoSettings {
            enabled,
            accelerator,
        },
    )?;
    Ok(info(&app))
}

fn is_valid_submit(id: &str, text: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && !text.trim().is_empty()
        && text.len() <= MAX_TEXT_BYTES
}

/// メモの窓から。メインに保存を頼み、成否が返るまで待つ（true = 保存できた）
#[tauri::command]
pub async fn quick_memo_submit(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    text: String,
) -> Result<bool, String> {
    require_quick_memo(&window)?;
    if !is_valid_submit(&id, &text) {
        return Err("invalid memo".into());
    }
    let (tx, rx) = channel();
    {
        let state = app.state::<QuickMemoState>();
        let mut pending = lock(&state.pending);
        // 同じメモの返事を待っている最中。待ち手を取り違えないよう、後から来た方を断る
        if pending.contains_key(&id) {
            return Ok(false);
        }
        pending.insert(id.clone(), tx);
    }
    let sent = app.emit_to(
        super::MAIN_LABEL,
        SUBMIT_EVENT,
        serde_json::json!({ "id": id, "text": text }),
    );
    let ok = match sent {
        Ok(()) => tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(RESULT_TIMEOUT).unwrap_or(false)
        })
        .await
        .unwrap_or(false),
        Err(_) => false,
    };
    lock(&app.state::<QuickMemoState>().pending).remove(&id);
    Ok(ok)
}

/// メインから。保存の成否
#[tauri::command]
pub fn quick_memo_result(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    ok: bool,
) -> Result<(), String> {
    super::require_main_window(&window)?;
    if let Some(tx) = lock(&app.state::<QuickMemoState>().pending).remove(&id) {
        let _ = tx.send(ok);
    }
    Ok(())
}

/// メモの窓から。窓を隠す
#[tauri::command]
pub fn quick_memo_hide(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    require_quick_memo(&window)?;
    hide(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quick_memo_window_may_only_submit_and_hide() {
        assert!(is_command_allowed(QUICK_MEMO_LABEL, "quick_memo_submit"));
        assert!(is_command_allowed(QUICK_MEMO_LABEL, "quick_memo_hide"));
        for c in [
            "get_api_token",
            "quick_memo_set_settings",
            "quick_memo_result",
            "open_viewer_window",
            "",
        ] {
            assert!(!is_command_allowed(QUICK_MEMO_LABEL, c), "{c}");
        }
        assert!(is_command_allowed("main", "get_api_token"));
        assert!(is_command_allowed("viewer", "get_api_token"));
    }

    #[test]
    fn accelerator_is_normalized() {
        assert_eq!(
            normalize_accelerator("Shift+Control+KeyJ", true).unwrap(),
            "Control+Shift+KeyJ"
        );
        assert!(normalize_accelerator("Control+Shift+Space", false).is_ok());
        assert!(normalize_accelerator("Super+Alt+F12", true).is_ok());
        assert!(normalize_accelerator("Control+Alt+Shift+KeyM", true).is_ok());
        // オンにしたときに入るキー（accelerator.ts の suggestedAccelerator）
        assert!(normalize_accelerator("Control+Shift+KeyM", true).is_ok());
        assert!(normalize_accelerator("Alt+Shift+KeyM", false).is_ok());
    }

    #[test]
    fn media_keys_and_broken_accelerators_are_refused() {
        for a in [
            "",
            "+",
            "KeyM+Control",
            "Control+Shift",
            "Control+Control+KeyM",
            "Control+Shift+MediaPlayPause",
            "Control+Shift+AudioVolumeUp",
            "Control+Shift+Enter",
            "Control+Shift+F13",
            "Control+Shift+F01",
            "Control+Shift+Keym",
            "Control+Shift+KeyMM",
            "Hyper+Shift+KeyM",
        ] {
            assert_eq!(normalize_accelerator(a, true), Err(Rejected::Invalid), "{a}");
        }
    }

    #[test]
    fn needs_two_modifiers() {
        assert_eq!(
            normalize_accelerator("Super+KeyC", true),
            Err(Rejected::TooFewModifiers)
        );
        assert_eq!(
            normalize_accelerator("KeyC", true),
            Err(Rejected::TooFewModifiers)
        );
    }

    #[test]
    fn reserved_combinations_are_refused() {
        let reserved = |a, mac| assert_eq!(normalize_accelerator(a, mac), Err(Rejected::Reserved));
        reserved("Control+Alt+KeyM", true);
        reserved("Control+Alt+KeyM", false);
        reserved("Alt+Shift+KeyM", true);
        // アプリの中のクイックメモと同じキーは選べる（画面でほかのアプリへの影響を知らせる）
        assert!(normalize_accelerator("Super+Shift+KeyM", true).is_ok());
        assert!(normalize_accelerator("Control+Shift+KeyM", false).is_ok());
    }

    #[test]
    fn broken_settings_fall_back_to_off() {
        assert_eq!(parse_settings("", true), QuickMemoSettings::default());
        assert_eq!(parse_settings("{}", true), QuickMemoSettings::default());
        let s = parse_settings(r#"{"enabled":true,"accelerator":"Control+Alt+KeyM"}"#, true);
        assert_eq!(s, QuickMemoSettings::default());
        assert!(!parse_settings(r#"{"enabled":true}"#, true).enabled);
        let ok = parse_settings(r#"{"enabled":true,"accelerator":"Control+Shift+KeyJ"}"#, true);
        assert!(ok.enabled);
    }

    /// 検査を通った組み合わせは、必ずプラグインが読める
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    #[test]
    fn allowed_accelerators_parse_in_the_plugin() {
        use tauri_plugin_global_shortcut::Shortcut;
        let mut keys: Vec<String> = ('A'..='Z').map(|c| format!("Key{c}")).collect();
        keys.extend((0..=9).map(|n| format!("Digit{n}")));
        keys.extend((1..=12).map(|n| format!("F{n}")));
        keys.push("Space".into());
        for k in keys {
            let a = normalize_accelerator(&format!("Control+Alt+Shift+Super+{k}"), true).unwrap();
            assert!(a.parse::<Shortcut>().is_ok(), "{a}");
        }
    }

    #[test]
    fn submit_is_validated() {
        assert!(is_valid_submit("0b3c-1", "メモ"));
        assert!(!is_valid_submit("", "x"));
        assert!(!is_valid_submit("../x", "x"));
        assert!(!is_valid_submit(&"a".repeat(MAX_ID_LEN + 1), "x"));
        assert!(!is_valid_submit("a", "  \n"));
        assert!(!is_valid_submit("a", &"x".repeat(MAX_TEXT_BYTES + 1)));
    }
}
