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
import {
  collectExcluded,
  folderMarksOf,
  noExcluded,
  resolveNoteTrust,
  type ExcludedSets,
  type TrustMemoEntry,
  type TrustNoteEntry,
} from "../features/source-trust/trust-resolve";
import { collectMentionTitles, maskExcludedMentions, NO_MENTION_TITLES, type MentionTitles } from "../features/source-trust/mention-mask";
import { resolveFolderTrust } from "../features/source-trust/trust";
import type { GraphiumDocument } from "../lib/document-types";
// vault.ts がこのファイルを import する（readNote が外れたノートを返さないため）ので、
// 置き場所の関数は vault.ts でなく葉のモジュールから取る（循環させない）
import { appDataDir, resolveGraphiumRoot } from "./vault-root";
import { normalizeNfc } from "../lib/normalize-text";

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
  try {
    return parseTrustFile(raw);
  } catch {
    // 知らない新しい版など、読み取れない形は「印なし」にせず、読めない扱いにする
    throw new TrustFileUnreadableError(path);
  }
}

function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

type Cached = {
  key: string;
  sets: ExcludedSets;
  /** 印のファイル（印が 1 つも無いときは null） */
  file: TrustFile | null;
  /** 索引に載っているノート ID（索引に無い、できたてのノートを見分ける）。照合用の形 */
  listed: Set<string>;
  /** 外れたノート ID・素材 ID の、照合用の形（idKey） */
  noteKeys: Set<string>;
  mediaKeys: Set<string>;
  /** ナレッジの本文から落とす「@題」 */
  mentionTitles: MentionTitles;
};

/**
 * ID を照合用の形にそろえる。
 *
 * 道具が受け取る ID はそのままファイル名になる。macOS・Windows のファイルシステムは大文字小文字
 *（と合成の違い）を区別しないので、`ABC…` でも `abc….json` が開く。印の照合だけが完全一致だと、
 * 表記を変えた ID で外した資料が読めてしまう。照合は必ずこの形で行う。
 *
 * ファイルシステムは `ſ`（U+017F）を `s`、`K`（U+212A）を `k` と同じ名前に扱うので、小文字化だけでは
 * 足りない。小文字 → 大文字 → 小文字と通して、ケースフォールディング相当にそろえる
 *（最初の小文字化は `ẞ` → `ß` → `ss` のため）。
 */
export function idKey(id: string): string {
  return normalizeNfc(normalizeNfc(id).toLowerCase().toUpperCase().toLowerCase());
}

function withKeys(base: Omit<Cached, "noteKeys" | "mediaKeys">): Cached {
  return {
    ...base,
    listed: new Set([...base.listed].map(idKey)),
    noteKeys: new Set([...base.sets.noteIds].map(idKey)),
    mediaKeys: new Set([...base.sets.mediaIds].map(idKey)),
  };
}
let cache: Cached | null = null;

/**
 * 印の状態を表す文字列。印のファイルと索引 2 つ・メモの一覧の更新時刻が変われば変わる。
 * 外れる集合に依存するキャッシュ（検索索引など）が、印の変更で作り直されるために使う。
 */
export function trustStateKey(root = resolveGraphiumRoot()): string {
  const dir = appDataDir(root);
  const trustPath = trustFilePath(root);
  // 印のファイルが無ければメモは何も左右しない（メモを書くたびに検索索引を作り直さない）
  const memos = existsSync(trustPath) ? mtimeOf(join(dir, "captures.json")) : 0;
  return `${trustPath}|${mtimeOf(trustPath)}|${mtimeOf(join(dir, "note-index.json"))}|${mtimeOf(join(dir, "media-index.json"))}|${memos}`;
}

function loadState(root: string, extraNotes: readonly TrustNoteEntry[] = []): Cached {
  const dir = appDataDir(root);
  const key = trustStateKey(root);
  const cacheable = extraNotes.length === 0;
  if (cacheable && cache && cache.key === key) return cache;

  const file = readTrustFile(root);
  let state: Cached;
  if (
    Object.keys(file.folders).length === 0 &&
    Object.keys(file.notes).length === 0 &&
    Object.keys(file.media).length === 0
  ) {
    state = withKeys({ key, sets: noExcluded(), file: null, listed: new Set(), mentionTitles: NO_MENTION_TITLES });
  } else {
    const notes = readJson<GraphiumIndex>(join(dir, "note-index.json"))?.notes ?? [];
    const media = readJson<{ media?: MediaIndexEntry[] }>(join(dir, "media-index.json"))?.media ?? [];
    const captures = readJson<{ captures?: TrustMemoEntry[] }>(join(dir, "captures.json"))?.captures;
    const allNotes = [...notes, ...extraNotes];
    const sets = collectExcluded(allNotes, media, file, Array.isArray(captures) ? captures : []);
    state = withKeys({
      key,
      sets,
      mentionTitles: collectMentionTitles(allNotes, media, sets),
      file,
      listed: new Set(notes.map((n) => n.noteId)),
    });
  }
  if (cacheable) cache = state;
  return state;
}

