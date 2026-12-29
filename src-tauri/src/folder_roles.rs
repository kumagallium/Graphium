//! 保存先（データフォルダ）と共有フォルダに、同じフォルダを使わせないための確かめ。
//!
//! 保存先は `notes/ media/ wiki/ skills/ appdata/` を持ち、共有フォルダは
//! `<root>/<種別>/<UUIDv7>.json` と `_meta/tombstones`・`_meta/versions` を持つ。
//! 同じフォルダを両方に使うと中身が混ざるので、フォルダを選んだ時点で断る。
//!
//! 大事な性質は 2 つ:
//! 1. 調べられないとき（フォルダに届かない・権限が無い・時間切れ・スレッドが落ちた）は通す。
//!    守りのせいで正しいフォルダを選べなくなるほうが困る。ただし、フォルダを見なくても分かる
//!    断り（書き方まで同じ保存先・書き方まで同じ登録済みの共有フォルダ）は、調べられなくても残す。
//! 2. 中身は読まない。見るのは「あるか」と「名前」だけ。
//!
//! 判定の規則:
//! - 共有フォルダに選ぶとき（`check_shared_root_choice`）: この端末の保存先と同じ場所は断る。
//!   ほかの端末の保存先（ノートの索引 `appdata/note-index.json` がある）も断る。ただし、すでに
//!   共有フォルダとして使った跡があれば通す。保存先の内側・親は断らない。
//! - 保存先に選ぶとき（`check_save_folder_choice`）: 共有フォルダとして使った跡（UUIDv7 の名前の
//!   json か `_meta`）があり、保存先として使った跡（索引か、`notes/` の UUIDv4 の名前の json）が
//!   無いフォルダは断る。この端末で登録済みの共有フォルダと同じ場所も断る（跡に関わらず）。
//!
//! どちらの向きも、両方の跡があるフォルダ（すでに混ざっている）は、この端末の保存先・この端末で
//! 登録済みの共有フォルダでなければ通す。断るのは新しい取り違えで、いま使えているフォルダから
//! 締め出すことはしない。
//!
//! 呼ぶのは画面の側。判定はここ（Rust）で行う。取り違えを防ぐための確かめで、
//! 保存先を変える命令・共有フォルダへ書く命令そのものは、ここを通らなくても動く。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// 共有フォルダに、保存先として使われているフォルダを選んだ
pub const SHARED_ROOT_IS_SAVE_FOLDER: &str = "SHARED_ROOT_IS_SAVE_FOLDER";
/// 保存先に、この端末で登録済みの共有フォルダを選んだ
pub const SAVE_FOLDER_IS_SHARED_ROOT: &str = "SAVE_FOLDER_IS_SHARED_ROOT";
/// 保存先に、共有フォルダとして使われているフォルダを選んだ
pub const SAVE_FOLDER_HOLDS_SHARES: &str = "SAVE_FOLDER_HOLDS_SHARES";

/// 確かめにかける時間の上限。過ぎたら通す
pub const CHECK_TIMEOUT: Duration = Duration::from_secs(5);
/// 1 つのフォルダで名前を見る件数の上限（NAS の大きなフォルダで長く待たせない）
const SCAN_LIMIT: usize = 2000;
/// 見比べる共有フォルダの数の上限
const MAX_SHARED_ROOTS: usize = 64;

/// 2 つのパスが同じ場所を指すか。確かめられないときは false
fn same_place(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}

/// ノートの索引があるか（保存先として使った跡）
fn has_note_index(dir: &Path) -> bool {
    let appdata = dir.join("appdata");
    // 2 つ目は、iCloud Drive でまだ手元に落ちていないファイルの置き物の名前
    appdata.join("note-index.json").is_file() || appdata.join(".note-index.json.icloud").is_file()
}

/// iCloud の置き物（`.<名前>.icloud`）なら内側の名前を返す
fn logical_name(name: &str) -> &str {
    name.strip_prefix('.')
        .and_then(|n| n.strip_suffix(".icloud"))
        .unwrap_or(name)
}

