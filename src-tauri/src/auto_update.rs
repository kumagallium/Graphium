// 自動更新: 新しい版を裏で取得しておき、次の起動のはじめに入れ替える（デスクトップ専用）。
//
// - 終了時ではなく起動時に入れ替える。終了時だと PC のシャットダウンと重なり、途中で切られる
// - 保存した更新情報（latest.json の中身）もファイルも信用しない。入れ替えの直前に
//   プラグインが署名と版の結び付きを検証する（restore_update / install）
// - 同じ版の入れ替えは 1 回だけ試す。失敗したら今の版のまま起動し、画面の知らせに任せる
// - ほかに起動中の Graphium があるときは入れ替えない。Windows のインストーラは
//   Graphium.exe を強制終了するので、書きかけのノートを失わせてしまう

use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;

const PENDING_FILE: &str = "pending.json";
const PACKAGE_FILE: &str = "package.bin";
const STATE_FILE: &str = "state.json";
const LOCK_FILE: &str = "instance.lock";

/// 自動の入れ替えの間隔。リリースが 1 日に何度も出るので、起動のたびに待たせない。
/// セキュリティの修正を含む更新には効かせない
const MIN_INTERVAL_SECS: u64 = 24 * 60 * 60;
/// ダウンロード全体の上限（src/lib/updater.ts の DOWNLOAD_TIMEOUT_MS と同じ）
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// 取得する大きさの上限。latest.json は署名されていないので、書き換えられた配布先が
/// 終わらないデータを返しても、メモリを使い切らないようにする（実物は約 130 MB）
const MAX_PACKAGE_BYTES: usize = 500 * 1024 * 1024;
/// 「今すぐ再起動」で前のプロセスが消えるのを待つ上限
const OTHER_INSTANCE_WAIT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Pending {
    version: String,
    /// latest.json の中身。restore_update に渡す
    raw: serde_json::Value,
    /// 入れ替えを試した回数。試す前に増やす（途中で落ちても繰り返さない）
    #[serde(default)]
    attempts: u32,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct State {
    /// 最後に自動で入れ替えた時刻（UNIX 秒）
    #[serde(default)]
    last_applied_at: u64,
}

/// 画面へ返す準備の結果
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum PrepareResult {
    /// 取得済み。次の起動で入れ替わる
    Ready { version: String },
    /// 新しい版は無い
    None,
    /// 前回の入れ替えから間が無いので見送る
    Later { version: String },
    /// この版の入れ替えは一度失敗している
    Failed { version: String },
    /// 管理者の許可が要る場所にあるなど、自動では入れ替えられない
    Unsupported,
}

/// 保存場所。ファイルの読み書きだけを持ち、Tauri に依存しない
struct Store {
    dir: PathBuf,
}

impl Store {
    fn path(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    fn read<T: for<'de> Deserialize<'de>>(&self, name: &str) -> Option<T> {
        serde_json::from_slice(&fs::read(self.path(name)).ok()?).ok()
    }

    /// 一時ファイルに書いてから名前を変える（途中で落ちても半端なファイルを残さない）
    fn write(&self, name: &str, bytes: &[u8]) -> std::io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let tmp = self.path(&format!("{name}.tmp"));
        let result = File::create(&tmp)
            .and_then(|mut file| {
                file.write_all(bytes)?;
                file.sync_all()
            })
            .and_then(|()| fs::rename(&tmp, self.path(name)));
        if result.is_err() {
            // ディスクが満杯のときに書きかけを残すと、ノートの保存まで失敗させてしまう
            let _ = fs::remove_file(&tmp);
        }
        result
    }

    fn write_json<T: Serialize>(&self, name: &str, value: &T) -> std::io::Result<()> {
        self.write(name, &serde_json::to_vec(value)?)
    }

    fn pending(&self) -> Option<Pending> {
        self.read(PENDING_FILE)
    }

    /// 新しい更新を置く。先に古い pending を消し、本体が揃ってから pending を書く
    fn save(&self, pending: &Pending, package: &[u8]) -> std::io::Result<()> {
        self.clear();
        self.write(PACKAGE_FILE, package)?;
        self.write_json(PENDING_FILE, pending)
    }

    fn clear(&self) {
        for name in [PENDING_FILE, PACKAGE_FILE] {
            let _ = fs::remove_file(self.path(name));
            let _ = fs::remove_file(self.path(&format!("{name}.tmp")));
        }
    }

    fn has_package(&self) -> bool {
        self.path(PACKAGE_FILE).is_file()
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 前回の入れ替えから間が無いか。時計が戻っていたら（未来の記録なら）気にしない
fn applied_recently(last: u64, now: u64) -> bool {
    last <= now && now - last < MIN_INTERVAL_SECS
}

/// 取得の前に、手元の状態だけで決まる結果
fn decide(
    pending: Option<&Pending>,
    has_package: bool,
    version: &str,
    recently: bool,
    security: bool,
) -> Option<PrepareResult> {
    let version = version.to_string();
    if let Some(p) = pending.filter(|p| p.version == version) {
        if p.attempts > 0 {
            return Some(PrepareResult::Failed { version });
        }
        if has_package {
            return Some(PrepareResult::Ready { version });
        }
    }
    if recently && !security {
        return Some(PrepareResult::Later { version });
    }
    None
}

fn store(app: &AppHandle) -> Result<Store, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Ok(Store { dir: dir.join("updates") })
}

/// 管理者の許可なしで入れ替えられる場所にあるか。
/// 許可が要ると、起動のたびにパスワードを求めることになるので自動では触らない
fn can_replace_without_admin() -> bool {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::ffi::OsStrExt;
        let Ok(bundle) = crate::current_bundle_path() else {
            return false;
        };
        let writable = |p: &Path| {
            std::ffi::CString::new(p.as_os_str().as_bytes())
                // SAFETY: NUL 終端の文字列を渡して読むだけ
                .is_ok_and(|c| unsafe { libc::access(c.as_ptr(), libc::W_OK) } == 0)
        };
        writable(&bundle) && bundle.parent().is_some_and(writable)
    }
    #[cfg(windows)]
    {
        // Program Files（MSI で入れた場合など）は書けないので、ここで外れる
        let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf))
        else {
            return false;
        };
        let probe = dir.join(format!(".graphium-write-test-{}", std::process::id()));
        let ok = File::create(&probe).is_ok();
        let _ = fs::remove_file(&probe);
        ok
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        false
    }
}

