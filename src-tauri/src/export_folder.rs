// 「まとめて書き出す」をフォルダへ直接書く（ZIP をメモリで組まないので、素材の大きさに上限が無い）。
//
// 書き出しの「場」（セッション）を Rust が持つ。画面はパスを一切渡せず、受け取りもしない:
//   begin      … フォルダ選択ダイアログ → 選んだ場所に新しいフォルダ（と notes/plans/knowledge/materials）を作る
//   write_texts … 文字のファイル（Markdown・来歴・素材の読み取った文字・index.jsonld）を書く
//   copy_media … 素材の実体をデータフォルダから書き出し先へ写す（名前の決定も Rust 側）
//   end        … 場を閉じて数を返す
// 中核（検査・書き込み・写し）は dir を引数に取る関数にしてあり、ダイアログとセッションは lib.rs のコマンド側に置く
// （単体テストで中核だけを確かめるため）。

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

/// 書き出し先の直下に作るフォルダ
pub const SUBDIRS: [&str; 4] = ["notes", "plans", "knowledge", "materials"];
/// 1 回の write_texts の上限（件数・合計バイト数）
pub const MAX_FILES_PER_CALL: usize = 200;
pub const MAX_BYTES_PER_CALL: usize = 64 * 1024 * 1024;

/// いま開いている書き出しの場（同時に 1 つだけ）
struct Session {
    token: String,
    /// 作ったフォルダの canonicalize 済みパス
    dir: PathBuf,
    texts: u64,
    media: u64,
    bytes: u64,
}

