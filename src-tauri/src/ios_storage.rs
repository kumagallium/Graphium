// iPad の保存先フォルダ（「ファイル」アプリの選択画面で選ぶ）。
//
// デスクトップ版は保存先（graphium_root）に好きなフォルダを書けば、iCloud Drive・Google ドライブ・NAS の
// フォルダでそのまま Mac と共有になる。iPad はアプリの外のフォルダへ直に書けないので、
// 利用者がフォルダを選んだときに OS が渡す「その場所を開いてよい札」（セキュリティスコープ付きの URL）を
// ブックマークとして覚え、起動のたびに解決して開き直す。iCloud Drive・このiPad内・SMB のサーバーは
// 同じ選択画面で選べるので、仕組みは 1 つで済む。Google ドライブ・OneDrive は「ファイル」に出るが、
// 各社のアプリがフォルダを選ばせないので薄く表示され、選べない（2026-12 時点・実機で確認）。
//
// 札を開いたあとは、選んだフォルダのパスを graphium_root に書く。以後のファイル命令（lib.rs）は
// デスクトップ版と同じく std::fs で読み書きする。
//
// Tauri のダイアログ部品は iOS でフォルダを選べない（FolderPickerNotImplemented）ので自前で出す。

use std::path::PathBuf;
use std::sync::Mutex;

use objc2::rc::Retained;
use objc2::runtime::NSObjectProtocol;
use objc2_foundation::NSURL;

/// ブックマークの置き場（設定フォルダの中。画面の JS からは書けない）
const BOOKMARK_FILE: &str = "storage-folder.bookmark";

/// 開いている札。アプリが動いている間は開いたままにし、選び直したときだけ閉じる
static OPENED: Mutex<Option<Retained<NSURL>>> = Mutex::new(None);

/// 起動時に開き直せなかったときの理由（設定画面に出す）
static RESTORE_ERROR: Mutex<Option<String>> = Mutex::new(None);

fn bookmark_path() -> Result<PathBuf, String> {
    Ok(crate::app_config_dir()?.join(BOOKMARK_FILE))
}

/// 札を開いて持つ。前に開いていた札は閉じる
fn hold_access(url: Retained<NSURL>) -> Result<PathBuf, String> {
    // 「ファイル」の外（iCloud・他社の置き場）は札を開かないと読めない。アプリの中のフォルダなら false が返るが読める
    let _ = unsafe { url.startAccessingSecurityScopedResource() };
    let path = url
        .path()
        .map(|p| PathBuf::from(p.to_string()))
        .ok_or_else(|| "the chosen folder has no path".to_string())?;
    let mut opened = OPENED.lock().unwrap();
    if let Some(prev) = opened.take() {
        if !prev.isEqual(Some(&url)) {
            unsafe { prev.stopAccessingSecurityScopedResource() };
        }
    }
    *opened = Some(url);
    Ok(path)
}

fn save_bookmark(url: &NSURL) -> Result<(), String> {
    use objc2_foundation::NSURLBookmarkCreationOptions;
    let data = url
        .bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
            NSURLBookmarkCreationOptions::empty(),
            None,
            None,
        )
        .map_err(|e| format!("could not remember the folder: {}", e.localizedDescription()))?;
    std::fs::write(bookmark_path()?, data.to_vec()).map_err(|e| format!("could not remember the folder: {e}"))
}

/// 覚えたフォルダを忘れる（保存先を既定に戻したとき）
pub fn forget() {
    if let Ok(p) = bookmark_path() {
        let _ = std::fs::remove_file(p);
    }
    if let Some(prev) = OPENED.lock().unwrap().take() {
        unsafe { prev.stopAccessingSecurityScopedResource() };
    }
    *RESTORE_ERROR.lock().unwrap() = None;
}

