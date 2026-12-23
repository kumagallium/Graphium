// 「AI に渡してよいか」の判定（純関数。ブラウザにも Node にも依存しない）。
//
// アプリのチャット・ナレッジ化・索引と、MCP の道具が、同じ規則で外せるようにここに 1 本だけ置く。
// 経路ごとに判定を書かない（1 か所でも違うと、外したはずの資料が AI に渡る）。
//
// 規則:
//   1. ファイル（ノート・素材）自身の印が勝つ
//   2. 自身に印が無ければ、入っているフォルダ（と、その親）の印が効く
//   3. 複数のフォルダで食い違えば「参照しない」が勝つ（外したつもりの資料が渡るほうが困る）
//   3'. 素材のフォルダは、自分に付けたものと、使われているノートのフォルダの両方
//      （素材の一覧がそのフォルダの下に見せるものと同じ。asset-browser/asset-folders.ts）
//   4. ナレッジのページ（知見・トピックなど AI が作ったもの）は、フォルダの印を見ない。
//      自身の印か、**元にした資料がすべて「参照しない」**のときに外れる
//      — 元の一部だけが「参照しない」のページは残る（外すとトピックが丸ごと使えなくなる）。
//        そのページに、外した資料から来た文が残りうる点は、利用者に見える所に書くこと
//   5. メモは印を直接持たず、付け先に従う。付け先のノート・引用元の素材・メモ自身のフォルダの
//      紙の読み取りで作ったメモは、元の写真も見る。
//      どれか 1 つでも「参照しない」なら、そのメモも「参照しない」。付け先が無い・見つからないメモは外さない

import { resolveFolderTrust, trustKey, type ResolvedTrust, type SourceTrust, type TrustMarks } from "./trust";
import type { TrustFile } from "./trust-file-format";

/** フォルダの印を、resolveFolderTrust に渡せる Map にする */
export function folderMarksOf(file: TrustFile | null | undefined): TrustMarks {
  const map = new Map<string, SourceTrust>();
  if (!file) return map;
  for (const [path, trust] of Object.entries(file.folders)) map.set(trustKey(path), trust);
  return map;
}

/**
 * ファイル 1 件に効いている印（規則 1〜3）。印なしは null。
 * own = そのファイル自身の印、folders = そのファイルが入っているフォルダの path。
 */
export function resolveItemTrust(
  own: SourceTrust | null | undefined,
  folders: readonly string[] | null | undefined,
  marks: TrustMarks,
): ResolvedTrust | null {
  if (own) return { trust: own, inherited: false };
  if (!folders || folders.length === 0 || marks.size === 0) return null;
  let trusted = false;
  for (const folder of folders) {
    const resolved = resolveFolderTrust(folder, marks);
    if (!resolved) continue;
    if (resolved.trust === "excluded") return { trust: "excluded", inherited: true };
    trusted = true;
  }
  return trusted ? { trust: "trusted", inherited: true } : null;
}

/** 判定に要る素材の索引エントリの最小の形（MediaIndexEntry の部分集合） */
export type TrustMediaEntry = {
  fileId: string;
  /** 利用者がその素材に付けたフォルダ */
  noteContexts?: string[];
  /** その素材を使っているノート（そのノートのフォルダも、素材のフォルダとして数える） */
  usedIn?: readonly { noteId: string }[];
  url?: string;
  /** 題（ナレッジの本文から「@題」を落とすのに使う。判定には使わない） */
  name?: string;
};

/** ノート id → そのノートのフォルダ（素材のフォルダを導くための参照表） */
export type TrustNoteFolders = ReadonlyMap<string, readonly string[]>;

export function noteFoldersOf(notes: readonly TrustNoteEntry[]): TrustNoteFolders {
  const map = new Map<string, readonly string[]>();
  for (const n of notes) {
    if (n.noteContexts && n.noteContexts.length > 0) map.set(n.noteId, n.noteContexts);
  }
  return map;
}

/** 素材が属するフォルダ（自分に付けたもの＋使われているノートのフォルダ） */
export function mediaFoldersOf(entry: TrustMediaEntry, noteFolders?: TrustNoteFolders): string[] {
  const out = [...(entry.noteContexts ?? [])];
  if (noteFolders) {
    for (const usage of entry.usedIn ?? []) out.push(...(noteFolders.get(usage.noteId) ?? []));
  }
  return out;
}

