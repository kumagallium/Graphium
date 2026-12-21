//! iPad のマイクまわり。録音（meeting_audio.rs）と声の入力（voice_input.rs）が使う。
//!
//! - 許可: 初めて使うときに OS の確認を出し、答えを待つ
//! - 音の使い方の宣言（AVAudioSession）: 録音のあいだだけ有効にする。cpal は宣言をしないので、ここで行う
//! - 裏に回った印: iPadOS は、画面に出ていないアプリの GPU の計算を断る。文字起こしはこの印を見て待つ

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use block2::RcBlock;
use objc2_avf_audio::{
    AVAudioApplication, AVAudioApplicationRecordPermission, AVAudioSession, AVAudioSessionCategoryOptions,
    AVAudioSessionCategoryPlayAndRecord, AVAudioSessionModeDefault, AVAudioSessionSetActiveOptions,
};
use objc2_foundation::{NSNotification, NSNotificationCenter, NSURL};

/// 確認の画面に答えるのを待つ上限
const PERMISSION_WAIT: Duration = Duration::from_secs(120);

/// 録音と声の入力が重なることがあるので、使っている数で数える（片方が終わってももう片方を止めない）
static USERS: Mutex<usize> = Mutex::new(0);
static BACKGROUND: AtomicBool = AtomicBool::new(false);
/// 裏に回った回数。計算の途中で裏に回ったかを、前後の値の差で見分ける
static BACKGROUND_COUNT: AtomicU64 = AtomicU64::new(0);

/// マイクの許可（"granted" / "denied" / "unknown" = まだ聞いていない）
pub fn mic_permission() -> &'static str {
    // SAFETY: 共有の入れ物から値を読むだけ
    let p = unsafe { AVAudioApplication::sharedInstance().recordPermission() };
    if p == AVAudioApplicationRecordPermission::Granted {
        "granted"
    } else if p == AVAudioApplicationRecordPermission::Denied {
        "denied"
    } else {
        "unknown"
    }
}

/// まだ聞いていなければ OS の確認を出し、答えを待つ。確認は主スレッドに出るので、主スレッドから呼ばない
pub fn request_mic_permission() -> &'static str {
    if mic_permission() == "unknown" {
        let (tx, rx) = mpsc::channel::<()>();
        let done = RcBlock::new(move |_granted: objc2::runtime::Bool| {
            let _ = tx.send(());
        });
        // SAFETY: block は OS が写して持つ
        unsafe { AVAudioApplication::requestRecordPermissionWithCompletionHandler(&done) };
        let _ = rx.recv_timeout(PERMISSION_WAIT);
    }
    mic_permission()
}

/// 録音のあいだ持っておく印。手放すと、ほかに使っているものが無ければ音の宣言を下ろす
pub struct MicSession(());

/// 許可を確かめ、録音できる状態にする。だめなら "mic-denied" か OS のエラー
pub fn begin() -> Result<MicSession, String> {
    if request_mic_permission() != "granted" {
        return Err("mic-denied".to_string());
    }
    let mut users = USERS.lock().unwrap_or_else(|e| e.into_inner());
    if *users == 0 {
        // SAFETY: どのスレッドからでも呼べる共有の入れ物
        unsafe {
            let session = AVAudioSession::sharedInstance();
            let category = AVAudioSessionCategoryPlayAndRecord.ok_or("audio session category is missing")?;
            let mode = AVAudioSessionModeDefault.ok_or("audio session mode is missing")?;
            // 録音中に、アプリの中の動画や録音を再生しても録音を止めない
            let options = AVAudioSessionCategoryOptions::MixWithOthers
                | AVAudioSessionCategoryOptions::DefaultToSpeaker
                | AVAudioSessionCategoryOptions::AllowBluetoothHFP;
            session
                .setCategory_mode_options_error(category, mode, options)
                .and_then(|_| session.setActive_error(true))
                .map_err(|e| e.localizedDescription().to_string())?;
        }
    }
    *users += 1;
    Ok(MicSession(()))
}

impl Drop for MicSession {
    fn drop(&mut self) {
        let mut users = USERS.lock().unwrap_or_else(|e| e.into_inner());
        *users = users.saturating_sub(1);
        if *users == 0 {
            // SAFETY: begin と同じ
            let _ = unsafe {
                AVAudioSession::sharedInstance().setActive_withOptions_error(
                    false,
                    AVAudioSessionSetActiveOptions::NotifyOthersOnDeactivation,
                )
            };
        }
    }
}

/// 表に出た・裏に回ったの知らせを受け取り始める（起動時に 1 回）
pub fn watch_background() {
    let enter = RcBlock::new(|_: std::ptr::NonNull<NSNotification>| {
        BACKGROUND.store(true, Ordering::SeqCst);
        BACKGROUND_COUNT.fetch_add(1, Ordering::SeqCst);
    });
    let leave = RcBlock::new(|_: std::ptr::NonNull<NSNotification>| {
        BACKGROUND.store(false, Ordering::SeqCst);
    });
    // SAFETY: 名前は UIKit の定数。アプリが終わるまで受け取るので、登録の札は手放さない
    unsafe {
        let nc = NSNotificationCenter::defaultCenter();
        std::mem::forget(nc.addObserverForName_object_queue_usingBlock(
            Some(objc2_ui_kit::UIApplicationDidEnterBackgroundNotification),
            None,
            None,
            &enter,
        ));
        std::mem::forget(nc.addObserverForName_object_queue_usingBlock(
            Some(objc2_ui_kit::UIApplicationWillEnterForegroundNotification),
            None,
            None,
            &leave,
        ));
    }
}

pub fn in_background() -> bool {
    BACKGROUND.load(Ordering::SeqCst)
}

/// 表に戻るまで待ってから GPU の計算を走らせる。途中で裏に回ったら、戻ってからやり直す
/// （断られた計算は、失敗でなく壊れた結果で返ることがあるので、成否に関わらず捨てる）
pub fn run_in_foreground<T>(mut f: impl FnMut() -> T) -> T {
    loop {
        while in_background() {
            std::thread::sleep(Duration::from_millis(300));
        }
        let before = BACKGROUND_COUNT.load(Ordering::SeqCst);
        let out = f();
        if BACKGROUND_COUNT.load(Ordering::SeqCst) == before {
            return out;
        }
    }
}

/// 設定アプリの Graphium のページ（マイクの許可がある）を開く。主スレッドから呼ぶ
pub fn open_app_settings() -> Result<(), String> {
    let mtm = objc2::MainThreadMarker::new().ok_or("not on the main thread")?;
    // SAFETY: UIKit の定数を読むだけ
    let url = NSURL::URLWithString(unsafe { objc2_ui_kit::UIApplicationOpenSettingsURLString })
        .ok_or("settings url is missing")?;
    let app = objc2_ui_kit::UIApplication::sharedApplication(mtm);
    // SAFETY: 引数は空の指定と、呼ばれなくてよい完了の知らせ
    unsafe { app.openURL_options_completionHandler(&url, &objc2_foundation::NSDictionary::new(), None) };
    Ok(())
}
