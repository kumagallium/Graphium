// 素材の一覧（media-index.json）の生の読み口。
// sources.ts と trashed-links.ts の両方が使うので、どちらも import しない葉のモジュールに置く。

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { MediaIndexEntry } from "../features/asset-browser/media-index";
import { appDataDir } from "./vault-root";

// 素材インデックスは数百件で軽いが、ツール呼び出しのたびに読み直さないよう mtime で持つ
let mediaCache: { path: string; mtimeMs: number; byFileId: Map<string, MediaIndexEntry> } | null = null;

/** 「参照しない」も含めた素材の一覧。相手を見分けるためだけに使う（中身は返さない） */
export function readMediaIndexRaw(root: string): Map<string, MediaIndexEntry> {
  const path = join(appDataDir(root), "media-index.json");
  if (!existsSync(path)) return new Map();
  try {
    const mtimeMs = statSync(path).mtimeMs;
    if (mediaCache && mediaCache.path === path && mediaCache.mtimeMs === mtimeMs) {
      return mediaCache.byFileId;
    }
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { media?: MediaIndexEntry[] };
    const byFileId = new Map((parsed.media ?? []).map((m) => [m.fileId, m]));
    mediaCache = { path, mtimeMs, byFileId };
    return byFileId;
  } catch {
    return new Map();
  }
}

/** テスト用: 読み込みの控えを捨てる */
export function resetRawMediaIndexCache(): void {
  mediaCache = null;
}
