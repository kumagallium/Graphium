// どのアプリからでもメモ（デスクトップ版）の窓の入口。src-tauri/src/quick_memo.rs が開く。
//
// アプリ本体（NoteApp）は読み込まない。入力欄だけを出し、保存はメインの窓に頼む。
// この窓から呼べるのは quick_memo_submit と quick_memo_hide だけ（Rust が入口で断る）。
import { applyTheme } from "./lib/theme";
import "./lib/frame-guard";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LocaleProvider, refreshLocale } from "./i18n";
import {
  applyColorMode,
  getSelectedTheme,
  applyFontMode,
  getSelectedColorMode,
  getSelectedJpFont,
  getSelectedLatinFont,
} from "./features/settings/store";
import { QuickMemoWindow } from "./features/quick-memo-window/QuickMemoWindow";
import "./app.css";

// 窓は隠すだけで作り直さないので、言語・色・書体はメインで変えられた後にも揃え直す
function syncLook(): void {
  applyFontMode(getSelectedLatinFont(), getSelectedJpFont());
  applyColorMode(getSelectedColorMode());
  applyTheme(getSelectedTheme());
  refreshLocale();
}
syncLook();
window.addEventListener("focus", syncLook);

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LocaleProvider>
      <QuickMemoWindow
        submit={(id, text) => invoke<boolean>("quick_memo_submit", { id, text })}
        hide={() => void invoke("quick_memo_hide").catch((e) => console.error("[quick-memo] hide failed", e))}
      />
    </LocaleProvider>
  </StrictMode>,
);
