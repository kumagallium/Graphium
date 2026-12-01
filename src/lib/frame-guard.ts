// デスクトップ版の画面が、枠（iframe）の中で開かれたら起動しない。
//
// YouTube の再生枠を開くと、その枠の中のページは tauri://localhost/app/ を入れ子の枠として
// 読み込める（アプリの CSP の frame-src は直下の枠しか縛らない。frame-ancestors は macOS の
// tauri:// では効かないことを実機で確かめた）。入れ子のアプリは本体と同じオリジンなので、
// 外のページが選んだ URL でアプリを動かす足場になる。アプリ自身がアプリを枠に入れることは無いので止める。
//
// main.tsx の**先頭**で import すること（ここで投げると main.tsx の中身は動かない）。

import { isTauri } from "./platform";

export function isFramedDesktopApp(win: { top: unknown; self: unknown }, tauri: boolean): boolean {
  return tauri && win.top !== win.self;
}

if (typeof window !== "undefined" && isFramedDesktopApp(window, isTauri())) {
  document.documentElement.dataset.graphiumFramed = "1";
  throw new Error("[frame-guard] 枠の中ではデスクトップ版を起動しない");
}