/// ハイフン付きの UUIDv4 か（ノートの名前）
fn is_uuid_v4(stem: &str) -> bool {
    stem.len() == 36 && uuid::Uuid::try_parse(stem).is_ok_and(|u| u.get_version_num() == 4)
}

/// フォルダ直下のファイル名を見る。戻り値は（共有の記録の名前があった, ノートの名前があった）
fn scan_names(dir: &Path) -> (bool, bool) {
    let (mut shared, mut note) = (false, false);
    let Ok(entries) = fs::read_dir(dir) else {
        return (shared, note);
    };
    for entry in entries.take(SCAN_LIMIT).flatten() {
        // フォルダとリンクは数えない
        if !entry.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        let name = entry.file_name();
        let Some(stem) = name.to_str().and_then(|n| logical_name(n).strip_suffix(".json")) else {
            continue;
        };
        if crate::validate_id(stem).is_ok() {
            shared = true;
        } else if is_uuid_v4(stem) {
            note = true;
        }
        // 両方見つかれば、それ以上は見なくてよい
        if shared && note {
            break;
        }
    }
    (shared, note)
}

/// 共有フォルダの管理用フォルダがあるか
fn has_shared_meta(dir: &Path) -> bool {
    let meta = dir.join("_meta");
    meta.join("tombstones").is_dir() || meta.join("versions").is_dir()
}

/// 共有フォルダとして使った跡が、`notes/` の外にあるか
/// （管理用フォルダか、`notes` 以外の種別フォルダの UUIDv7 の名前の json）
fn holds_shares_outside_notes(dir: &Path) -> bool {
    has_shared_meta(dir)
        || crate::SHARED_ENTRY_TYPES
            .iter()
            .filter(|t| **t != "notes")
            .any(|t| scan_names(&dir.join(t)).0)
}

/// 共有フォルダとして使った跡があるか（`notes/` の UUIDv7 の名前の json も数える）
fn holds_shares(dir: &Path) -> bool {
    scan_names(&dir.join("notes")).0 || holds_shares_outside_notes(dir)
}

/// 断るときに返す文。頭の符号を画面が読んで、利用者の言葉に直す（後ろは記録用）
fn refusal(code: &str) -> String {
    let reason = match code {
        SHARED_ROOT_IS_SAVE_FOLDER => {
            "Graphium の保存先として使われているフォルダは、共有フォルダにできません"
        }
        SAVE_FOLDER_IS_SHARED_ROOT => "共有フォルダに登録してあるフォルダは、保存先にできません",
        _ => "共有フォルダとして使われているフォルダは、保存先にできません",
    };
    format!("{code}: {reason}")
}

/// 見比べる登録（前後の空白を除き、空の行は飛ばす。上限まで）
fn registered(shared_roots: &[String]) -> impl Iterator<Item = &str> {
    shared_roots
        .iter()
        .take(MAX_SHARED_ROOTS)
        .map(|r| r.trim())
        .filter(|r| !r.is_empty())
}

/// 共有フォルダに選んでよいか。`data_root` はこの端末の保存先
pub fn check_shared_root_choice(picked: &Path, data_root: Option<&Path>) -> Result<(), String> {
    // この端末の保存先そのものは、いつも断る。保存先の内側のフォルダ・保存先を含む親フォルダは、
    // 名前が重ならないので断らない
    let own = data_root.is_some_and(|root| same_place(picked, root));
    // ほかの端末の保存先（索引がある）も断る。ただし、すでに共有フォルダとして使われているなら通す。
    // 誰かの取り違えで索引ができた共有フォルダを、ほかの人が登録できなくなるのを避ける
    if own || (has_note_index(picked) && !holds_shares(picked)) {
        return Err(refusal(SHARED_ROOT_IS_SAVE_FOLDER));
    }
    Ok(())
}

/// 共有フォルダとして使った跡があり、保存先として使った跡が無いか
fn holds_shares_only(dir: &Path) -> bool {
    // 保存先として使った跡があれば、共有の物が混ざっていても保存先にできる
    if has_note_index(dir) {
        return false;
    }
    // `notes/` は 1 回だけ見る（ノートの名前と共有の記録の名前を同時に拾う）
    let (shared_in_notes, has_notes) = scan_names(&dir.join("notes"));
    !has_notes && (shared_in_notes || holds_shares_outside_notes(dir))
}

