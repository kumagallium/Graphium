//! 画面の上端を、iPadOS の「ウインドウを動かす・大きさを変える」帯の下から始める。
//!
//! 帯（時計・電池の高さ）に触れた指は OS が受け取り、WebView には届かない。そこにボタンがあると、
//! 1 回押しは効かず、2 回押しではウインドウが小さくなる（2026-12-17 に実機とシミュレーターで確認）。
//! CSS の余白では position: fixed の面（サイドピーク・ダイアログ）を 1 つずつ直すことになるので、
//! WebView そのものを安全領域の上端に揃える。ウインドウの大きさや向きが変わっても Auto Layout が追う

use objc2::{msg_send, rc::Retained, runtime::AnyObject};

/// --paper-2（アプリの上端の面の色）。帯の地の色に使う
const STRIP: (f64, f64, f64) = (0xf5 as f64 / 255.0, 0xf8 as f64 / 255.0, 0xf5 as f64 / 255.0);

pub fn keep_below_system_strip(window: &tauri::WebviewWindow) {
    let done = window.with_webview(|webview| {
        // with_webview の中身は主スレッドで動く
        let view = webview.inner() as *mut AnyObject;
        if view.is_null() {
            return;
        }
        // SAFETY: wry が持っている WKWebView（UIView）と、その親の UIView。主スレッドで、生きている間だけ触る
        unsafe {
            let parent: Option<Retained<AnyObject>> = msg_send![view, superview];
            let Some(parent) = parent else {
                eprintln!("[ios-layout] the web view has no parent yet");
                return;
            };
            let guide: Retained<AnyObject> = msg_send![&*parent, safeAreaLayoutGuide];
            let _: () = msg_send![view, setTranslatesAutoresizingMaskIntoConstraints: false];
            let pin = |from: Retained<AnyObject>, to: Retained<AnyObject>| {
                let c: Retained<AnyObject> = msg_send![&*from, constraintEqualToAnchor: &*to];
                let _: () = msg_send![&*c, setActive: true];
            };
            pin(msg_send![view, topAnchor], msg_send![&*guide, topAnchor]);
            pin(msg_send![view, bottomAnchor], msg_send![&*parent, bottomAnchor]);
            pin(msg_send![view, leadingAnchor], msg_send![&*parent, leadingAnchor]);
            pin(msg_send![view, trailingAnchor], msg_send![&*parent, trailingAnchor]);
            let color = objc2_ui_kit::UIColor::colorWithRed_green_blue_alpha(STRIP.0, STRIP.1, STRIP.2, 1.0);
            let _: () = msg_send![&*parent, setBackgroundColor: &*color];
        }
    });
    if let Err(e) = done {
        eprintln!("[ios-layout] could not reach the web view: {e}");
    }
}
