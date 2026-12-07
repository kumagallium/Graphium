fn main() {
    // 会議の録音（meeting_audio.rs）は相手の声を ScreenCaptureKit で取る。
    // ScreenCaptureKit は macOS 12.3 以降にしか無いが、配布の最低対応は 11.0
    // （Apple Silicon の Mac はすべて 11 以降）。強いリンクのままだと 11.0〜12.2 で
    // dyld がフレームワークを見つけられず、アプリ自体が起動しなくなる。
    // 弱いリンクにして、起動はでき、録音を始めたときだけ失敗する（エラーを出す）形にする。
    // objc2-screen-capture-kit は `#[link(kind = "framework")]` で強くリンクするので、
    // ld64 の `-weak_framework` で上書きする（参照がすべて weak import になる）。
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os == "macos" {
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,ScreenCaptureKit");
    }
    // Windows の example（examples/iframe_ipc_probe.rs）にも Common Controls v6 のマニフェストを
    // 埋め込む。tauri-build はアプリ本体（bin）にしか埋め込まず、無いと comctl32 の v6 にしか無い
    // 関数が見つからず、起動直後に STATUS_ENTRYPOINT_NOT_FOUND（0xc0000139）で落ちる。
    // 中身は tauri-build の windows-app-manifest.xml と同じ
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os == "windows" && target_env == "msvc" {
        let manifest = std::path::Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap())
            .join("windows")
            .join("examples-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg-examples=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg-examples=/MANIFESTINPUT:{}",
            manifest.display()
        );
    }
    tauri_build::build()
}
