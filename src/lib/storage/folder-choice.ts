// 保存先（Graphium のデータフォルダ）と共有フォルダの取り違えを、フォルダを選んだ時点で断る。
// 判定は Rust（src-tauri/src/folder_roles.rs）。ここは命令を呼び、断られた理由を画面の言葉にする。
// 確かめられないとき（Tauri でない・命令が別の理由で失敗）は通す。守りのせいで正しいフォルダを
// 選べなくなるほうが困る。

import { invoke } from "@tauri-apps/api/core";
import { t } from "../../i18n";
import { isTauri } from "../platform";

/** Rust が返す理由の頭 → 文言の鍵。頭は folder_roles.rs の定数と揃える（ズレは folder-choice.test.ts が見る） */
export const FOLDER_CHOICE_REFUSALS = {
  SHARED_ROOT_IS_SAVE_FOLDER: "settings.sharedFolders.isSaveFolder",
  SAVE_FOLDER_IS_SHARED_ROOT: "settings.saveDir.isRegisteredShared",
  SAVE_FOLDER_HOLDS_SHARES: "settings.saveDir.looksShared",
} as const;

/** 「デフォルトに戻す」で断られたときの文言の鍵。「このフォルダ」と言えないので、文を分けている */
const RESET_REFUSALS: Partial<Record<keyof typeof FOLDER_CHOICE_REFUSALS, Parameters<typeof t>[0]>> = {
  SAVE_FOLDER_IS_SHARED_ROOT: "settings.saveDir.defaultIsRegisteredShared",
  SAVE_FOLDER_HOLDS_SHARES: "settings.saveDir.defaultIsShared",
};

/**
 * Rust の失敗が守りの断りなら、画面の言葉にして返す。それ以外は `null`。
 * `resetToDefault` は「デフォルトに戻す」のとき。
 */
export function localizeFolderChoiceRefusal(
  err: unknown,
  opts?: { resetToDefault?: boolean },
): string | null {
  const raw = (err instanceof Error ? err.message : String(err)).trim();
  const head = (Object.keys(FOLDER_CHOICE_REFUSALS) as Array<keyof typeof FOLDER_CHOICE_REFUSALS>).find(
    (key) => raw.startsWith(key),
  );
  if (!head) return null;
  const resetKey = opts?.resetToDefault ? RESET_REFUSALS[head] : undefined;
  return t(resetKey ?? FOLDER_CHOICE_REFUSALS[head]);
}

/** 選んだフォルダを共有フォルダにしてよいか。断るときは画面の言葉の Error を投げる */
export async function assertSharedRootChoice(root: string): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke<void>("check_shared_root_choice", { root });
  } catch (err) {
    const refusal = localizeFolderChoiceRefusal(err);
    if (refusal) throw new Error(refusal);
    console.warn("[folder-choice] could not check the shared folder choice", err);
  }
}

/** 選んだフォルダ（`null` は既定に戻す）を保存先にしてよいか。断るときは画面の言葉の Error を投げる */
export async function assertGraphiumRootChoice(path: string | null, sharedRoots: string[]): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke<void>("check_graphium_root_choice", { path, sharedRoots });
  } catch (err) {
    const refusal = localizeFolderChoiceRefusal(err, { resetToDefault: path === null });
    if (refusal) throw new Error(refusal);
    console.warn("[folder-choice] could not check the save folder choice", err);
  }
}
