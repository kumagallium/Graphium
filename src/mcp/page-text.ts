// 素材に残した文字を読む。綴じた PDF は、ページごとの文字の別ファイル（appdata/page-text-<fileId>.json）を正とする

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { MediaIndexEntry } from "../features/asset-browser/media-index";
import { joinPageTexts, mergePageTexts, pageTextKey, parsePageTextFile } from "../features/booklet/page-text-format";
import { isValidAppDataKey } from "../lib/storage/app-data-key";
import { sanitizeOcrText } from "../lib/ocr-text";
import { appDataDir } from "./vault-root";

export function materialOcrText(entry: MediaIndexEntry | undefined, root: string): string | undefined {
  const inIndex = sanitizeOcrText(entry?.ocrText);
  if (!entry?.booklet) return inIndex;
  const key = pageTextKey(entry.fileId);
  // 素材の id は索引の JSON から来る。vault の外を指す形なら開かない
  if (!isValidAppDataKey(key)) return inIndex;
  try {
    const path = join(appDataDir(root), `${key}.json`);
    const file = existsSync(path) ? parsePageTextFile(JSON.parse(readFileSync(path, "utf8"))) : null;
    return (file && joinPageTexts(mergePageTexts(file, entry))) || inIndex;
  } catch {
    return inIndex;
  }
}
