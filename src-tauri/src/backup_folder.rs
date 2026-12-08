// データフォルダを丸ごと「控え」として別のフォルダへファイルのまま写す。
//
// 既存の ZIP 書き出しはメモリ上で組むため、数 GB の素材を含む全件の控えには使えない。
// ここでは std::fs の再帰でそのまま写す。写し終えたフォルダは「データフォルダの変更」で
// 指定すればそのまま開ける形（取り込み機能は持たない）。
//
// 中核の `run_backup` は root と保存先を引数に取る純粋な関数で、ダイアログ・イベント送出は
// lib.rs のコマンド側に置く（単体テストで中核だけを確かめるため）。

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;

/// 写す対象（データフォルダ直下の許可リスト）。これ以外の直下の項目は写さない
pub const ALLOWED_TOP: [&str; 5] = ["notes", "wiki", "skills", "media", "appdata"];

/// manifest に載せる除外の一覧
const EXCLUDED_LABELS: [&str; 7] = [
    "appdata/models",
    "appdata/transcribe-input",
    "media/.thumbs",
    "appdata/app-heartbeat.json",
    "appdata/mcp-write-lock.json",
    "*.tmp*",
    ".DS_Store",
];

/// 失敗した相対パスを控える上限
const MAX_FAILED_PATHS: usize = 50;

/// 進み具合を送る間隔
const PROGRESS_INTERVAL: Duration = Duration::from_millis(200);

/// 走行中フラグ（同時に 2 本走らせない）
static RUNNING: AtomicBool = AtomicBool::new(false);
/// 取り消しフラグ（開始時に false に戻す）
pub static CANCEL: AtomicBool = AtomicBool::new(false);

/// 走行中フラグの掴み。Drop で必ず下ろす
pub struct RunGuard;

impl RunGuard {
    pub fn acquire() -> Result<Self, String> {
        if RUNNING
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("BACKUP_ALREADY_RUNNING: 控えの作成が実行中です".to_string());
        }
        CANCEL.store(false, Ordering::SeqCst);
        Ok(RunGuard)
    }
}

impl Drop for RunGuard {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupProgress {
    pub files_done: u64,
    pub files_total: u64,
    pub bytes_done: u64,
    pub bytes_total: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub folder_name: String,
    pub files: u64,
    pub bytes: u64,
    pub failed: u64,
    pub skipped: u64,
    pub cancelled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Manifest<'a> {
    format: &'static str,
    version: u32,
    app_version: &'a str,
    created_at: String,
    counts: &'a BTreeMap<String, u64>,
    files: u64,
    bytes: u64,
    failed: u64,
    failed_paths: &'a [String],
    skipped: u64,
    skipped_paths: &'a [String],
    excluded: &'a [&'a str],
}

/// 写す 1 ファイル
struct PlanFile {
    abs: PathBuf,
    /// データフォルダからの相対パス（区切りは OS 依存）
    rel: PathBuf,
    size: u64,
    top: &'static str,
}

#[derive(Default)]
struct Plan {
    files: Vec<PlanFile>,
    /// 空フォルダも写すため、作るフォルダの相対パス
    dirs: Vec<PathBuf>,
    skipped: u64,
    skipped_paths: Vec<String>,
    failed: u64,
    failed_paths: Vec<String>,
}

/// 入れ子の深さの上限。これより深いフォルダは失敗として数える（再帰でスタックを使い切らないため）
const MAX_DEPTH: usize = 64;

impl Plan {
    /// 写さずに飛ばしたもの（シンボリックリンク・FIFO やソケットなどの特殊ファイル）を数える。
    /// 画面と manifest に出す（黙って落とすと、控えが揃っていると誤解される）
    fn skip(&mut self, rel: &Path) {
        self.skipped += 1;
        if self.skipped_paths.len() < MAX_FAILED_PATHS {
            self.skipped_paths.push(rel_to_string(rel));
        }
    }

    fn fail(&mut self, rel: &Path) {
        self.failed += 1;
        if self.failed_paths.len() < MAX_FAILED_PATHS {
            self.failed_paths.push(rel_to_string(rel));
        }
    }
}