/// 起動中の印。プロセスが終わるまで共有ロックを持ち続ける
static INSTANCE_LOCK: OnceLock<File> = OnceLock::new();

fn open_lock(store: &Store) -> std::io::Result<File> {
    fs::create_dir_all(&store.dir)?;
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(store.path(LOCK_FILE))
}

/// ほかに起動中の Graphium が無いことを確かめる。待っても残っていれば false
fn is_only_instance(lock: &File, wait: Duration) -> bool {
    let until = Instant::now() + wait;
    loop {
        match lock.try_lock() {
            Ok(()) => return true,
            Err(TryLockError::WouldBlock) if Instant::now() < until => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(_) => return false,
        }
    }
}

/// Info.plist の中身から版を取り出す
#[cfg(target_os = "macos")]
fn version_in_plist(plist: &str) -> Option<&str> {
    let rest = plist.split("<key>CFBundleShortVersionString</key>").nth(1)?;
    let value = rest.trim_start().strip_prefix("<string>")?;
    Some(value.split("</string>").next()?.trim())
}

/// 動いている自分と、いまディスクにある `.app` の版が違うか。
/// 続けて 2 回起動されると、2 つ目は待っている間に入れ替えられ、古い版のまま動き出す
#[cfg(target_os = "macos")]
fn bundle_was_replaced(app: &AppHandle) -> bool {
    crate::current_bundle_path()
        .ok()
        .and_then(|bundle| fs::read_to_string(bundle.join("Contents/Info.plist")).ok())
        .and_then(|plist| version_in_plist(&plist).map(|v| v != app.package_info().version.to_string()))
        .unwrap_or(false)
}

/// ロックを待っている間に、もう一方の起動が入れ替えを試したか（済んで消えた場合も含む）
fn swapped_while_waiting(seen: &Pending, current: Option<&Pending>) -> bool {
    seen.attempts == 0 && current.is_none_or(|p| p.version == seen.version && p.attempts > 0)
}

/// 起動のはじめに呼ぶ。入れ替えたときは戻らずに終了する（新しい版が開き直される）。
/// 何が起きても、入れ替えられなければ今の版で起動を続ける
pub fn apply_on_startup(app: &AppHandle) {
    if tauri::is_dev() {
        return;
    }
    let Ok(store) = store(app) else { return };
    let lock = match open_lock(&store) {
        Ok(lock) => lock,
        Err(e) => {
            eprintln!("[auto-update] ロックを開けません: {e}");
            return;
        }
    };
    if let Some(seen) = store.pending() {
        if is_only_instance(&lock, OTHER_INSTANCE_WAIT) {
            #[cfg(target_os = "macos")]
            if bundle_was_replaced(app) {
                // もう一方の起動が入れ替えた。自分は古い版のまま動いているので、開き直す。
                // 先に片付けるのは、開き直しを繰り返さないため
                let _ = store.write_json(STATE_FILE, &State { last_applied_at: now_secs() });
                store.clear();
                if crate::open_bundle_after_exit().is_ok() {
                    std::process::exit(0);
                }
            }
            // ロックを取ってから読み直す。続けて 2 回起動されたとき、待っている間に
            // もう一方が入れ替えを始めていれば、試した回数が増えている
            let current = store.pending();
            if swapped_while_waiting(&seen, current.as_ref()) {
                // 新しい版はもう一方が開き直す。古い自分が残ると、それを妨げてしまう
                std::process::exit(0);
            }
            if let Some(pending) = current {
                if let Err(e) = apply(app, &store, pending) {
                    eprintln!("[auto-update] 入れ替えられませんでした: {e}");
                }
            }
            let _ = lock.unlock();
        } else {
            eprintln!("[auto-update] ほかに起動中の Graphium があるので見送ります");
        }
    }
    if lock.try_lock_shared().is_ok() {
        let _ = INSTANCE_LOCK.set(lock);
    }
}

