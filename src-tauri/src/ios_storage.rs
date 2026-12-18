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

/// 「ファイル」の選択画面でフォルダを選ばせ、保存先にする。取り消したら None
#[tauri::command]
pub async fn ios_choose_storage_folder(window: tauri::WebviewWindow) -> Result<Option<crate::GraphiumRootInfo>, String> {
    use objc2::{MainThreadMarker, MainThreadOnly};
    use objc2_foundation::NSArray;
    use objc2_ui_kit::{UIDocumentPickerViewController, UIViewController};
    use objc2_uniform_type_identifiers::UTTypeFolder;

    crate::require_main_window(&window)?;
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
    let Some(url) = rx.recv().await.flatten() else { return Ok(None) };
    let root = hold_access(url.clone())?;
    if !root.is_dir() {
        return Err("the chosen item is not a folder".into());
    }
    save_bookmark(&url)?;
    crate::write_graphium_root(Some(root.to_string_lossy().to_string()))?;
    *RESTORE_ERROR.lock().unwrap() = None;
    crate::get_graphium_root().map(Some)
}