static SESSION: Mutex<Option<Session>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFolderStart {
    pub token: String,
    pub folder_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFolderSummary {
    pub folder_name: String,
    pub texts: u64,
    pub media: u64,
    pub bytes: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TextFile {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CopiedMedia {
    pub file: String,
    pub bytes: u64,
}

/// 書き出し先のフォルダ名
pub fn export_folder_name() -> String {
    format!("Graphium-export-{}", crate::backup_folder::timestamp_label())
}

/// `picked`（利用者が選んだ場所）の下に新しいフォルダを作り、中に 4 つのサブフォルダを作る。
/// - 選んだ場所がデータフォルダと同じか内側なら `EXPORT_DEST_INSIDE_ROOT` で始まるエラー
/// - 同名のフォルダが既にあればエラー（上書きしない）
///
/// 戻り値は（作ったフォルダの canonicalize 済みパス, フォルダ名）
pub fn create_export_dir(root: &Path, picked: &Path, name: &str) -> Result<(PathBuf, String), String> {
    let root_canon = fs::canonicalize(root).map_err(|e| format!("データフォルダを開けません: {e}"))?;
    let picked_canon = fs::canonicalize(picked).map_err(|e| format!("保存先を開けません: {e}"))?;
    if picked_canon.starts_with(&root_canon) {
        return Err("EXPORT_DEST_INSIDE_ROOT: データフォルダの中には書き出せません".to_string());
    }
    let dir = picked_canon.join(name);
    fs::create_dir(&dir).map_err(|e| format!("書き出し先のフォルダを作れません: {e}"))?;
    for sub in SUBDIRS {
        fs::create_dir(dir.join(sub)).map_err(|e| format!("書き出し先のフォルダを作れません: {e}"))?;
    }
    let dir = fs::canonicalize(&dir).map_err(|e| format!("書き出し先を開けません: {e}"))?;
    Ok((dir, name.to_string()))
}

/// 文字のファイルの相対パスを検査する。戻り値は（サブフォルダ, ファイル名）。
/// 許すのは `index.jsonld` と、`notes|plans|knowledge|materials` の直下の 1 ファイルだけ。
/// 拡張子も絞る（実行できる形のファイルを書かせないため。大文字小文字は区別して完全一致）。
pub fn validate_text_path(path: &str) -> Result<(Option<&str>, &str), String> {
    let bad = || format!("不正な書き出しパス: {}", path.escape_debug());
    if path.contains('\\') {
        return Err(bad());
    }
    let parts: Vec<&str> = path.split('/').collect();
    let (sub, file) = match parts.as_slice() {
        ["index.jsonld"] => return Ok((None, "index.jsonld")),
        [sub, file] if SUBDIRS.contains(sub) => (*sub, *file),
        _ => return Err(bad()),
    };
    // 区切り文字は上の分割で消えている（`/` は要素の数で、`\` は先頭の検査で弾く）ので、
    // ここに来る `file` は 1 要素。題に「...」を含むノートを落とさないよう、途中の `..` は許す
    // （`validate_id_component` は `..` を含むだけで弾くので使わない）。
    // Windows の `:` は別のストリーム（ADS）への書き込みになるので弾く
    // 長さは OS に任せる（上限はファイルシステムごとに違う。書けなければ失敗に数える）。
    // ここの上限は、極端に長い名前を弾くためだけのもの
    if file.is_empty()
        || file.len() > 1024
        || file.starts_with('.')
        || file.chars().any(|c| c.is_control())
        || (cfg!(windows) && file.contains(':'))
        || is_windows_reserved_name(file)
    {
        return Err(bad());
    }
    let ext_ok = match sub {
        "notes" | "knowledge" => file.ends_with(".md") || file.ends_with(".jsonld"),
        "plans" => file.ends_with(".jsonld"),
        "materials" => file.ends_with(".txt"),
        _ => false,
    };
    if !ext_ok {
        return Err(bad());
    }
    Ok((Some(sub), file))
}

/// Windows の予約名か（`NUL.md` や `con.jsonld` は、拡張子が付いていてもデバイスとして扱われる。
/// `NUL` へ書くと成功扱いでファイルが残らず、`COM1` はデバイスへの書き込みになる）。
/// 書き出したフォルダは別の OS へ運ばれうるので、どの OS でも弾く
fn is_windows_reserved_name(file: &str) -> bool {
    let stem = file.split('.').next().unwrap_or("").trim_end_matches(' ').to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit()
            && stem.as_bytes()[3] != b'0')
}

/// 親フォルダが（リンクでない）ディレクトリであることを確かめる
fn is_plain_dir(p: &Path) -> bool {
    fs::symlink_metadata(p).map(|m| m.file_type().is_dir()).unwrap_or(false)
}

/// 呼び出し 1 回ぶんの件数・大きさの上限を確かめる
pub fn check_batch(files: &[TextFile]) -> Result<(), String> {
    if files.len() > MAX_FILES_PER_CALL {
        return Err(format!("1 回に書けるのは {MAX_FILES_PER_CALL} 件までです"));
    }
    let total: usize = files.iter().map(|f| f.content.len()).sum();
    if total > MAX_BYTES_PER_CALL {
        return Err("1 回に書ける大きさを超えています".to_string());
    }
    Ok(())
}

/// 文字のファイルを `dir` の下へ書く。上書きしない（既にあれば書かない）・リンクを辿らない。
/// 1 件の失敗では止めず、書けた（件数, バイト数）を返す。
pub fn write_text_files(dir: &Path, files: &[TextFile]) -> (u32, u64) {
    let mut written = 0u32;
    let mut bytes = 0u64;
    for f in files {
        let result = (|| -> Result<(), String> {
            let (sub, name) = validate_text_path(&f.path)?;
            let parent = match sub {
                Some(s) => dir.join(s),
                None => dir.to_path_buf(),
            };
            if !is_plain_dir(&parent) {
                return Err("書き出し先のフォルダが不正です".to_string());
            }
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(parent.join(name))
                .map_err(|e| e.to_string())?;
            file.write_all(f.content.as_bytes()).map_err(|e| e.to_string())?;
            Ok(())
        })();
        match result {
            Ok(()) => {
                written += 1;
                bytes += f.content.len() as u64;
            }
            Err(_) => eprintln!("[export_folder] 書けませんでした: {}", f.path.escape_debug()),
        }
    }
    (written, bytes)
}

/// 素材の写し先の名前の元（1〜200 バイトの `[A-Za-z0-9._-]`。先頭 `.`・`..` は不可）
fn validate_base(base: &str) -> Result<(), String> {
    if base.is_empty()
        || base.len() > 200
        || base.starts_with('.')
        || base.contains("..")
        || !base.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err(format!("不正な素材名: {}", base.escape_debug()));
    }
    Ok(())
}

pub fn check_media_args(file_id: &str, base: &str) -> Result<(), String> {
    crate::validate_id_component(file_id)?;
    validate_base(base)
}

/// 通常のファイルだけを読み取りで開く。
/// unix ではリンクを辿らず（O_NOFOLLOW）、FIFO でも止まらない（O_NONBLOCK）ように開き、開いたものの種類を確かめる
fn open_regular_file(src: &Path) -> Option<fs::File> {
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = opts.open(src).ok()?;
    file.metadata().ok().filter(|m| m.is_file())?;
    Some(file)
}

/// 素材の実体 `src` を `dir/materials/<base>.<元の拡張子>` へ写す。
/// 元が通常のファイルでない（リンク・特殊ファイル）・写し先が既にある・写せないときは `Ok(None)`。
pub fn copy_media_into(dir: &Path, src: &Path, base: &str) -> Result<Option<CopiedMedia>, String> {
    validate_base(base)?;
    let Ok(meta) = fs::symlink_metadata(src) else {
        return Ok(None);
    };
    if !meta.file_type().is_file() {
        return Ok(None);
    }
    // 開いただけでコードが動きうる形（スクリプト・ショートカット・アプリ束など。`blocked_open_ext` の
    // 止める一覧。「アプリで開く」はこれとは別の、許す一覧を使う）は、末尾に `.bin` を付けて写す。写したファイルには quarantine が付かず、
    // Windows のショートカットはフォルダを開いただけでアイコンを取りに行くため
    let name = match src.extension().and_then(|e| e.to_str()) {
        Some(ext) if !ext.is_empty() => {
            if crate::blocked_open_ext(src).is_some() {
                format!("{base}.{ext}.bin")
            } else {
                format!("{base}.{ext}")
            }
        }
        _ => base.to_string(),
    };
    let parent = dir.join("materials");
    if !is_plain_dir(&parent) {
        return Err("書き出し先のフォルダが不正です".to_string());
    }
    let dest = parent.join(&name);
    if fs::symlink_metadata(&dest).is_ok() {
        return Ok(None);
    }
    // 先に作る（create_new なので、あいだに置かれたリンクを辿らない）
    let Ok(mut out) = OpenOptions::new().write(true).create_new(true).open(&dest) else {
        return Ok(None);
    };
    // 確かめてから開くまでのあいだにリンクや FIFO に差し替えられても、辿らない・止まらないように開く
    let mut input = match open_regular_file(src) {
        Some(f) => f,
        None => {
            drop(out);
            let _ = fs::remove_file(&dest);
            return Ok(None);
        }
    };
    match std::io::copy(&mut input, &mut out) {
        Ok(bytes) => Ok(Some(CopiedMedia { file: format!("materials/{name}"), bytes })),
        Err(_) => {
            drop(out);
            let _ = fs::remove_file(&dest);
            Ok(None)
        }
    }
}

// --- フォルダ選択の重ね開きの防止 ---

static PICKING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// フォルダ選択を開いているあいだの掴み。開いているあいだの 2 回目は断る
/// （画面から繰り返し呼ばれて、ダイアログが何枚も出て待ちが溜まらないように）。Drop で下ろす
#[derive(Debug)]
pub struct PickGuard;

impl PickGuard {
    pub fn acquire() -> Result<Self, String> {
        use std::sync::atomic::Ordering;
        if PICKING.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_err() {
            return Err("EXPORT_DIALOG_OPEN: 保存先を選ぶ画面がすでに開いています".to_string());
        }
        Ok(PickGuard)
    }
}

impl Drop for PickGuard {
    fn drop(&mut self) {
        PICKING.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

// --- セッション ---

/// 新しい場を開く（前の場が残っていたら置き換える。前の token は無効になる）
pub fn open_session(dir: PathBuf, folder_name: String) -> ExportFolderStart {
    let token = uuid::Uuid::new_v4().to_string();
    *SESSION.lock().unwrap_or_else(|e| e.into_inner()) = Some(Session {
        token: token.clone(),
        dir,
        texts: 0,
        media: 0,
        bytes: 0,
    });
    ExportFolderStart { token, folder_name }
}

/// token が合う場の書き出し先を返す。合わなければ `EXPORT_NO_SESSION`
pub fn session_dir(token: &str) -> Result<PathBuf, String> {
    let guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    match guard.as_ref() {
        Some(s) if s.token == token => Ok(s.dir.clone()),
        _ => Err("EXPORT_NO_SESSION: 書き出しが開始されていません".to_string()),
    }
}

/// 書いた数を足す（token が合うときだけ）
pub fn add_counts(token: &str, texts: u64, media: u64, bytes: u64) {
    let mut guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(s) = guard.as_mut().filter(|s| s.token == token) {
        s.texts += texts;
        s.media += media;
        s.bytes += bytes;
    }
}

/// 場を閉じて数を返す。token が合わなければ None
pub fn close_session(token: &str) -> Option<ExportFolderSummary> {
    let mut guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    if guard.as_ref().is_none_or(|s| s.token != token) {
        return None;
    }
    let s = guard.take()?;
    Some(ExportFolderSummary {
        folder_name: s.dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        texts: s.texts,
        media: s.media,
        bytes: s.bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tf(path: &str, content: &str) -> TextFile {
        TextFile { path: path.to_string(), content: content.to_string() }
    }

    #[test]
    fn validate_text_path_allows_and_rejects() {
        assert_eq!(validate_text_path("index.jsonld"), Ok((None, "index.jsonld")));
        assert_eq!(validate_text_path("notes/a.md"), Ok((Some("notes"), "a.md")));
        // 題に「...」を含むノート（区切りを含まない 1 要素の中の `..` は外へ出ない）
        assert_eq!(validate_text_path("notes/why...not.md"), Ok((Some("notes"), "why...not.md")));
        // 長い日本語の題（120 文字 = 360 バイト）は検査では弾かない。書けるかは OS が決める
        let long = format!("notes/{}.md", "あ".repeat(120));
        assert!(validate_text_path(&long).is_ok());
        // Windows の予約名は、拡張子が付いていても・どの OS でも弾く
        for p in ["notes/NUL.md", "notes/con.jsonld", "knowledge/COM1.md", "plans/lpt9.plan.jsonld", "notes/aux.x.md"] {
            assert!(validate_text_path(p).is_err(), "{p}");
        }
        assert!(validate_text_path("notes/console.md").is_ok());
        assert!(validate_text_path("notes/COM0.md").is_ok());
        assert_eq!(validate_text_path("notes/a.jsonld"), Ok((Some("notes"), "a.jsonld")));
        assert_eq!(validate_text_path("plans/a.plan.jsonld"), Ok((Some("plans"), "a.plan.jsonld")));
        assert_eq!(validate_text_path("knowledge/ページ.md"), Ok((Some("knowledge"), "ページ.md")));
        assert!(validate_text_path("materials/x.extracted.txt").is_ok());
        for bad in [
            "notes/a.sh",
            "materials/x.pdf",
            "materials/x.md",
            "plans/a.md",
            "notes/a.MD",
            "../x.md",
            "notes/../x.md",
            "notes/sub/x.md",
            "other/x.md",
            "notes/.x.md",
            "notes\\x.md",
            "/etc/x.md",
            "/index.jsonld",
            "notes/",
            "notes/a\u{0}.md",
            "x.md",
            "",
        ] {
            assert!(validate_text_path(bad).is_err(), "拒否されるはず: {bad:?}");
        }
    }

    fn make_dir() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("root");
        let picked = tmp.path().join("picked");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&picked).unwrap();
        let (dir, _) = create_export_dir(&root, &picked, "Graphium-export-test").unwrap();
        (tmp, dir)
    }

    #[test]
    fn second_write_to_same_path_is_skipped() {
        let (_tmp, dir) = make_dir();
        let (n, _) = write_text_files(&dir, &[tf("notes/a.md", "first"), tf("index.jsonld", "{}")]);
        assert_eq!(n, 2);
        let (n, bytes) = write_text_files(&dir, &[tf("notes/a.md", "second")]);
        assert_eq!((n, bytes), (0, 0));
        assert_eq!(fs::read_to_string(dir.join("notes/a.md")).unwrap(), "first");
    }

    #[test]
    fn bad_paths_are_not_written() {
        let (_tmp, dir) = make_dir();
        let (n, _) = write_text_files(&dir, &[tf("notes/a.sh", "x"), tf("../evil.md", "x")]);
        assert_eq!(n, 0);
        assert_eq!(fs::read_dir(dir.join("notes")).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn swapped_parent_symlink_is_not_followed() {
        let (tmp, dir) = make_dir();
        let outside = tmp.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::remove_dir(dir.join("notes")).unwrap();
        std::os::unix::fs::symlink(&outside, dir.join("notes")).unwrap();
        let (n, _) = write_text_files(&dir, &[tf("notes/a.md", "x")]);
        assert_eq!(n, 0);
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    }

    #[test]
    fn media_copy_takes_extension_from_source() {
        let (tmp, dir) = make_dir();
        let src = tmp.path().join("abc.png");
        fs::write(&src, b"12345").unwrap();
        let copied = copy_media_into(&dir, &src, "abc").unwrap().unwrap();
        assert_eq!(copied, CopiedMedia { file: "materials/abc.png".to_string(), bytes: 5 });
        assert_eq!(fs::read(dir.join("materials/abc.png")).unwrap(), b"12345");
        // 拡張子の無い元は base だけ
        let legacy = tmp.path().join("legacy");
        fs::write(&legacy, b"z").unwrap();
        let copied = copy_media_into(&dir, &legacy, "legacy").unwrap().unwrap();
        assert_eq!(copied.file, "materials/legacy");
    }

    #[test]
    fn media_copy_neutralizes_runnable_extensions() {
        let (tmp, dir) = make_dir();
        // 開いただけで動きうる形は、末尾に .bin を付けて写す（大文字でも）
        for (i, name) in ["a.command", "b.LNK", "c.url", "d.sh"].iter().enumerate() {
            let src = tmp.path().join(name);
            fs::write(&src, b"x").unwrap();
            let copied = copy_media_into(&dir, &src, &format!("m{i}")).unwrap().unwrap();
            assert!(copied.file.ends_with(".bin"), "{}", copied.file);
        }
        // ふつうのデータはそのまま
        let csv = tmp.path().join("data.csv");
        fs::write(&csv, b"1,2").unwrap();
        assert_eq!(copy_media_into(&dir, &csv, "data").unwrap().unwrap().file, "materials/data.csv");
    }

    #[test]
    fn pick_guard_refuses_a_second_dialog() {
        let first = PickGuard::acquire().unwrap();
        assert!(PickGuard::acquire().unwrap_err().starts_with("EXPORT_DIALOG_OPEN"));
        drop(first);
        assert!(PickGuard::acquire().is_ok());
    }

    #[test]
    fn media_copy_skips_existing_dest() {
        let (tmp, dir) = make_dir();
        let src = tmp.path().join("abc.png");
        fs::write(&src, b"new").unwrap();
        fs::write(dir.join("materials/abc.png"), b"old").unwrap();
        assert_eq!(copy_media_into(&dir, &src, "abc").unwrap(), None);
        assert_eq!(fs::read(dir.join("materials/abc.png")).unwrap(), b"old");
    }

    #[cfg(unix)]
    #[test]
    fn media_copy_skips_symlink_source() {
        let (tmp, dir) = make_dir();
        let real = tmp.path().join("real.png");
        fs::write(&real, b"secret").unwrap();
        let link = tmp.path().join("link.png");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert_eq!(copy_media_into(&dir, &link, "x").unwrap(), None);
        assert_eq!(fs::read_dir(dir.join("materials")).unwrap().count(), 0);
    }

    #[test]
    fn media_args_are_validated() {
        assert!(check_media_args("abc-123", "abc-123").is_ok());
        assert!(check_media_args("../x", "a").is_err());
        for bad in ["", ".a", "a..b", "a/b", "a b", "日本語"] {
            assert!(check_media_args("ok", bad).is_err(), "{bad:?}");
        }
        assert!(check_media_args("ok", &"a".repeat(201)).is_err());
    }

    #[test]
    fn dest_inside_root_is_rejected() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("root");
        let inner = root.join("inner");
        fs::create_dir_all(&inner).unwrap();
        let e = create_export_dir(&root, &root, "out").unwrap_err();
        assert!(e.starts_with("EXPORT_DEST_INSIDE_ROOT"));
        let e = create_export_dir(&root, &inner, "out").unwrap_err();
        assert!(e.starts_with("EXPORT_DEST_INSIDE_ROOT"));
        assert!(!inner.join("out").exists());
    }

    #[test]
    fn existing_export_folder_is_not_reused() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("root");
        let picked = tmp.path().join("picked");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&picked).unwrap();
        create_export_dir(&root, &picked, "same").unwrap();
        assert!(create_export_dir(&root, &picked, "same").is_err());
    }

    #[test]
    fn batch_limits() {
        let many: Vec<TextFile> = (0..201).map(|i| tf(&format!("notes/{i}.md"), "")).collect();
        assert!(check_batch(&many).is_err());
        assert!(check_batch(&many[..200]).is_ok());
    }

    #[test]
    fn session_token_flow() {
        let tmp = tempfile::tempdir().unwrap();
        let first = open_session(tmp.path().join("Graphium-export-a"), "Graphium-export-a".into());
        assert!(session_dir(&first.token).is_ok());
        assert!(session_dir("wrong").unwrap_err().starts_with("EXPORT_NO_SESSION"));
        add_counts(&first.token, 2, 1, 10);
        // 新しい場に置き換わると前の token は無効
        let second = open_session(tmp.path().join("Graphium-export-b"), "Graphium-export-b".into());
        assert!(session_dir(&first.token).is_err());
        assert!(close_session(&first.token).is_none());
        add_counts(&second.token, 3, 0, 5);
        let s = close_session(&second.token).unwrap();
        assert_eq!((s.texts, s.media, s.bytes), (3, 0, 5));
        assert_eq!(s.folder_name, "Graphium-export-b");
        assert!(close_session(&second.token).is_none());
    }
}

/// 実データでの通し確認（手動）。普段は走らない。素材の実体を全部、書き出し先へ写す。
/// `GRAPHIUM_EXPORT_MEDIA=<データフォルダ>/media GRAPHIUM_EXPORT_DEST=<空の親フォルダ> cargo test export_real_media -- --ignored --nocapture`
#[cfg(test)]
mod real_data {
    use super::*;

    #[test]
    #[ignore]
    fn export_real_media() {
        let (Ok(media), Ok(dest)) = (std::env::var("GRAPHIUM_EXPORT_MEDIA"), std::env::var("GRAPHIUM_EXPORT_DEST")) else {
            return;
        };
        let root = tempfile::tempdir().unwrap();
        let (dir, _) = create_export_dir(root.path(), Path::new(&dest), "Graphium-export-smoke").unwrap();
        let started = std::time::Instant::now();
        let (mut copied, mut bytes, mut skipped) = (0u64, 0u64, 0u64);
        let mut ids = std::collections::BTreeSet::new();
        for e in fs::read_dir(&media).unwrap().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if let Some(id) = name.strip_suffix(".meta.json") {
                ids.insert(id.to_string());
            }
        }
        for (i, id) in ids.iter().enumerate() {
            let Some(src) = crate::find_media_data_file(Path::new(&media), id) else {
                skipped += 1;
                continue;
            };
            match copy_media_into(&dir, &src, &format!("m{i}")).unwrap() {
                Some(c) => {
                    copied += 1;
                    bytes += c.bytes;
                }
                None => skipped += 1,
            }
        }
        println!("ids={} copied={copied} bytes={bytes} skipped={skipped} in {:?}", ids.len(), started.elapsed());
        assert!(copied > 0);
    }
}