/**
 * AI に渡さない ID の集合。索引 2 つ・メモの一覧・印のファイルの更新時刻が変わるまで持つ
 *（道具の呼び出しのたびに 4 ファイルを読み直さない。アプリで印を変えれば、次の呼び出しで効く）。
 *
 * extraNotes には、索引にまだ載っていないノート（MCP が作ったばかりのもの）を渡せる。
 */
export function excludedSets(root = resolveGraphiumRoot(), extraNotes: readonly TrustNoteEntry[] = []): ExcludedSets {
  return loadState(root, extraNotes).sets;
}

/**
 * 本体を読んだノートが外れているか。
 * 索引に載っているノートは集合で決まる。索引にまだ載っていないノート（MCP が作ったばかり・
 * アプリが載せる前のもの）は、本体のフォルダ・元の資料から同じ規則で判定する
 * （親が同じく索引に無い連鎖までは追わない）。
 */
export function isDocExcluded(noteId: string, doc: GraphiumDocument, root = resolveGraphiumRoot()): boolean {
  const state = loadState(root);
  if (state.noteKeys.has(idKey(noteId))) return true;
  if (!state.file || state.listed.has(idKey(noteId))) return false;
  const wm = doc.wikiMeta;
  const entry: TrustNoteEntry = {
    noteId,
    noteContexts: doc.noteContexts,
    source: doc.source,
    wikiKind: wm?.kind,
    derivedFromNotes: wm?.derivedFromNotes,
    derivedFromClaims: wm?.derivedFromClaims,
  };
  if (resolveNoteTrust(entry, state.file)?.trust === "excluded") return true;
  if (state.file.notes[noteId] === "trusted") return false;
  if (!entry.wikiKind && entry.source !== "ai") return false;
  const from = [...(entry.derivedFromNotes ?? []), ...(entry.derivedFromClaims ?? [])];
  return from.length > 0 && from.every((id) => state.sets.noteIds.has(id) || state.sets.sourceIds.has(id));
}

/** そのフォルダが「参照しない」で外れているか（空のフォルダの名前を一覧に出さないために使う） */
export function isFolderExcluded(path: string, root = resolveGraphiumRoot()): boolean {
  const state = loadState(root);
  if (!state.file) return false;
  return resolveFolderTrust(path, folderMarksOf(state.file))?.trust === "excluded";
}

/**
 * ナレッジのページの本文から、外れた資料を指す「@題」を落とす（混在ページに題が残るため）。
 * 人が書いたノートの本文はそのまま返す。
 */
export function maskKnowledgeDocText(text: string, doc: { wikiMeta?: unknown }, root = resolveGraphiumRoot()): string {
  return doc.wikiMeta ? maskExcludedMentions(text, loadState(root).mentionTitles) : text;
}

/** そのノート（ナレッジのページを含む）が「参照しない」で外れているか */
export function isNoteExcluded(noteId: string, root = resolveGraphiumRoot()): boolean {
  return loadState(root).noteKeys.has(idKey(noteId));
}

/** その素材が「参照しない」で外れているか */
export function isMediaExcluded(fileId: string, root = resolveGraphiumRoot()): boolean {
  return mediaKeyExcluded(loadState(root), fileId);
}

/**
 * 素材 ID の照合。`<fileId>.pdf` や `<fileId>.txt` のような、実体のファイル名の形でも当てる
 *（実体探しは拡張子付きの名前でもファイルを開くので、完全一致だけだと素通りする）。
 * keys は idKey でそろえた形で渡す。
 */
export function mediaKeyMatches(keys: ReadonlySet<string>, fileId: string): boolean {
  if (keys.size === 0) return false;
  const k = idKey(fileId);
  if (keys.has(k)) return true;
  for (let i = k.indexOf("."); i >= 0; i = k.indexOf(".", i + 1)) {
    if (keys.has(k.slice(0, i))) return true;
  }
  return false;
}

function mediaKeyExcluded(state: Cached, fileId: string): boolean {
  return mediaKeyMatches(state.mediaKeys, fileId);
}

/**
 * 派生元の ID（noteId・`pdf:<fileId>`・`url:<URL>` など）が外れた資料を指すか。
 * 出典の一覧や来歴をたどる道具が、外れた資料の題や本文を返さないために使う。
 */
export function isSourceIdExcluded(sourceId: string, root = resolveGraphiumRoot()): boolean {
  const state = loadState(root);
  if (state.sets.sourceIds.has(sourceId) || state.noteKeys.has(idKey(sourceId))) return true;
  // `pdf:<fileId>` などの素材の形は、ID の表記違い・拡張子付きでも当てる（url: は URL の完全一致）
  const colon = sourceId.indexOf(":");
  if (colon <= 0 || sourceId.slice(0, colon).toLowerCase() === "url") return false;
  return mediaKeyExcluded(state, sourceId.slice(colon + 1));
}

/** テスト用: 集合のキャッシュを捨てる */
export function resetTrustCache(): void {
  cache = null;
}