/// 保存先に選んでよいか。`shared_roots` はこの端末で登録済みの共有フォルダ
pub fn check_save_folder_choice(picked: &Path, shared_roots: &[String]) -> Result<(), String> {
    // 先に中身を見る。共有フォルダとして使われているフォルダは、一覧から外しても選べない。
    // 登録済みでも「一覧から外してください」とは案内せず、こちらの理由を返す
    if holds_shares_only(picked) {
        return Err(refusal(SAVE_FOLDER_HOLDS_SHARES));
    }
    if registered(shared_roots).any(|root| same_place(picked, Path::new(root))) {
        return Err(refusal(SAVE_FOLDER_IS_SHARED_ROOT));
    }
    Ok(())
}

/// 共有フォルダに選んでよいかを、時間の上限つきで確かめる（命令から呼ぶ入口）
pub fn shared_root_choice(picked: PathBuf, data_root: Option<PathBuf>) -> Result<(), String> {
    // 書き方まで同じなら、フォルダを見なくてもこの端末の保存先だと分かる。届かないフォルダでも断る
    if data_root.as_deref() == Some(picked.as_path()) {
        return Err(refusal(SHARED_ROOT_IS_SAVE_FOLDER));
    }
    within(CHECK_TIMEOUT, None, move || {
        check_shared_root_choice(&picked, data_root.as_deref())
    })
}

/// 保存先に選んでよいかを、時間の上限つきで確かめる（命令から呼ぶ入口）
pub fn save_folder_choice(picked: PathBuf, shared_roots: Vec<String>) -> Result<(), String> {
    // 書き方まで同じ登録は、フォルダを見なくても分かる。中身の確かめが時間切れになっても、
    // この断りは残す（止まっている NAS の共有フォルダを、時間切れで保存先にさせない）
    let by_name = registered(&shared_roots).any(|root| Path::new(root) == picked.as_path());
    let known = by_name.then(|| refusal(SAVE_FOLDER_IS_SHARED_ROOT));
    within(CHECK_TIMEOUT, known, move || {
        check_save_folder_choice(&picked, &shared_roots)
    })
}

