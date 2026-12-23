// 保存した Python コードの置き場（appData のキー `python-snippets`）。読み書きの決まりは lib/app-data-shelf.ts。

import { createAppDataShelf } from "../../lib/app-data-shelf";
import { normalizeSavedCode, parseSavedCode, type SavedPythonCode, type SavedPythonCodeDraft } from "./saved-code";

export const SAVED_CODE_APP_DATA_KEY = "python-snippets";
/** 保存できる数の上限（appData を膨らませない） */
export const SAVED_CODE_LIMIT = 200;

export const savedCodeStore = createAppDataShelf<SavedPythonCode>({
  key: SAVED_CODE_APP_DATA_KEY,
  label: "保存した Python コード",
  limit: SAVED_CODE_LIMIT,
  readLimit: 1000,
  parse: parseSavedCode,
});

/** 名前・説明・コードを保存する。保存できない形は false */
export function savePythonCode(draft: SavedPythonCodeDraft): Promise<boolean> {
  const item = normalizeSavedCode(draft);
  return item ? savedCodeStore.save({ ...item, addedAt: new Date().toISOString() }) : Promise.resolve(false);
}