/// 起動時に、覚えたフォルダを開き直して graphium_root に書き直す。
/// ファイルを読む前（setup の最初）に呼ぶこと。開けなければ既定の置き場に戻し、理由を覚える。
pub fn restore() {
    use objc2::runtime::Bool;
    use objc2_foundation::{NSData, NSURLBookmarkResolutionOptions};

    let Ok(path) = bookmark_path() else { return };
    let Ok(bytes) = std::fs::read(&path) else { return };
    let data = NSData::with_bytes(&bytes);
    let mut stale = Bool::NO;
    let resolved = unsafe {
        NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
            &data,
            NSURLBookmarkResolutionOptions::empty(),
            None,
            &mut stale,
        )
    };
    let result = resolved
        .map_err(|e| e.localizedDescription().to_string())
        .and_then(|url| {
            if stale.as_bool() {
                // 古くなった札は、開けたうちに作り直す（作り直せなくても今回は開ける）
                let _ = save_bookmark(&url);
            }
            hold_access(url)
        })
        .and_then(|root| {
            if !root.is_dir() {
                return Err("the folder is no longer available".into());
            }
            crate::write_graphium_root(Some(root.to_string_lossy().to_string()))
        });
    if let Err(reason) = result {
        // 開けないまま古いパスを使うと、書き込みが全部失敗する。既定の置き場に戻して知らせる
        let _ = crate::write_graphium_root(None);
        *RESTORE_ERROR.lock().unwrap() = Some(reason);
    }
}

/// 起動時に開き直せなかったときの理由（無ければ None）
#[tauri::command]
pub fn ios_storage_folder_error() -> Option<String> {
    RESTORE_ERROR.lock().unwrap().clone()
}

mod picker {
    use std::cell::RefCell;

    use objc2::rc::Retained;
    use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_foundation::{NSArray, NSURL};
    use objc2_ui_kit::{UIDocumentPickerDelegate, UIDocumentPickerViewController};

    pub type Reply = tauri::async_runtime::Sender<Option<Retained<NSURL>>>;

    pub struct Ivars {
        reply: RefCell<Option<Reply>>,
    }

    define_class!(
        // SAFETY: NSObject に継承の決まりは無い。Drop を持たない
        #[unsafe(super = NSObject)]
        #[thread_kind = MainThreadOnly]
        #[name = "GraphiumStorageFolderPickerDelegate"]
        #[ivars = Ivars]
        pub struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UIDocumentPickerDelegate for Delegate {
            #[unsafe(method(documentPicker:didPickDocumentsAtURLs:))]
            fn did_pick(&self, _controller: &UIDocumentPickerViewController, urls: &NSArray<NSURL>) {
                self.answer(urls.firstObject());
            }

            #[unsafe(method(documentPickerWasCancelled:))]
            fn cancelled(&self, _controller: &UIDocumentPickerViewController) {
                self.answer(None);
            }
        }
    );

    impl Delegate {
        pub fn new(reply: Reply, mtm: MainThreadMarker) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(Ivars { reply: RefCell::new(Some(reply)) });
            unsafe { msg_send![super(this), init] }
        }

        fn answer(&self, url: Option<Retained<NSURL>>) {
            if let Some(tx) = self.ivars().reply.borrow_mut().take() {
                let _ = tx.try_send(url);
            }
            // 選択画面は delegate を弱く持つので、答えるまでこちらで持っていた。ここで手放す
            HELD.with(|h| h.borrow_mut().take());
        }

        pub fn as_protocol(&self) -> &ProtocolObject<dyn UIDocumentPickerDelegate> {
            ProtocolObject::from_ref(self)
        }
    }

    thread_local! {
        pub static HELD: RefCell<Option<Retained<Delegate>>> = const { RefCell::new(None) };
    }
}

/// 「ファイル」の選択画面を出し、選ばれたフォルダの URL を返す。取り消したら None
async fn present_folder_picker(window: &tauri::WebviewWindow) -> Result<Option<Retained<NSURL>>, String> {
    use objc2::{MainThreadMarker, MainThreadOnly};
    use objc2_foundation::NSArray;
    use objc2_ui_kit::{UIDocumentPickerViewController, UIViewController};
    use objc2_uniform_type_identifiers::UTTypeFolder;

    crate::require_main_window(window)?;
    let (tx, mut rx) = tauri::async_runtime::channel::<Option<Retained<NSURL>>>(1);
    window
        .with_webview(move |webview| {
            // with_webview の中身は主スレッドで動く
            let Some(mtm) = MainThreadMarker::new() else { return };
            let parent = webview.view_controller() as *const UIViewController;
            let Some(parent) = (unsafe { parent.as_ref() }) else { return };
            let types = NSArray::from_slice(&[unsafe { UTTypeFolder }]);
            // asCopy: false — 写しではなく、その場のフォルダを開く
            let chooser = UIDocumentPickerViewController::initForOpeningContentTypes_asCopy(
                UIDocumentPickerViewController::alloc(mtm),
                &types,
                false,
            );
            chooser.setAllowsMultipleSelection(false);
            let delegate = picker::Delegate::new(tx, mtm);
            chooser.setDelegate(Some(delegate.as_protocol()));
            picker::HELD.with(|h| *h.borrow_mut() = Some(delegate));
            parent.presentViewController_animated_completion(&chooser, true, None);
        })
        .map_err(|e| format!("could not open the folder picker: {e}"))?;
    // 画面が出せなかったときは送り手が消え、None が返る
    Ok(rx.recv().await.flatten())
}