/// 相対パスを `/` 区切りの文字列にする
fn rel_to_string(rel: &Path) -> String {
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

/// 写さないパスか。`rel` はデータフォルダからの相対パス
fn is_excluded(rel: &Path, is_dir: bool) -> bool {
    let s = rel_to_string(rel);
    let under = |p: &str| s == p || s.starts_with(&format!("{p}/"));
    if under("appdata/models") || under("appdata/transcribe-input") || under("media/.thumbs") {
        return true;
    }
    if s == "appdata/app-heartbeat.json" || s == "appdata/mcp-write-lock.json" {
        return true;
    }
    let name = rel
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if name == ".DS_Store" {
        return true;
    }
    // アプリが作る書きかけの一時ファイル（`*.tmp` と `*.tmp-<pid>-<seq>`）だけ。フォルダ名には適用しない。
    // `.tmp` を含むだけの名前（利用者が付けた report.tmpl.pdf など）は写す
    !is_dir && (name.ends_with(".tmp") || name.contains(".tmp-"))
}

/// 対象を 1 回歩いて写す計画を作る
fn build_plan(root: &Path) -> Plan {
    let mut plan = Plan::default();
    for top in ALLOWED_TOP {
        let abs = root.join(top);
        // 存在しなければ飛ばす。symlink は辿らない
        let Ok(meta) = fs::symlink_metadata(&abs) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            plan.skip(Path::new(top));
            continue;
        }
        if !meta.is_dir() {
            continue;
        }
        plan.dirs.push(PathBuf::from(top));
        walk(&abs, Path::new(top), top, 1, &mut plan);
    }
    plan
}

fn walk(abs_dir: &Path, rel_dir: &Path, top: &'static str, depth: usize, plan: &mut Plan) {
    if depth > MAX_DEPTH {
        plan.fail(rel_dir);
        return;
    }
    let entries = match fs::read_dir(abs_dir) {
        Ok(e) => e,
        Err(_) => {
            plan.fail(rel_dir);
            return;
        }
    };
    for entry in entries {
        let Ok(entry) = entry else {
            plan.fail(rel_dir);
            continue;
        };
        let rel = rel_dir.join(entry.file_name());
        let abs = entry.path();
        let Ok(meta) = fs::symlink_metadata(&abs) else {
            plan.fail(&rel);
            continue;
        };
        if meta.file_type().is_symlink() {
            plan.skip(&rel);
            continue;
        }
        if meta.is_dir() {
            if is_excluded(&rel, true) {
                continue;
            }
            plan.dirs.push(rel.clone());
            walk(&abs, &rel, top, depth + 1, plan);
        } else if meta.is_file() {
            if is_excluded(&rel, false) {
                continue;
            }
            plan.files.push(PlanFile {
                abs,
                rel,
                size: meta.len(),
                top,
            });
        } else {
            // FIFO・ソケット・デバイスなど。開くと止まりうるので写さない
            plan.skip(&rel);
        }
    }
}

/// 日時 `YYYYMMDD-HHMMSS`（unix ではローカル時刻。取れなければ UTC）
pub fn timestamp_label() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    #[cfg(unix)]
    {
        let t = secs as libc::time_t;
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        // SAFETY: t, tm とも有効なポインタ
        if !unsafe { libc::localtime_r(&t, &mut tm) }.is_null() {
            return format!(
                "{:04}{:02}{:02}-{:02}{:02}{:02}",
                tm.tm_year + 1900,
                tm.tm_mon + 1,
                tm.tm_mday,
                tm.tm_hour,
                tm.tm_min,
                tm.tm_sec
            );
        }
    }
    // UTC（days から civil date を求める）
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        y,
        m,
        d,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// 控えのフォルダ名
pub fn backup_folder_name() -> String {
    format!("Graphium-backup-{}", timestamp_label())
}