fn apply(app: &AppHandle, store: &Store, mut pending: Pending) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = match updater.restore_update(pending.raw.clone()) {
        Ok(Some(update)) => update,
        Ok(None) => {
            // もう今の版以下。自分で入れ替えた結果なら時刻を残す
            if pending.attempts > 0 {
                let _ = store.write_json(STATE_FILE, &State { last_applied_at: now_secs() });
            }
            store.clear();
            return Ok(());
        }
        Err(e) => {
            store.clear();
            return Err(e.to_string());
        }
    };
    if pending.attempts > 0 {
        // 前回の入れ替えが効いていない。本体だけ消し、失敗の記録は残す
        let _ = fs::remove_file(store.path(PACKAGE_FILE));
        return Err(format!("{} は前回失敗しています", pending.version));
    }
    if !can_replace_without_admin() {
        store.clear();
        return Err("管理者の許可が要る場所にあります".into());
    }
    let package = fs::read(store.path(PACKAGE_FILE)).map_err(|e| {
        store.clear();
        e.to_string()
    })?;
    // 記録を書けないまま進むと、失敗を繰り返して起動できなくなりうる
    pending.attempts += 1;
    store
        .write_json(PENDING_FILE, &pending)
        .map_err(|e| e.to_string())?;
    // Windows はここから戻らない（インストーラが新しい版を開く）
    update.install(&package).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    {
        // 開き直しを頼めなければ、このまま続ける（次の起動から新しい版になる）
        crate::open_bundle_after_exit()?;
        std::process::exit(0);
    }
    #[cfg(not(target_os = "macos"))]
    Ok(())
}

/// 取得して署名を検証する。上限を超えたら途中でやめる（待つのをやめると通信も切れる）
async fn download_with_limit(update: &tauri_plugin_updater::Update) -> Result<Vec<u8>, String> {
    use futures_util::future::{select, Either};
    let (too_large, mut on_too_large) = tauri::async_runtime::channel::<()>(1);
    let mut received = 0usize;
    let download = update.download(
        |chunk, _| {
            received = received.saturating_add(chunk);
            if received > MAX_PACKAGE_BYTES {
                let _ = too_large.try_send(());
            }
        },
        || {},
    );
    let result = match select(Box::pin(on_too_large.recv()), Box::pin(download)).await {
        Either::Left(_) => Err("更新ファイルが大きすぎます".into()),
        Either::Right((package, _)) => package.map_err(|e| e.to_string()),
    };
    result
}

/// 新しい版があれば取得して、次の起動に備える。画面から自動の確認のあとに呼ぶ
#[tauri::command]
pub async fn auto_update_prepare(
    app: AppHandle,
    window: tauri::WebviewWindow,
    security: bool,
) -> Result<PrepareResult, String> {
    crate::require_main_window(&window)?;
    // 24 時間ごとの確認と手動の確認が重なっても、取得は 1 本にする
    static RUNNING: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());
    let _running = RUNNING.lock().await;

    if tauri::is_dev() || !can_replace_without_admin() {
        return Ok(PrepareResult::Unsupported);
    }
    let store = store(&app)?;
    let updater = app.updater().map_err(|e| e.to_string())?;
    let Some(mut update) = updater.check().await.map_err(|e| e.to_string())? else {
        // 公開が取り下げられた版も、ここで捨てる
        store.clear();
        return Ok(PrepareResult::None);
    };
    let state: State = store.read(STATE_FILE).unwrap_or_default();
    if let Some(result) = decide(
        store.pending().as_ref(),
        store.has_package(),
        &update.version,
        applied_recently(state.last_applied_at, now_secs()),
        security,
    ) {
        return Ok(result);
    }
    update.timeout = Some(DOWNLOAD_TIMEOUT);
    let package = download_with_limit(&update).await?;
    let pending = Pending {
        version: update.version.clone(),
        raw: update.raw_json.clone(),
        attempts: 0,
    };
    store.save(&pending, &package).map_err(|e| e.to_string())?;
    Ok(PrepareResult::Ready { version: pending.version })
}

