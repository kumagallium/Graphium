// iPad のフォルダまわりの Rust（src-tauri/src/ios_storage.rs）が返す英語の理由を、画面の言葉にする。
// OS が付ける説明（localizedDescription）は端末の言語で来るので、そのまま後ろに添える。
// 知らない文はそのまま返す（何が起きたかを隠さない）。

import { t } from "../../i18n";

const RULES: Array<{ re: RegExp; key: string }> = [
  { re: /^the folder is no longer available$/, key: "ipad.folderError.gone" },
  { re: /^the chosen item is not a folder$/, key: "ipad.folderError.notFolder" },
  { re: /^the chosen folder has no path$/, key: "ipad.folderError.notFolder" },
  { re: /^the folder moved to (.+)$/, key: "ipad.folderError.moved" },
  { re: /^could not remember the folder: (.+)$/, key: "ipad.folderError.cantRemember" },
  { re: /^could not open the folder picker: (.+)$/, key: "ipad.folderError.pickerFailed" },
];

export function localizeIpadFolderError(raw: string): string {
  for (const { re, key } of RULES) {
    const m = re.exec(raw.trim());
    if (m) return t(key, { detail: m[1] ?? "" });
  }
  return raw;
}

/** invoke の失敗を、画面の言葉の Error にして投げ直す */
export function rethrowLocalized(err: unknown): never {
  const raw = err instanceof Error ? err.message : String(err);
  throw new Error(localizeIpadFolderError(raw));
}
