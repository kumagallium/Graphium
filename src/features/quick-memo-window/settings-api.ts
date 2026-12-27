// 設定画面から Rust（src-tauri/src/quick_memo.rs）を呼ぶ口

import { isTauri } from "../../lib/platform";
import { ownTable } from "../../lib/own-table";

export type QuickMemoInfo = {
  /** この OS で使えるか */
  supported: boolean;
  enabled: boolean;
  accelerator: string | null;
  /** 起動時の登録に失敗したときの内容 */
  error: string | null;
};

export async function getQuickMemoSettings(): Promise<QuickMemoInfo | null> {
  if (!isTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<QuickMemoInfo>("quick_memo_get_settings");
  } catch (e) {
    console.warn("[quick-memo] get settings failed", e);
    return null;
  }
}

/** 失敗したら理由の文字列を投げる（変える前の設定のまま） */
export async function setQuickMemoSettings(enabled: boolean, accelerator: string | null): Promise<QuickMemoInfo> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<QuickMemoInfo>("quick_memo_set_settings", { enabled, accelerator });
}

const REASON_KEYS: Record<string, string> = ownTable({
  invalid: "quickMemo.settings.errInvalid",
  "too-few-modifiers": "quickMemo.settings.errModifiers",
  reserved: "quickMemo.settings.errReserved",
});

/** Rust が返した理由を i18n キーに。決まった理由でなければ「登録できなかった」 */
export function quickMemoErrorKey(reason: unknown): string {
  return REASON_KEYS[String(reason)] ?? "quickMemo.settings.errRegister";
}