/// 「ファイル」の選択画面でフォルダを選ばせ、保存先にする。取り消したら None。
/// shared_roots は、この端末で登録してある共有フォルダの場所（画面の設定にあるので、画面が渡す）。
/// 共有フォルダと同じ場所・共有フォルダとして使われているフォルダは断る（folder_roles.rs）
#[tauri::command]
pub async fn ios_choose_storage_folder(
    window: tauri::WebviewWindow,
    shared_roots: Option<Vec<String>>,
) -> Result<Option<crate::GraphiumRootInfo>, String> {
    let Some(url) = present_folder_picker(&window).await? else { return Ok(None) };
    // 確かめる間だけ、選んだフォルダの札を開く。断るときは閉じて戻り、いまの保存先の札には触らない
    // （hold_access は前の札を閉じるので、その後で断ると、いまの保存先が読めなくなる）
    let probing = unsafe { url.startAccessingSecurityScopedResource() };
    let verdict = match url.path().map(|p| PathBuf::from(p.to_string())) {
        Some(picked) => {
            let roots = shared_roots.unwrap_or_default();
            tauri::async_runtime::spawn_blocking(move || {
                crate::folder_roles::save_folder_choice(picked, roots)
            })
            .await
            .unwrap_or(Ok(()))
        }
        None => Ok(()),
    };
    if let Err(reason) = verdict {
        if probing {
            unsafe { url.stopAccessingSecurityScopedResource() };
        }
        return Err(reason);
    }
    let held = hold_access(url.clone());
    // 確かめのために開いた分を閉じる（hold_access が開いた分は残る。開いた数と閉じた数を合わせる）
    if probing {
        unsafe { url.stopAccessingSecurityScopedResource() };
    }
    let root = held?;
    if !root.is_dir() {
        return Err("the chosen item is not a folder".into());
    }
    save_bookmark(&url)?;
    crate::write_graphium_root(Some(root.to_string_lossy().to_string()))?;
    *RESTORE_ERROR.lock().unwrap() = None;
    crate::get_graphium_root().map(Some)
}

// --- 保存先のほかのフォルダ（共有フォルダ・素材の置き場・受け取りフォルダ・取り込み） ---
//
// 保存先と同じく札をブックマークで覚え、起動のたびに全部開き直す。フォルダの設定（共有フォルダの一覧など）は
// 画面の側がパスで持っているので、ここはパスごとに札を 1 つ持つだけ。札が開いていれば、
// 以後の読み書き（lib.rs の shared_* など）はデスクトップ版と同じパスのまま動く。

/// 覚えたフォルダの一覧の置き場（設定フォルダの中）
const FOLDERS_FILE: &str = "folder-bookmarks.json";
/// 覚えておく数の上限。使わなくなったフォルダの札も消さずに残るので、古いものから捨てる
const MAX_FOLDERS: usize = 64;

#[derive(serde::Serialize, serde::Deserialize, Clone)]
struct FolderEntry {
    /// 選んだときのパス（画面の設定に入っているもの）
    path: String,
    /// ブックマーク（base64）
    bookmark: String,
}

/// 開いている札（保存先とは別に、アプリが動いている間は開いたまま）
static OPENED_FOLDERS: Mutex<Vec<Retained<NSURL>>> = Mutex::new(Vec::new());

/// 起動時に開き直せなかったフォルダと理由
static FOLDER_ERRORS: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

fn folders_path() -> Result<PathBuf, String> {
    Ok(crate::app_config_dir()?.join(FOLDERS_FILE))
}

fn read_folders() -> Vec<FolderEntry> {
    folders_path()
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_folders(list: &[FolderEntry]) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?;
    std::fs::write(folders_path()?, json).map_err(|e| format!("could not remember the folder: {e}"))
}

fn bookmark_data(url: &NSURL) -> Result<Vec<u8>, String> {
    use objc2_foundation::NSURLBookmarkCreationOptions;
    url.bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
        NSURLBookmarkCreationOptions::empty(),
        None,
        None,
    )
    .map(|d| d.to_vec())
    .map_err(|e| format!("could not remember the folder: {}", e.localizedDescription()))
}

