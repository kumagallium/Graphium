//! 長い選択のとき、macOS の作文ツールの判定で画面が固まるのを防ぐ（macOS）。
//!
//! 作文ツールは「ボタンを出すか」を決めるために、選択範囲の全文を書式つきで
//! WKWebView に読ませる。範囲が長いと 1 回の読み出しに数百ミリ秒かかり、しかも判定が
//! 繰り返されるので、WebContent のメインスレッドが占有されて画面が止まる。
//! 公式の `WKWebViewConfiguration.writingToolsBehavior = None` ではこの読み出しは止まらない
//! （2026-12-23、macOS 27.2 で測定）。
//!
//! そこで、長すぎる範囲の読み出しにだけ「中身なし」と答える。上限以下はそのまま
//! WKWebView に渡すので、短い選択の作文ツールや日本語入力の再変換は変わらない。

use block2::Block;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{ffi, msg_send, sel};
use objc2_foundation::NSRange;
use std::ffi::c_void;
use std::sync::OnceLock;

/// 書式つきで読ませる範囲の上限（UTF-16 の長さ）。約 1.4 万文字では 50 ミリ秒ほどで済み、
/// 約 23 万文字では 1 秒を超えて繰り返された
const MAX_ATTRIBUTED_READ: usize = 20_000;

/// NSNotFound（NSIntegerMax）
const NOT_FOUND: usize = isize::MAX as usize;

type Completion = Block<dyn Fn(*mut AnyObject, NSRange)>;

/// 読み出しを足したクラスの親（WKWebView）。元の実装はここから呼ぶ
static ORIGINAL: OnceLock<&'static AnyClass> = OnceLock::new();

/// `webview` は wry が渡す生きた WKWebView。メインスレッドで呼ぶこと。
/// クラスに 1 度だけ足すので、後から作る窓（ノートの別窓・メモ）にも効く。
pub fn install(webview: *mut c_void) {
    if webview.is_null() {
        return;
    }
    // SAFETY: 生きた WKWebView。`class` は KVO の差し替えを隠した本来のクラスを返す
    let class: &'static AnyClass = unsafe {
        let view = &*(webview as *const AnyObject);
        msg_send![view, class]
    };
    install_on(class);
}

/// 親が読み出しを持つときだけ、`class` 自身に上書きを足す。足せたら true。
/// 将来の macOS で入口が無くなっていたら何もしない（固まりうる元の動きに戻るだけ）
fn install_on(class: &'static AnyClass) -> bool {
    let selector = sel!(attributedSubstringForProposedRange:completionHandler:);
    let Some(parent) = class.superclass() else {
        return false;
    };
    if parent.instance_method(selector).is_none() || ORIGINAL.set(parent).is_err() {
        return false;
    }
    // SAFETY: 型の並びは NSTextInputClient の非同期版（戻り値なし・NSRange・ブロック）と同じ。
    // class_addMethod はそのクラス自身の実装があれば何もしない
    unsafe {
        let imp: Imp = std::mem::transmute::<
            unsafe extern "C-unwind" fn(&AnyObject, Sel, NSRange, &Completion),
            Imp,
        >(attributed_substring);
        ffi::class_addMethod(
            class as *const AnyClass as *mut AnyClass,
            selector,
            imp,
            c"v@:{_NSRange=QQ}@?".as_ptr(),
        )
        .as_bool()
    }
}

/// 全体を指す NSNotFound は WKWebView 側の扱いに任せる
fn is_too_long(range: NSRange) -> bool {
    range.location != NOT_FOUND && range.length > MAX_ATTRIBUTED_READ
}

unsafe extern "C-unwind" fn attributed_substring(
    this: &AnyObject,
    _cmd: Sel,
    range: NSRange,
    completion: &Completion,
) {
    if is_too_long(range) {
        // 返事をしないと呼び出し側が待ち続けるので、必ず呼ぶ
        completion.call((std::ptr::null_mut(), NSRange::new(NOT_FOUND, 0)));
        return;
    }
    if let Some(parent) = ORIGINAL.get() {
        let _: () = msg_send![
            super(this, *parent),
            attributedSubstringForProposedRange: range,
            completionHandler: completion
        ];
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{ClassBuilder, NSObject};
    use objc2::ClassType;
    use std::cell::Cell;
    use std::rc::Rc;

    // WKWebView の代わり。元の実装まで届いたことを、受け取った範囲を返して示す
    unsafe extern "C-unwind" fn parent_impl(
        this: &AnyObject,
        _cmd: Sel,
        range: NSRange,
        completion: &Completion,
    ) {
        completion.call((this as *const AnyObject as *mut AnyObject, range));
    }

    #[test]
    fn long_ranges_are_answered_without_reaching_webkit() {
        let mut parent = ClassBuilder::new(c"GraphiumFakeWebView", NSObject::class()).unwrap();
        // SAFETY: 型は attributed_substring と同じ
        unsafe {
            parent.add_method(
                sel!(attributedSubstringForProposedRange:completionHandler:),
                parent_impl as unsafe extern "C-unwind" fn(_, _, _, _),
            );
        }
        let parent = parent.register();
        let child = ClassBuilder::new(c"GraphiumFakeWryWebView", parent)
            .unwrap()
            .register();
        assert!(install_on(child));

        // SAFETY: NSObject の子なので new で作れる
        let view: Retained<AnyObject> = unsafe { msg_send![child, new] };
        let ask = |range: NSRange| {
            let got = Rc::new(Cell::new(None));
            let sink = got.clone();
            let block = RcBlock::new(move |text: *mut AnyObject, actual: NSRange| {
                sink.set(Some((text.is_null(), actual)));
            });
            // SAFETY: 引数の型は上で足した実装と同じ
            let _: () = unsafe {
                msg_send![&*view, attributedSubstringForProposedRange: range, completionHandler: &*block]
            };
            got.get().expect("返事が必ず来る")
        };

        let short = NSRange::new(3, MAX_ATTRIBUTED_READ);
        assert_eq!(ask(short), (false, short));
        let whole = NSRange::new(NOT_FOUND, MAX_ATTRIBUTED_READ + 1);
        assert_eq!(ask(whole), (false, whole));
        let long = NSRange::new(0, MAX_ATTRIBUTED_READ + 1);
        assert_eq!(ask(long), (true, NSRange::new(NOT_FOUND, 0)));
    }

    #[test]
    fn classes_without_the_method_are_left_alone() {
        let child = ClassBuilder::new(c"GraphiumPlainView", NSObject::class())
            .unwrap()
            .register();
        assert!(!install_on(child));
    }
}