/** 判定に要るノートの索引エントリの最小の形（NoteIndexEntry の部分集合） */
export type TrustNoteEntry = {
  noteId: string;
  /** 題（ナレッジの本文から「@題」を落とすのに使う。判定には使わない） */
  title?: string;
  noteContexts?: string[];
  source?: string;
  wikiKind?: unknown;
  derivedFromNotes?: string[];
  derivedFromClaims?: string[];
};

/** 素材 1 件に効いている印 */
export function resolveMediaTrust(
  entry: TrustMediaEntry,
  file: TrustFile | null | undefined,
  marks = folderMarksOf(file),
  noteFolders?: TrustNoteFolders,
): ResolvedTrust | null {
  if (!file) return null;
  return resolveItemTrust(file.media[entry.fileId], mediaFoldersOf(entry, noteFolders), marks);
}

function isKnowledgePage(entry: TrustNoteEntry): boolean {
  return Boolean(entry.wikiKind) || entry.source === "ai";
}

/** ノート 1 件に効いている印（ナレッジのページはフォルダの印を見ない。派生での除外はここでは見ない） */
export function resolveNoteTrust(entry: TrustNoteEntry, file: TrustFile | null | undefined, marks = folderMarksOf(file)): ResolvedTrust | null {
  if (!file) return null;
  return resolveItemTrust(file.notes[entry.noteId], isKnowledgePage(entry) ? undefined : entry.noteContexts, marks);
}

/** 「参照しない」が効いている素材の fileId の集合 */
export function collectExcludedMediaIds(
  media: readonly TrustMediaEntry[],
  file: TrustFile | null | undefined,
  noteFolders?: TrustNoteFolders,
): Set<string> {
  const out = new Set<string>();
  if (!file) return out;
  const marks = folderMarksOf(file);
  for (const entry of media) {
    if (resolveMediaTrust(entry, file, marks, noteFolders)?.trust === "excluded") out.add(entry.fileId);
  }
  // 索引に無い fileId でも、印が直接付いていれば外す（索引が作り直し中でも外れたままにする）
  for (const [fileId, trust] of Object.entries(file.media)) {
    if (trust === "excluded") out.add(fileId);
  }
  return out;
}

/** 素材を元にしたナレッジが derivedFromNotes に持つ ID（network-graph/external-source.ts の接頭辞） */
const MEDIA_SOURCE_PREFIXES = ["pdf:", "document:", "conversation:", "data:", "image:"] as const;

/**
 * 外れている素材を指す「派生元の ID」の集合を作る。
 * 素材は derivedFromNotes に `pdf:<fileId>` や `url:<URL>` の形で入るため。
 */
export function excludedMediaSourceIds(media: readonly TrustMediaEntry[], excludedMediaIds: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const fileId of excludedMediaIds) {
    for (const prefix of MEDIA_SOURCE_PREFIXES) out.add(`${prefix}${fileId}`);
  }
  for (const entry of media) {
    if (entry.url && excludedMediaIds.has(entry.fileId)) out.add(`url:${entry.url}`);
  }
  return out;
}

/**
 * 「参照しない」が効いている noteId の集合（ノート＋規則 4 で外れるナレッジのページ）。
 * excludedSourceIds には、外れている素材を指す派生元の ID（excludedMediaSourceIds の結果）を渡す。
 */
