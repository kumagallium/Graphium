// 「AI の扱い」の印を MCP サーバーから読む。
//
// MCP の道具はすべて外の AI への経路なので、「参照しない」の資料は MCP から見て
// 「無いもの」として扱う（検索に出ない・一覧に出ない・ID を直接指定しても読めない）。
// 判定はアプリと同じ純関数（features/source-trust/trust-resolve.ts）を使う。
//
// 印のファイル（appdata/ai-trust.json）が壊れていて読めないときは、空として進めず例外にする。
// 空として進めると、外したはずの資料がそのまま外の AI に渡るため。ファイルが無いのは「印なし」。

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { MediaIndexEntry } from "../features/asset-browser/media-index";
import type { GraphiumIndex } from "../features/navigation/index-file";
import {
  emptyTrustFile,
  parseTrustFile,
  TRUST_APP_DATA_KEY,
  type TrustFile,
} from "../features/source-trust/trust-file-format";
import { collectExcluded, noExcluded, type ExcludedSets, type TrustNoteEntry } from "../features/source-trust/trust-resolve";
import { appDataDir, resolveGraphiumRoot } from "./vault";

/** 印のファイルが壊れていて読めないとき */
export class TrustFileUnreadableError extends Error {
  constructor(path: string) {
    super(
      `The AI handling marks file could not be read (${path}). ` +
        "Graphium tools are paused so that material marked \"Don't reference\" is not handed to AI. " +
        "Open Graphium and set the marks again, or restore the file.",
    );
    this.name = "TrustFileUnreadableError";
  }
}

function mtimeOf(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

export function trustFilePath(root = resolveGraphiumRoot()): string {
  return join(appDataDir(root), `${TRUST_APP_DATA_KEY}.json`);
}

/** 印のファイルを読む。無ければ空。壊れていれば TrustFileUnreadableError */
export function readTrustFile(root = resolveGraphiumRoot()): TrustFile {
  const path = trustFilePath(root);
  if (!existsSync(path)) return emptyTrustFile();
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new TrustFileUnreadableError(path);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TrustFileUnreadableError(path);
  return parseTrustFile(raw);
}

function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

let cache: { key: string; sets: ExcludedSets } | null = null;

/**
 * AI に渡さない ID の集合。索引 2 つと印のファイルの更新時刻が変わるまで持つ
 *（道具の呼び出しのたびに 3 ファイルを読み直さない。アプリで印を変えれば、次の呼び出しで効く）。
 *
 * extraNotes には、索引にまだ載っていないノート（MCP が作ったばかりのもの）を渡せる。
 */
export function excludedSets(root = resolveGraphiumRoot(), extraNotes: readonly TrustNoteEntry[] = []): ExcludedSets {
  const dir = appDataDir(root);
  const trustPath = trustFilePath(root);
  const notePath = join(dir, "note-index.json");
  const mediaPath = join(dir, "media-index.json");
  const key = `${trustPath}|${mtimeOf(trustPath)}|${mtimeOf(notePath)}|${mtimeOf(mediaPath)}`;
  const cacheable = extraNotes.length === 0;
  if (cacheable && cache && cache.key === key) return cache.sets;

  const file = readTrustFile(root);
  let sets: ExcludedSets;
  if (
    Object.keys(file.folders).length === 0 &&
    Object.keys(file.notes).length === 0 &&
    Object.keys(file.media).length === 0
  ) {
    sets = noExcluded();
  } else {
    const notes = readJson<GraphiumIndex>(notePath)?.notes ?? [];
    const media = readJson<{ media?: MediaIndexEntry[] }>(mediaPath)?.media ?? [];
    sets = collectExcluded([...notes, ...extraNotes], media, file);
  }
  if (cacheable) cache = { key, sets };
  return sets;
}

/** そのノート（ナレッジのページを含む）が「参照しない」で外れているか */
export function isNoteExcluded(noteId: string, root = resolveGraphiumRoot()): boolean {
  return excludedSets(root).noteIds.has(noteId);
}

/** その素材が「参照しない」で外れているか */
export function isMediaExcluded(fileId: string, root = resolveGraphiumRoot()): boolean {
  return excludedSets(root).mediaIds.has(fileId);
}

/**
 * 派生元の ID（noteId・`pdf:<fileId>`・`url:<URL>` など）が外れた資料を指すか。
 * 出典の一覧や来歴をたどる道具が、外れた資料の題や本文を返さないために使う。
 */
export function isSourceIdExcluded(sourceId: string, root = resolveGraphiumRoot()): boolean {
  const sets = excludedSets(root);
  return sets.noteIds.has(sourceId) || sets.sourceIds.has(sourceId);
}

/** テスト用: 集合のキャッシュを捨てる */
export function resetTrustCache(): void {
  cache = null;
}