/// 札を開いて持つ（ほかのフォルダの札は閉じない）
fn hold_folder_access(url: Retained<NSURL>) -> Result<PathBuf, String> {
    let _ = unsafe { url.startAccessingSecurityScopedResource() };
    let path = url
        .path()
        .map(|p| PathBuf::from(p.to_string()))
        .ok_or_else(|| "the chosen folder has no path".to_string())?;
    let mut opened = OPENED_FOLDERS.lock().unwrap();
    if !opened.iter().any(|u| u.isEqual(Some(&url))) {
        opened.push(url);
    }
    Ok(path)
}

/// 札を覚える。同じパスの古い札は置き換える
fn remember_folder(path: &str, url: &NSURL) -> Result<(), String> {
    use base64::Engine;
    let bookmark = base64::engine::general_purpose::STANDARD.encode(bookmark_data(url)?);
    let mut list = read_folders();
    list.retain(|e| e.path != path);
    list.push(FolderEntry { path: path.to_string(), bookmark });
    if list.len() > MAX_FOLDERS {
        let drop = list.len() - MAX_FOLDERS;
        list.drain(..drop);
    }
    write_folders(&list)
}

/// 起動時に、覚えたフォルダを全部開き直す。ファイルを読む前（setup の最初）に呼ぶこと。
/// 開けなかったもの（NAS に届かないときなど）も覚えたままにし、次の起動でまた試す。
pub fn restore_folders() {
    use base64::Engine;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSData, NSURLBookmarkResolutionOptions};

    let mut list = read_folders();
    let mut changed = false;
    let mut errors = Vec::new();
    for entry in list.iter_mut() {
        let result = base64::engine::general_purpose::STANDARD
            .decode(&entry.bookmark)
            .map_err(|e| e.to_string())
            .and_then(|bytes| {
                let data = NSData::with_bytes(&bytes);
                let mut stale = Bool::NO;
                let url = unsafe {
                    NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
                        &data,
                        NSURLBookmarkResolutionOptions::empty(),
                        None,
                        &mut stale,
                    )
                }
                .map_err(|e| e.localizedDescription().to_string())?;
                if stale.as_bool() {
                    // 古くなった札は、開けたうちに作り直す
                    if let Ok(fresh) = bookmark_data(&url) {
                        entry.bookmark = base64::engine::general_purpose::STANDARD.encode(fresh);
                        changed = true;
                    }
                }
                hold_folder_access(url)
            });
        match result {
            // パスが変わっていたら（フォルダを動かした等）、画面の設定は古いパスのまま。今は知らせるだけにする
            Ok(path) if path.to_string_lossy() != entry.path => {
                errors.push((entry.path.clone(), format!("the folder moved to {}", path.display())))
            }
            Ok(_) => {}
            Err(reason) => errors.push((entry.path.clone(), reason)),
        }
    }
    if changed {
        let _ = write_folders(&list);
    }
    *FOLDER_ERRORS.lock().unwrap() = errors;
}

/// 「ファイル」の選択画面でフォルダを選ばせ、そのパスを返す。取り消したら None。
/// remember: true なら札を覚え、次の起動でも開ける（共有フォルダなど設定に残るもの）。
/// false なら今回の起動の間だけ（取り込みで 1 回読むだけのもの）。
#[tauri::command]
pub async fn ios_pick_folder(window: tauri::WebviewWindow, remember: bool) -> Result<Option<String>, String> {
    Ok(pick_folder_path(&window, remember).await?.map(|p| p.to_string_lossy().to_string()))
}

/// Rust の命令（控えの作成・フォルダへの書き出し・場所の登録）から使う版。
/// デスクトップ版のダイアログ部品の代わり（iOS ではダイアログ部品がフォルダを選べない）
pub async fn pick_folder_path(window: &tauri::WebviewWindow, remember: bool) -> Result<Option<PathBuf>, String> {
    let Some(url) = present_folder_picker(window).await? else { return Ok(None) };
    let path = hold_folder_access(url.clone())?;
    if !path.is_dir() {
        return Err("the chosen item is not a folder".into());
    }
    if remember {
        let s = path.to_string_lossy().to_string();
        remember_folder(&s, &url)?;
        FOLDER_ERRORS.lock().unwrap().retain(|(p, _)| p != &s);
    }
    Ok(Some(path))
}

/// 起動時に開き直せなかったフォルダ（パスと理由）
#[tauri::command]
pub fn ios_folder_errors() -> Vec<(String, String)> {
    FOLDER_ERRORS.lock().unwrap().clone()
}
