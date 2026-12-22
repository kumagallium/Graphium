//! 画面の中で動く中核の通し試験。使い方は probe.rs。
//! core_host.rs は iPad 向けだが、鍵の置き場と WebView の作りが同じ macOS でも動かせる

#[cfg(target_os = "macos")]
mod probe;

fn main() {
    #[cfg(target_os = "macos")]
    probe::main();
}