/// 確かめを時間の上限つきで走らせる。時間切れ・スレッドが落ちたときは、フォルダを見る前から
/// 分かっていた断り（`known`）だけを返し、無ければ通す
fn within(
    timeout: Duration,
    known: Option<String>,
    check: impl FnOnce() -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    match crate::run_with_timeout(timeout, check) {
        Some(result) => result,
        None => known.map_or(Ok(()), Err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const V7: &str = "0190b6f0-7c3a-7abc-8def-0123456789ab";
    const V4: &str = "3f2b8c1e-5d4a-4f6b-9a7c-1e2d3c4b5a69";

    /// 一時フォルダの中にファイルを作る（親フォルダも作る）
    fn put(dir: &Path, rel: &str) {
        let p = dir.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, b"{}").unwrap();
    }

    fn mkdir(dir: &Path, rel: &str) {
        fs::create_dir_all(dir.join(rel)).unwrap();
    }

    fn assert_code(result: Result<(), String>, code: &str) {
        let err = result.expect_err("断るはず");
        assert!(err.starts_with(code), "{err}");
    }

    fn roots(list: &[&Path]) -> Vec<String> {
        list.iter().map(|p| p.to_string_lossy().to_string()).collect()
    }

    fn with_slash(p: &Path) -> PathBuf {
        PathBuf::from(format!("{}/", p.to_string_lossy()))
    }

    // 試験で使う UUID の形が想定どおりか
    #[test]
    fn sample_ids_have_expected_versions() {
        assert!(crate::validate_id(V7).is_ok());
        assert!(crate::validate_id(V4).is_err());
    }

    // 保存先そのものは共有フォルダにできない
    #[test]
    fn shared_choice_rejects_save_folder_itself() {
        let tmp = tempfile::tempdir().unwrap();
        assert_code(
            check_shared_root_choice(tmp.path(), Some(tmp.path())),
            SHARED_ROOT_IS_SAVE_FOLDER,
        );
    }

    // 保存先への symlink 越しでも断る
    #[cfg(unix)]
    #[test]
    fn shared_choice_rejects_symlink_to_save_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let real = tmp.path().join("data");
        let link = tmp.path().join("link");
        fs::create_dir(&real).unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert_code(
            check_shared_root_choice(&link, Some(&real)),
            SHARED_ROOT_IS_SAVE_FOLDER,
        );
    }

    // 末尾に区切りが付いた同じパスでも断る
    #[test]
    fn shared_choice_rejects_trailing_slash() {
        let tmp = tempfile::tempdir().unwrap();
        assert_code(
            check_shared_root_choice(&with_slash(tmp.path()), Some(tmp.path())),
            SHARED_ROOT_IS_SAVE_FOLDER,
        );
    }

    // ほかの端末の保存先（索引がある。iCloud の置き物でも）は断る
    #[test]
    fn shared_choice_rejects_folder_with_note_index() {
        let other = tempfile::tempdir().unwrap();
        for name in ["appdata/note-index.json", "appdata/.note-index.json.icloud"] {
            let tmp = tempfile::tempdir().unwrap();
            put(tmp.path(), name);
            assert_code(
                check_shared_root_choice(tmp.path(), Some(other.path())),
                SHARED_ROOT_IS_SAVE_FOLDER,
            );
        }
    }

    // 索引があっても、すでに共有フォルダとして使われているなら通す（ほかの人を締め出さない）
    #[test]
    fn shared_choice_allows_indexed_folder_already_used_as_shared() {
        let other = tempfile::tempdir().unwrap();
        for rel in [format!("notes/{V7}.json"), format!("templates/{V7}.json")] {
            let tmp = tempfile::tempdir().unwrap();
            put(tmp.path(), "appdata/note-index.json");
            put(tmp.path(), &format!("notes/{V4}.json"));
            put(tmp.path(), &rel);
            assert_eq!(check_shared_root_choice(tmp.path(), Some(other.path())), Ok(()), "{rel}");
        }
        for rel in ["_meta/tombstones", "_meta/versions"] {
            let tmp = tempfile::tempdir().unwrap();
            put(tmp.path(), "appdata/note-index.json");
            mkdir(tmp.path(), rel);
            assert_eq!(check_shared_root_choice(tmp.path(), Some(other.path())), Ok(()), "{rel}");
        }
    }

    // この端末の保存先は、共有の物が混ざっていても断る
    #[test]
    fn shared_choice_rejects_own_save_folder_even_when_mixed() {
        let tmp = tempfile::tempdir().unwrap();
        put(tmp.path(), "appdata/note-index.json");
        put(tmp.path(), &format!("notes/{V7}.json"));
        mkdir(tmp.path(), "_meta/tombstones");
        assert_code(
            check_shared_root_choice(tmp.path(), Some(tmp.path())),
            SHARED_ROOT_IS_SAVE_FOLDER,
        );
    }

    // 索引とふつうのノートだけのフォルダ（ほかの端末の保存先）は断る。共有の跡に見えない物があっても同じ
    #[test]
    fn shared_choice_rejects_plain_save_folder_of_another_device() {
        let other = tempfile::tempdir().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        put(tmp.path(), "appdata/note-index.json");
        put(tmp.path(), &format!("notes/{V4}.json"));
        put(tmp.path(), "media/photo.png");
        mkdir(tmp.path(), "_meta/other");
        mkdir(tmp.path(), &format!("notes/{V7}.json"));
        put(tmp.path(), &format!("wiki/{V7}.json"));
        assert_code(
            check_shared_root_choice(tmp.path(), Some(other.path())),
            SHARED_ROOT_IS_SAVE_FOLDER,
        );
    }

    // 索引のファイルが無ければ通す
    #[test]
    fn shared_choice_allows_folder_without_index_file() {
        let empty_appdata = tempfile::tempdir().unwrap();
        mkdir(empty_appdata.path(), "appdata");
        let index_is_dir = tempfile::tempdir().unwrap();
        mkdir(index_is_dir.path(), "appdata/note-index.json");
        let v4_only = tempfile::tempdir().unwrap();
        put(v4_only.path(), &format!("notes/{V4}.json"));
        for dir in [&empty_appdata, &index_is_dir, &v4_only] {
            assert_eq!(check_shared_root_choice(dir.path(), None), Ok(()));
        }
    }

    // 保存先の内側と、保存先を含む親は通す
    #[test]
    fn shared_choice_allows_child_and_parent_of_save_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().join("data");
        put(&data, "appdata/note-index.json");
        mkdir(&data, "team");
        assert_eq!(check_shared_root_choice(&data.join("team"), Some(&data)), Ok(()));
        assert_eq!(check_shared_root_choice(tmp.path(), Some(&data)), Ok(()));
    }

    // まだ無いフォルダは通す。保存先が分からなくても索引の有無は見る
    #[test]
    fn shared_choice_handles_missing_folder_and_unknown_save_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let missing = tmp.path().join("missing");
        assert_eq!(check_shared_root_choice(&missing, Some(tmp.path())), Ok(()));
        assert_eq!(check_shared_root_choice(tmp.path(), None), Ok(()));
        put(tmp.path(), "appdata/note-index.json");
        assert_code(
            check_shared_root_choice(tmp.path(), None),
            SHARED_ROOT_IS_SAVE_FOLDER,
        );
    }

    // 登録済みの共有フォルダは、中身が空でも索引があっても保存先にできない
    #[test]
    fn save_choice_rejects_registered_shared_root() {
        let tmp = tempfile::tempdir().unwrap();
        assert_code(
            check_save_folder_choice(tmp.path(), &roots(&[tmp.path()])),
            SAVE_FOLDER_IS_SHARED_ROOT,
        );
        put(tmp.path(), "appdata/note-index.json");
        assert_code(
            check_save_folder_choice(tmp.path(), &roots(&[tmp.path()])),
            SAVE_FOLDER_IS_SHARED_ROOT,
        );
    }

    // 登録済みで、共有フォルダとして使った跡だけがあるなら「使われている」の理由で断る
    // （一覧から外しても選べないので、外す案内になる理由は返さない）
    #[test]
    fn save_choice_reports_shares_before_registration() {
        let tmp = tempfile::tempdir().unwrap();
        put(tmp.path(), &format!("notes/{V7}.json"));
        assert_code(
            check_save_folder_choice(tmp.path(), &roots(&[tmp.path()])),
            SAVE_FOLDER_HOLDS_SHARES,
        );
        // 保存先として使った跡もあるなら、一覧から外せば選べる。登録の理由を返す
        put(tmp.path(), &format!("notes/{V4}.json"));
        assert_code(
            check_save_folder_choice(tmp.path(), &roots(&[tmp.path()])),
            SAVE_FOLDER_IS_SHARED_ROOT,
        );
        assert_eq!(check_save_folder_choice(tmp.path(), &[]), Ok(()));
    }

    // 末尾の区切りや前後の空白が付いた登録でも断る
    #[test]
    fn save_choice_rejects_registered_root_written_differently() {
        let tmp = tempfile::tempdir().unwrap();
        let spaced = vec![format!("  {}/  ", tmp.path().to_string_lossy())];
        assert_code(
            check_save_folder_choice(tmp.path(), &spaced),
            SAVE_FOLDER_IS_SHARED_ROOT,
        );
        assert_code(
            check_save_folder_choice(&with_slash(tmp.path()), &roots(&[tmp.path()])),
            SAVE_FOLDER_IS_SHARED_ROOT,
        );
    }

    // symlink 越しの登録でも断る
    #[cfg(unix)]
    #[test]
    fn save_choice_rejects_symlink_to_registered_root() {
        let tmp = tempfile::tempdir().unwrap();
        let real = tmp.path().join("team");
        let link = tmp.path().join("link");
        fs::create_dir(&real).unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert_code(
            check_save_folder_choice(&link, &roots(&[&real])),
            SAVE_FOLDER_IS_SHARED_ROOT,
        );
        assert_code(
            check_save_folder_choice(&real, &roots(&[&link])),
            SAVE_FOLDER_IS_SHARED_ROOT,
        );
    }

    // 一覧に無いパスや空文字が混ざっていても通す
    #[test]
    fn save_choice_ignores_blank_and_missing_roots() {
        let tmp = tempfile::tempdir().unwrap();
        let missing = tmp.path().join("missing").to_string_lossy().to_string();
        let list = vec![String::new(), "   ".to_string(), missing];
        assert_eq!(check_save_folder_choice(tmp.path(), &list), Ok(()));
    }

    // 共有フォルダとして使った跡があれば断る
    #[test]
    fn save_choice_rejects_folder_holding_shares() {
        let files = [
            format!("notes/{V7}.json"),
            format!("knowledge/{V7}.json"),
            format!("notes/.{V7}.json.icloud"),
        ];
        for rel in &files {
            let tmp = tempfile::tempdir().unwrap();
            put(tmp.path(), rel);
            assert_code(check_save_folder_choice(tmp.path(), &[]), SAVE_FOLDER_HOLDS_SHARES);
        }
        for rel in ["_meta/tombstones", "_meta/versions"] {
            let tmp = tempfile::tempdir().unwrap();
            mkdir(tmp.path(), rel);
            assert_code(check_save_folder_choice(tmp.path(), &[]), SAVE_FOLDER_HOLDS_SHARES);
        }
    }

    // 保存先として使った跡があれば、共有の物が混ざっていても通す
    #[test]
    fn save_choice_allows_used_save_folder_with_shares() {
        for mark in ["appdata/note-index.json".to_string(), format!("notes/{V4}.json")] {
            let tmp = tempfile::tempdir().unwrap();
            put(tmp.path(), &format!("notes/{V7}.json"));
            put(tmp.path(), &format!("knowledge/{V7}.json"));
            mkdir(tmp.path(), "_meta/tombstones");
            put(tmp.path(), &mark);
            assert_eq!(check_save_folder_choice(tmp.path(), &[]), Ok(()), "{mark}");
        }
    }

    // ふつうのフォルダは通す
    #[test]
    fn save_choice_allows_ordinary_folders() {
        let empty = tempfile::tempdir().unwrap();
        assert_eq!(check_save_folder_choice(empty.path(), &[]), Ok(()));

        for rel in [
            "notes/memo.json".to_string(),
            format!("notes/._{V7}.json"),
            format!("notes/{V7}.txt"),
            "reports/summary.pdf".to_string(),
            "references/paper.pdf".to_string(),
        ] {
            let tmp = tempfile::tempdir().unwrap();
            put(tmp.path(), &rel);
            assert_eq!(check_save_folder_choice(tmp.path(), &[]), Ok(()), "{rel}");
        }

        for rel in [format!("notes/{V7}.json"), "_meta/other".to_string()] {
            let tmp = tempfile::tempdir().unwrap();
            mkdir(tmp.path(), &rel);
            assert_eq!(check_save_folder_choice(tmp.path(), &[]), Ok(()), "{rel}");
        }
    }

    // まだ無いフォルダは通す
    #[test]
    fn save_choice_allows_missing_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let missing = tmp.path().join("missing");
        assert_eq!(check_save_folder_choice(&missing, &roots(&[tmp.path()])), Ok(()));
    }

    fn slow() -> Result<(), String> {
        std::thread::sleep(Duration::from_millis(400));
        Err("late".to_string())
    }

    fn crash() -> Result<(), String> {
        panic!("確かめの途中で落ちた（試験用）")
    }

    // 時間内に終わった結果はそのまま返る（先に分かっていた断りより、確かめた結果が先）
    #[test]
    fn within_passes_result_through() {
        let long = Duration::from_secs(5);
        assert_eq!(within(long, None, || Err("no".to_string())), Err("no".to_string()));
        assert_eq!(within(long, None, || Ok(())), Ok(()));
        let known = Some("known".to_string());
        assert_eq!(within(long, known.clone(), || Err("no".to_string())), Err("no".to_string()));
        assert_eq!(within(long, known, || Ok(())), Ok(()));
    }

    // 時間切れと、確かめの途中で落ちたときは通す（断る結果が後から出ても、待たない）
    #[test]
    fn deadline_and_crash_let_the_choice_through() {
        assert_eq!(within(Duration::from_millis(30), None, slow), Ok(()));
        assert_eq!(within(Duration::from_secs(5), None, crash), Ok(()));
    }

    // フォルダを見る前から分かっていた断りは、時間切れでも落ちても残る
    #[test]
    fn deadline_and_crash_keep_known_refusal() {
        let known = || Some("known".to_string());
        assert_eq!(within(Duration::from_millis(30), known(), slow), Err("known".to_string()));
        assert_eq!(within(Duration::from_secs(5), known(), crash), Err("known".to_string()));
    }

    // 命令から呼ぶ入口: 書き方まで同じ保存先は、フォルダが無くても（見られなくても）断る
    #[test]
    fn shared_root_choice_rejects_own_save_folder_without_reading() {
        let tmp = tempfile::tempdir().unwrap();
        let missing = tmp.path().join("missing");
        assert_code(
            shared_root_choice(missing.clone(), Some(missing.clone())),
            SHARED_ROOT_IS_SAVE_FOLDER,
        );
        assert_code(
            shared_root_choice(with_slash(&missing), Some(missing.clone())),
            SHARED_ROOT_IS_SAVE_FOLDER,
        );
        // 別の場所・保存先が分からないときは、中身で決まる
        assert_eq!(shared_root_choice(missing.clone(), Some(tmp.path().to_path_buf())), Ok(()));
        assert_eq!(shared_root_choice(missing, None), Ok(()));
        put(tmp.path(), "appdata/note-index.json");
        assert_code(shared_root_choice(tmp.path().to_path_buf(), None), SHARED_ROOT_IS_SAVE_FOLDER);
    }

    // 命令から呼ぶ入口: 中身で決まる結果と、登録との照合がそのまま返る
    #[test]
    fn save_folder_choice_runs_the_check() {
        let tmp = tempfile::tempdir().unwrap();
        let here = tmp.path().to_path_buf();
        assert_eq!(save_folder_choice(here.clone(), Vec::new()), Ok(()));
        assert_code(
            save_folder_choice(here.clone(), roots(&[tmp.path()])),
            SAVE_FOLDER_IS_SHARED_ROOT,
        );
        mkdir(tmp.path(), "_meta/tombstones");
        assert_code(save_folder_choice(here.clone(), Vec::new()), SAVE_FOLDER_HOLDS_SHARES);
        assert_code(save_folder_choice(here, roots(&[tmp.path()])), SAVE_FOLDER_HOLDS_SHARES);
    }

    // 「デフォルトに戻す」（path が無い・空）は既定の場所を確かめる。パスがあれば、前後の空白を除いて使う
    #[test]
    fn reset_checks_the_default_location() {
        let default = crate::default_graphium_root();
        assert_eq!(crate::save_folder_choice_target(None), default);
        assert_eq!(crate::save_folder_choice_target(Some("  ".to_string())), default);
        assert_eq!(
            crate::save_folder_choice_target(Some(" /Volumes/Bakery/notes ".to_string())),
            Ok(PathBuf::from("/Volumes/Bakery/notes"))
        );
    }

    // iCloud の置き物だけを内側の名前にする
    #[test]
    fn logical_name_unwraps_icloud_placeholder() {
        assert_eq!(logical_name(".abc.json.icloud"), "abc.json");
        assert_eq!(logical_name("abc.json"), "abc.json");
        assert_eq!(logical_name("abc.icloud"), "abc.icloud");
        assert_eq!(logical_name(".abc.json"), ".abc.json");
        assert_eq!(logical_name(".icloud"), ".icloud");
    }

    // UUIDv4 の形だけを通す
    #[test]
    fn is_uuid_v4_checks_shape_and_version() {
        assert!(is_uuid_v4(V4));
        assert!(is_uuid_v4(&V4.to_uppercase()));
        assert!(!is_uuid_v4(V7));
        assert!(!is_uuid_v4(&V4.replace('-', "")));
        assert!(!is_uuid_v4(&V4[..35]));
        assert!(!is_uuid_v4("memo"));
    }
}