/// 自動更新をオフにしたとき、取得済みの更新を捨てる
#[tauri::command]
pub fn auto_update_discard(app: AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    crate::require_main_window(&window)?;
    store(&app)?.clear();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store() -> Store {
        let dir = std::env::temp_dir().join(format!("graphium-auto-update-{}", uuid::Uuid::new_v4()));
        Store { dir }
    }

    fn pending(version: &str, attempts: u32) -> Pending {
        Pending {
            version: version.into(),
            raw: serde_json::json!({ "version": version }),
            attempts,
        }
    }

    #[test]
    fn save_then_read_back_and_clear() {
        let store = temp_store();
        store.save(&pending("1.2.3", 0), b"pkg").unwrap();
        assert_eq!(store.pending(), Some(pending("1.2.3", 0)));
        assert!(store.has_package());
        store.clear();
        assert_eq!(store.pending(), None);
        assert!(!store.has_package());
        let _ = fs::remove_dir_all(&store.dir);
    }

    #[test]
    fn failed_write_leaves_no_partial_file() {
        let store = temp_store();
        // 置き先が空でないフォルダなら、最後の名前の変更が失敗する
        fs::create_dir_all(store.path(PACKAGE_FILE).join("x")).unwrap();
        assert!(store.write(PACKAGE_FILE, b"pkg").is_err());
        assert!(!store.path("package.bin.tmp").exists());
        let _ = fs::remove_dir_all(&store.dir);
    }

    #[test]
    fn broken_pending_is_ignored() {
        let store = temp_store();
        store.write(PENDING_FILE, b"{ broken").unwrap();
        assert_eq!(store.pending(), None);
        let _ = fs::remove_dir_all(&store.dir);
    }

    #[test]
    fn decide_does_not_retry_a_failed_version() {
        let failed = pending("1.2.3", 1);
        let failed_result = Some(PrepareResult::Failed { version: "1.2.3".into() });
        assert_eq!(decide(Some(&failed), false, "1.2.3", false, false), failed_result);
        // セキュリティの修正でも、同じ版の失敗は繰り返さない
        assert_eq!(decide(Some(&failed), true, "1.2.3", false, true), failed_result);
        // 次の版は取得する
        assert_eq!(decide(Some(&failed), false, "1.2.4", false, false), None);
    }

    #[test]
    fn decide_reuses_the_downloaded_package() {
        let p = pending("1.2.3", 0);
        assert_eq!(
            decide(Some(&p), true, "1.2.3", true, false),
            Some(PrepareResult::Ready { version: "1.2.3".into() })
        );
        // 本体が消えていたら取り直す
        assert_eq!(decide(Some(&p), false, "1.2.3", false, false), None);
    }

    #[test]
    fn decide_waits_a_day_except_for_security() {
        assert_eq!(
            decide(None, false, "1.2.3", true, false),
            Some(PrepareResult::Later { version: "1.2.3".into() })
        );
        assert_eq!(decide(None, false, "1.2.3", true, true), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_the_version_from_a_plist() {
        let plist = "<dict>\n  <key>CFBundleShortVersionString</key>\n  <string>1.2.3</string>\n  <key>CFBundleVersion</key>\n  <string>9</string>\n</dict>";
        assert_eq!(version_in_plist(plist), Some("1.2.3"));
        assert_eq!(version_in_plist("bplist00"), None);
    }

    #[test]
    fn second_launch_notices_the_swap() {
        let seen = pending("1.2.3", 0);
        assert!(swapped_while_waiting(&seen, Some(&pending("1.2.3", 1))));
        assert!(swapped_while_waiting(&seen, None));
        assert!(!swapped_while_waiting(&seen, Some(&seen)));
        // 前から失敗している版なら、いつもどおり起動する
        let failed = pending("1.2.3", 1);
        assert!(!swapped_while_waiting(&failed, Some(&failed)));
    }

    #[test]
    fn applied_recently_ignores_a_future_record() {
        assert!(applied_recently(1_000_000, 1_000_000 + 60));
        assert!(!applied_recently(1_000_000, 1_000_000 + MIN_INTERVAL_SECS));
        assert!(!applied_recently(1_000_100, 1_000_000));
    }

    #[test]
    fn another_instance_blocks_the_swap() {
        let store = temp_store();
        let running = open_lock(&store).unwrap();
        running.try_lock_shared().unwrap();
        let starting = open_lock(&store).unwrap();
        assert!(!is_only_instance(&starting, Duration::from_millis(150)));
        drop(running);
        assert!(is_only_instance(&starting, Duration::from_millis(150)));
        let _ = fs::remove_dir_all(&store.dir);
    }
}