export function collectExcludedNoteIds(
  entries: readonly TrustNoteEntry[],
  file: TrustFile | null | undefined,
  excludedSourceIds: ReadonlySet<string> = new Set(),
): Set<string> {
  const out = new Set<string>();
  if (!file) return out;
  const marks = folderMarksOf(file);
  for (const entry of entries) {
    if (resolveNoteTrust(entry, file, marks)?.trust === "excluded") out.add(entry.noteId);
  }
  // 索引に無い noteId でも、印が直接付いていれば外す
  for (const [noteId, trust] of Object.entries(file.notes)) {
    if (trust === "excluded") out.add(noteId);
  }
  if (out.size === 0 && excludedSourceIds.size === 0) return out;

  // 知見 → トピック → 洞察…と段を重ねて派生するので、増えなくなるまで繰り返す
  const pages = entries.filter(isKnowledgePage);
  let grew = true;
  while (grew) {
    grew = false;
    for (const page of pages) {
      if (out.has(page.noteId)) continue;
      // 持ち主が「信頼できる」を直接付けたページは、元がすべて外れていても残す（規則 1）
      if (file.notes[page.noteId] === "trusted") continue;
      const from = [...(page.derivedFromNotes ?? []), ...(page.derivedFromClaims ?? [])];
      if (from.length === 0) continue;
      if (from.every((id) => out.has(id) || excludedSourceIds.has(id))) {
        out.add(page.noteId);
        grew = true;
      }
    }
  }
  return out;
}

/** 判定に要るメモの最小の形（CaptureEntry の部分集合） */
export type TrustMemoEntry = {
  id: string;
  noteContexts?: string[];
  sourceNote?: { fileId: string };
  sourceAsset?: { fileId: string };
  /** 紙の読み取りで作ったメモの、元の写真 */
  generatedBy?: { sourceFileId?: string };
};

/** メモ 1 件が外れているか（規則 5）。noteIds・mediaIds は外れているノート・素材の集合 */
function isMemoEntryExcluded(
  memo: TrustMemoEntry,
  noteIds: ReadonlySet<string>,
  mediaIds: ReadonlySet<string>,
  marks: TrustMarks,
): boolean {
  const assetId: unknown = memo.sourceAsset?.fileId;
  if (typeof assetId === "string" && mediaIds.has(assetId)) return true;
  const photoId: unknown = memo.generatedBy?.sourceFileId;
  if (typeof photoId === "string" && mediaIds.has(photoId)) return true;
  const noteKey: unknown = memo.sourceNote?.fileId;
  if (typeof noteKey === "string" && noteIds.has(noteKey.replace(/^wiki:/, ""))) return true;
  // captures.json は外で書き換えられうるので、形の崩れたフォルダは読み飛ばす
  const folders = Array.isArray(memo.noteContexts) ? memo.noteContexts.filter((f) => typeof f === "string") : [];
  return resolveItemTrust(undefined, folders, marks)?.trust === "excluded";
}

/** 索引と印から、AI に渡さない ID の集合をまとめて作る */
export type ExcludedSets = {
  noteIds: Set<string>;
  mediaIds: Set<string>;
  /** 外れている素材・メモを指す派生元の ID（`pdf:<fileId>`・`url:<URL>`・`memo:<id>` など） */
  sourceIds: Set<string>;
};

export function collectExcluded(
  notes: readonly TrustNoteEntry[],
  media: readonly TrustMediaEntry[],
  file: TrustFile | null | undefined,
  memos: readonly TrustMemoEntry[] = [],
): ExcludedSets {
  const mediaIds = collectExcludedMediaIds(media, file, noteFoldersOf(notes));
  const sourceIds = excludedMediaSourceIds(media, mediaIds);
  let noteIds = collectExcludedNoteIds(notes, file, sourceIds);
  if (!file) return { noteIds, mediaIds, sourceIds };
  // メモは外れたノートに従い、ページは外れたメモに従う（ページに付けたメモ → そのメモから作ったページ…）。
  // 外れるメモが増えなくなるまで繰り返す
  const marks = folderMarksOf(file);
  let grew = true;
  while (grew) {
    grew = false;
    for (const memo of memos) {
      if (typeof memo?.id !== "string" || sourceIds.has(`memo:${memo.id}`)) continue;
      if (!isMemoEntryExcluded(memo, noteIds, mediaIds, marks)) continue;
      sourceIds.add(`memo:${memo.id}`);
      grew = true;
    }
    if (grew) noteIds = collectExcludedNoteIds(notes, file, sourceIds);
  }
  return { noteIds, mediaIds, sourceIds };
}

/** 何も外さない集合（印のファイルが無い・印が無いとき） */
export function noExcluded(): ExcludedSets {
  return { noteIds: new Set(), mediaIds: new Set(), sourceIds: new Set() };
}