/// `root` を `dest_parent/name` へ写す。
///
/// - 保存先が root の中なら `BACKUP_DEST_INSIDE_ROOT` で始まるエラー
/// - 同名のフォルダが既にあればエラー（上書きしない）
/// - 1 件の失敗では止めず failed に数える
/// - 取り消されたら manifest を書かずに `cancelled: true` で返す（作りかけは残す）
pub fn run_backup(
    root: &Path,
    dest_parent: &Path,
    name: &str,
    app_version: &str,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(&BackupProgress),
) -> Result<BackupSummary, String> {
    let root_canon = fs::canonicalize(root).map_err(|e| format!("データフォルダを開けません: {e}"))?;
    let parent_canon =
        fs::canonicalize(dest_parent).map_err(|e| format!("保存先を開けません: {e}"))?;
    if parent_canon.starts_with(&root_canon) {
        return Err(
            "BACKUP_DEST_INSIDE_ROOT: データフォルダの中には控えを作れません".to_string(),
        );
    }
    let dest = parent_canon.join(name);
    fs::create_dir(&dest).map_err(|e| format!("控えのフォルダを作れません: {e}"))?;

    let plan = build_plan(&root_canon);
    let mut failed = plan.failed;
    let mut failed_paths = plan.failed_paths.clone();
    let mut skipped = plan.skipped;
    let mut skipped_paths = plan.skipped_paths.clone();

    let files_total = plan.files.len() as u64;
    let bytes_total: u64 = plan.files.iter().map(|f| f.size).sum();
    let mut progress = BackupProgress {
        files_done: 0,
        files_total,
        bytes_done: 0,
        bytes_total,
    };

    // 空フォルダも含めて先に作る
    for rel in &plan.dirs {
        if fs::create_dir_all(dest.join(rel)).is_err() {
            failed += 1;
            if failed_paths.len() < MAX_FAILED_PATHS {
                failed_paths.push(rel_to_string(rel));
            }
        }
    }

    let mut counts: BTreeMap<String, u64> =
        ALLOWED_TOP.iter().map(|t| (t.to_string(), 0)).collect();
    let mut copied_files = 0u64;
    let mut copied_bytes = 0u64;
    let mut cancelled = false;
    let mut last_emit = Instant::now();
    on_progress(&progress);

    for f in &plan.files {
        if cancel.load(Ordering::SeqCst) {
            cancelled = true;
            break;
        }
        let to = dest.join(&f.rel);
        // 計画を作ってから写すまでに時間が空く（素材が多いと数分）。その間にシンボリックリンクや
        // FIFO に差し替わっていたら写さない（fs::copy はリンクを辿り、FIFO は開いたまま止まる）。
        // 確かめてから開くまでの一瞬は残る。親フォルダの差し替えもここでは見ていない
        let still_regular = fs::symlink_metadata(&f.abs)
            .map(|m| m.file_type().is_file())
            .unwrap_or(false);
        if !still_regular && fs::symlink_metadata(&f.abs).is_ok() {
            skipped += 1;
            if skipped_paths.len() < MAX_FAILED_PATHS {
                skipped_paths.push(rel_to_string(&f.rel));
            }
            progress.files_done += 1;
            progress.bytes_done += f.size;
            continue;
        }
        let ok = to
            .parent()
            .map(|p| fs::create_dir_all(p).is_ok())
            .unwrap_or(true)
            && fs::copy(&f.abs, &to).is_ok();
        if ok {
            copied_files += 1;
            copied_bytes += f.size;
            *counts.entry(f.top.to_string()).or_insert(0) += 1;
        } else {
            failed += 1;
            if failed_paths.len() < MAX_FAILED_PATHS {
                failed_paths.push(rel_to_string(&f.rel));
            }
        }
        progress.files_done += 1;
        progress.bytes_done += f.size;
        if last_emit.elapsed() >= PROGRESS_INTERVAL {
            on_progress(&progress);
            last_emit = Instant::now();
        }
    }
    // 最後に必ず 1 回
    on_progress(&progress);

    if !cancelled {
        let manifest = Manifest {
            format: "graphium-backup-folder",
            version: 1,
            app_version,
            created_at: humantime::format_rfc3339_seconds(std::time::SystemTime::now()).to_string(),
            counts: &counts,
            files: copied_files,
            bytes: copied_bytes,
            failed,
            failed_paths: &failed_paths,
            skipped,
            skipped_paths: &skipped_paths,
            excluded: &EXCLUDED_LABELS,
        };
        let json = serde_json::to_vec_pretty(&manifest)
            .map_err(|e| format!("manifest の作成に失敗: {e}"))?;
        fs::write(dest.join("manifest.json"), json)
            .map_err(|e| format!("manifest の書き込みに失敗: {e}"))?;
    }

    Ok(BackupSummary {
        folder_name: name.to_string(),
        files: copied_files,
        bytes: copied_bytes,
        failed,
        skipped,
        cancelled,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(root: &Path, rel: &str, body: &str) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, body).unwrap();
    }

    fn run(root: &Path, dest: &Path, name: &str) -> Result<BackupSummary, String> {
        run_backup(root, dest, name, "0.0.0", &AtomicBool::new(false), &mut |_| {})
    }

    fn manifest(dest: &Path, name: &str) -> serde_json::Value {
        serde_json::from_slice(&fs::read(dest.join(name).join("manifest.json")).unwrap()).unwrap()
    }

    #[test]
    fn 許可リスト外の直下の項目は写さない() {
        let t = tempfile::tempdir().unwrap();
        let (root, dest) = (t.path().join("root"), t.path().join("dest"));
        fs::create_dir_all(&dest).unwrap();
        put(&root, "notes/a.json", "a");
        put(&root, "other/x.txt", "x");
        put(&root, ".DS_Store", "x");
        put(&root, "sidecar-boot.log", "x");
        put(&root, ".cleanup-backup-1/y", "y");
        let s = run(&root, &dest, "b").unwrap();
        assert_eq!(s.files, 1);
        assert!(dest.join("b/notes/a.json").exists());
        assert!(!dest.join("b/other").exists());
        assert!(!dest.join("b/sidecar-boot.log").exists());
        assert!(!dest.join("b/.cleanup-backup-1").exists());
    }

    #[test]
    fn 除外と_tmp_は写さない() {
        let t = tempfile::tempdir().unwrap();
        let (root, dest) = (t.path().join("root"), t.path().join("dest"));
        fs::create_dir_all(&dest).unwrap();
        put(&root, "appdata/keep.json", "k");
        put(&root, "appdata/models/m.bin", "m");
        put(&root, "appdata/transcribe-input/t.wav", "t");
        put(&root, "media/.thumbs/s.png", "s");
        put(&root, "media/img.png", "i");
        put(&root, "appdata/app-heartbeat.json", "h");
        put(&root, "appdata/mcp-write-lock.json", "l");
        put(&root, "notes/x.json.tmp", "t");
        put(&root, "notes/y.json.tmp-12-3", "t");
        put(&root, "notes/.DS_Store", "d");
        // `.tmp` を含むだけの名前は利用者のファイルなので写す
        put(&root, "media/report.tmpl.pdf", "p");
        // 古い置き場の残り（環境によっては API キーが平文で残る）は写さない
        put(&root, "server-data/models.json", "{}");
        let s = run(&root, &dest, "b").unwrap();
        assert_eq!(s.files, 3);
        assert!(dest.join("b/appdata/keep.json").exists());
        assert!(dest.join("b/media/report.tmpl.pdf").exists());
        assert!(!dest.join("b/server-data").exists());
        assert!(dest.join("b/media/img.png").exists());
        assert!(!dest.join("b/appdata/models").exists());
        assert!(!dest.join("b/appdata/transcribe-input").exists());
        assert!(!dest.join("b/media/.thumbs").exists());
        assert!(!dest.join("b/appdata/app-heartbeat.json").exists());
        assert!(!dest.join("b/appdata/mcp-write-lock.json").exists());
        assert!(!dest.join("b/notes/x.json.tmp").exists());
        assert!(!dest.join("b/notes/y.json.tmp-12-3").exists());
        assert!(!dest.join("b/notes/.DS_Store").exists());
    }

    #[cfg(unix)]
    #[test]
    fn シンボリックリンクは辿らず数える() {
        let t = tempfile::tempdir().unwrap();
        let (root, dest) = (t.path().join("root"), t.path().join("dest"));
        fs::create_dir_all(&dest).unwrap();
        let outside = t.path().join("outside");
        put(&outside, "secret.txt", "s");
        put(&root, "notes/a.json", "a");
        std::os::unix::fs::symlink(&outside, root.join("notes/dirlink")).unwrap();
        std::os::unix::fs::symlink(outside.join("secret.txt"), root.join("notes/filelink")).unwrap();
        let s = run(&root, &dest, "b").unwrap();
        assert_eq!(s.files, 1);
        assert_eq!(s.skipped, 2);
        let m = manifest(&dest, "b");
        assert_eq!(m["skipped"], 2);
        assert_eq!(m["skippedPaths"].as_array().unwrap().len(), 2);
        assert!(!dest.join("b/notes/dirlink").exists());
        assert!(!dest.join("b/notes/filelink").exists());
    }

    #[test]
    fn 保存先がデータフォルダの内側なら拒否() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("root");
        put(&root, "notes/a.json", "a");
        let inside = root.join("notes");
        let e = run(&root, &inside, "b").unwrap_err();
        assert!(e.starts_with("BACKUP_DEST_INSIDE_ROOT"));
        let e = run(&root, &root, "b").unwrap_err();
        assert!(e.starts_with("BACKUP_DEST_INSIDE_ROOT"));
        assert!(!root.join("b").exists());
    }

    #[test]
    fn manifest_の件数が合う() {
        let t = tempfile::tempdir().unwrap();
        let (root, dest) = (t.path().join("root"), t.path().join("dest"));
        fs::create_dir_all(&dest).unwrap();
        put(&root, "notes/a.json", "aa");
        put(&root, "notes/sub/b.json", "bbb");
        put(&root, "media/m.png", "m");
        let mut last = None;
        let s = run_backup(&root, &dest, "b", "1.2.3", &AtomicBool::new(false), &mut |p| {
            last = Some(p.clone())
        })
        .unwrap();
        assert!(!s.cancelled);
        let m = manifest(&dest, "b");
        assert_eq!(m["format"], "graphium-backup-folder");
        assert_eq!(m["appVersion"], "1.2.3");
        assert_eq!(m["counts"]["notes"], 2);
        assert_eq!(m["counts"]["media"], 1);
        assert_eq!(m["counts"]["wiki"], 0);
        assert_eq!(m["files"], 3);
        assert_eq!(m["bytes"], 6);
        assert_eq!(m["failed"], 0);
        let p = last.unwrap();
        assert_eq!((p.files_done, p.files_total, p.bytes_done), (3, 3, 6));
    }

    #[test]
    fn 取り消すと_manifest_は無い() {
        let t = tempfile::tempdir().unwrap();
        let (root, dest) = (t.path().join("root"), t.path().join("dest"));
        fs::create_dir_all(&dest).unwrap();
        put(&root, "notes/a.json", "a");
        let cancel = AtomicBool::new(true);
        let s = run_backup(&root, &dest, "b", "0", &cancel, &mut |_| {}).unwrap();
        assert!(s.cancelled);
        assert!(dest.join("b").exists());
        assert!(!dest.join("b/manifest.json").exists());
    }

    #[test]
    fn 同名のフォルダがあればエラー() {
        let t = tempfile::tempdir().unwrap();
        let (root, dest) = (t.path().join("root"), t.path().join("dest"));
        fs::create_dir_all(dest.join("b")).unwrap();
        put(&root, "notes/a.json", "a");
        assert!(run(&root, &dest, "b").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn fifo_は開かずに飛ばして数える() {
        let t = tempfile::tempdir().unwrap();
        let (root, dest) = (t.path().join("root"), t.path().join("dest"));
        fs::create_dir_all(&dest).unwrap();
        put(&root, "notes/a.json", "a");
        let fifo = std::ffi::CString::new(root.join("notes/pipe").to_str().unwrap()).unwrap();
        // SAFETY: 有効な C 文字列を渡している
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        let s = run(&root, &dest, "b").unwrap();
        assert_eq!((s.files, s.skipped, s.failed), (1, 1, 0));
        assert!(!dest.join("b/notes/pipe").exists());
    }

    #[test]
    fn 深すぎる入れ子は失敗として数えて止まらない() {
        let t = tempfile::tempdir().unwrap();
        let (root, dest) = (t.path().join("root"), t.path().join("dest"));
        fs::create_dir_all(&dest).unwrap();
        let deep = "d/".repeat(MAX_DEPTH + 2);
        put(&root, &format!("notes/{deep}x.json"), "x");
        put(&root, "notes/a.json", "a");
        let s = run(&root, &dest, "b").unwrap();
        assert_eq!(s.files, 1);
        assert!(s.failed >= 1);
    }
}

/// 実データでの通し確認（手動）。普段は走らない。
/// `GRAPHIUM_BACKUP_SRC=<データフォルダ> GRAPHIUM_BACKUP_DEST=<空の親フォルダ> cargo test real_data_smoke -- --ignored --nocapture`
#[cfg(test)]
mod real_data {
    use super::*;

    #[test]
    #[ignore]
    fn real_data_smoke() {
        let (Ok(src), Ok(dest)) = (
            std::env::var("GRAPHIUM_BACKUP_SRC"),
            std::env::var("GRAPHIUM_BACKUP_DEST"),
        ) else {
            return;
        };
        let cancel = AtomicBool::new(false);
        let started = Instant::now();
        let summary = run_backup(
            Path::new(&src),
            Path::new(&dest),
            "Graphium-backup-smoke",
            "test",
            &cancel,
            &mut |_| {},
        )
        .unwrap();
        println!("{summary:?} in {:?}", started.elapsed());
        assert!(!summary.cancelled);
    }
}
