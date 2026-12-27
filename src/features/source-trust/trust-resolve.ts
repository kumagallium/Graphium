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
//   3''. 素材の版（revisionOf でつながった素材）は 1 つの素材として扱う。どれか 1 つの版に
//      「参照しない」が効いていれば、ほかの版も外す。一覧には最新の版だけが出るので、
//      前の版に付けた印が、新しい版を取り込んだときに黙って消えたり、
//      最新の版に付けた印が、ノートの指す前の版に効かなかったりしないようにするため。
//      「信頼できる」はほかの版へ広げない（MCP の AI も新しい版を置けるので、持ち主が見ていない版まで
//      信頼できる資料になってしまう）
//   4. ナレッジのページ（知見・トピックなど AI が作ったもの）は、フォルダの印を見ない。
//      自身の印か、**元にした資料がすべて「参照しない」**のときに外れる
//      — 元の一部だけが「参照しない」のページは残る（外すとトピックが丸ごと使えなくなる）。
//        そのページに、外した資料から来た文が残りうる点は、利用者に見える所に書くこと
//   5. メモは印を直接持たず、付け先に従う。付け先のノート・引用元の素材・メモ自身のフォルダの
//      紙の読み取りで作ったメモは、元の写真も見る。
//      どれか 1 つでも「参照しない」なら、そのメモも「参照しない」。付け先が無い・見つからないメモは外さない
//   6. 共有の写しは、元になった手元のノート・素材が「参照しない」なら「参照しない」
//      （ノートは索引の sharedEntryId、素材は sharedRef.id でつながるあいだ）。
//      手元に元が無い写し（完全に消した・他の人のもの）には効かない
//   7. ゴミ箱のノート・素材の写しは、印が無くても AI に渡さない（規則 6 と同じつながりで判定する）

import { resolveFolderTrust, trustKey, type ResolvedTrust, type SourceTrust, type TrustMarks } from "./trust";
import type { TrustFile } from "./trust-file-format";
import { linkedVersionsOf } from "../asset-browser/material-versions";
import { ownGet } from "../../lib/own-table";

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
  /** どの素材の新しい版か（規則 3''） */
  revisionOf?: string;
  url?: string;
  /** 題（ナレッジの本文から「@題」を落とすのに使う。判定には使わない） */
  name?: string;
  /** この素材を共有した写し（規則 6） */
  sharedRef?: { id?: string };
  /** ゴミ箱の判定用（collectTrashedSharedIds）。両方ある素材がゴミ箱 */
  deletedAt?: string;
  archivedAt?: string;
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
    // 引数への展開は件数が多いと例外になるので 1 件ずつ足す
    for (const usage of entry.usedIn ?? []) {
      for (const folder of noteFolders.get(usage.noteId) ?? []) out.push(folder);
    }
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
  /** このノートを共有した写しの id（規則 6） */
  sharedEntryId?: string;
  /** このノートからつながるノート（sharing/local-refs.ts が前の複製を探すのに使う。判定には使わない） */
  outgoingLinks?: readonly { targetNoteId: string }[];
  /** ゴミ箱に入れた日時（collectTrashedSharedIds） */
  deletedAt?: string;
};

/** 素材 1 件に効いている印（ほかの版は見ない。版も見るのは resolveVersionedMediaTrust） */
export function resolveMediaTrust(
  entry: TrustMediaEntry,
  file: TrustFile | null | undefined,
  marks = folderMarksOf(file),
  noteFolders?: TrustNoteFolders,
): ResolvedTrust | null {
  if (!file) return null;
  return resolveItemTrust(ownGet(file.media, entry.fileId)!, mediaFoldersOf(entry, noteFolders), marks);
}

/**
 * 素材 1 件に効いている印（規則 3''。つながっている版の「参照しない」も効く）。
 * versions は linkedVersionsOf の値。ほかの版から効いているときの inherited は、
 * その版でフォルダの印が効いているなら true、版に直接付いた印なら false
 */
export function resolveVersionedMediaTrust(
  entry: TrustMediaEntry,
  versions: readonly TrustMediaEntry[] | undefined,
  file: TrustFile | null | undefined,
  marks = folderMarksOf(file),
  noteFolders?: TrustNoteFolders,
): ResolvedTrust | null {
  const self = resolveMediaTrust(entry, file, marks, noteFolders);
  if (!versions) return self;
  let excluded = self?.trust === "excluded" ? self : null;
  for (const version of versions) {
    if (excluded && !excluded.inherited) break;
    const other = resolveMediaTrust(version, file, marks, noteFolders);
    if (other?.trust === "excluded" && (!excluded || !other.inherited)) excluded = other;
  }
  return excluded ?? self;
}

/** AI が作ったナレッジのページか（フォルダの印を見ず、元の資料の外れ方に従う。規則 4） */
export function isKnowledgePage(entry: TrustNoteEntry): boolean {
  return Boolean(entry.wikiKind) || entry.source === "ai";
}

/** ノート 1 件に効いている印（ナレッジのページはフォルダの印を見ない。派生での除外はここでは見ない） */
export function resolveNoteTrust(entry: TrustNoteEntry, file: TrustFile | null | undefined, marks = folderMarksOf(file)): ResolvedTrust | null {
  if (!file) return null;
  return resolveItemTrust(ownGet(file.notes, entry.noteId)!, isKnowledgePage(entry) ? undefined : entry.noteContexts, marks);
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
  if (out.size === 0) return out;
  // 版のどれかが外れていれば、つながっている版もすべて外す（規則 3''）
  const done = new Set<readonly TrustMediaEntry[]>();
  for (const versions of linkedVersionsOf(media).values()) {
    if (done.has(versions)) continue;
    done.add(versions);
    if (!versions.some((v) => out.has(v.fileId))) continue;
    for (const v of versions) out.add(v.fileId);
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
      if (ownGet(file.notes, page.noteId) === "trusted") continue;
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
  /** ゴミ箱に入れた日時（ai-gate の isTrashedNow が見る。印の判定には使わない） */
  deletedAt?: string;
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
  /** 外れているノート・素材の共有の写しの id（規則 6） */
  sharedIds: Set<string>;
};

/** 外れたノート・素材の写しの id を集める（索引は外で書き換えられうるので、文字列だけを拾う） */
function collectSharedIds(
  notes: readonly TrustNoteEntry[],
  noteIds: ReadonlySet<string>,
  media: readonly TrustMediaEntry[],
  mediaIds: ReadonlySet<string>,
): Set<string> {
  const out = new Set<string>();
  const add = (id: unknown) => {
    if (typeof id === "string" && id) out.add(id);
  };
  for (const n of notes) if (noteIds.has(n.noteId)) add(n.sharedEntryId);
  for (const m of media) if (mediaIds.has(m.fileId)) add(m.sharedRef?.id);
  return out;
}

/**
 * ゴミ箱のノート・素材の写しの id（規則 7）。印が無くても効くので、印の集合とは別に集める。
 * 同じ写しにつながる、ゴミ箱でないノート・素材が残っていれば外さない（複製の片方を捨てた場合）
 */
export function collectTrashedSharedIds(
  notes: readonly TrustNoteEntry[],
  media: readonly TrustMediaEntry[],
): Set<string> {
  const trashed = new Set<string>();
  const live = new Set<string>();
  const add = (id: unknown, isTrashed: boolean) => {
    if (typeof id === "string" && id) (isTrashed ? trashed : live).add(id);
  };
  for (const n of notes) add(n.sharedEntryId, Boolean(n.deletedAt));
  // 素材のゴミ箱は isTrashedMedia（asset-browser/media-index.ts）と同じ条件
  for (const m of media) add(m.sharedRef?.id, Boolean(m.deletedAt && m.archivedAt));
  for (const id of live) trashed.delete(id);
  return trashed;
}

export function collectExcluded(
  notes: readonly TrustNoteEntry[],
  media: readonly TrustMediaEntry[],
  file: TrustFile | null | undefined,
  memos: readonly TrustMemoEntry[] = [],
): ExcludedSets {
  const mediaIds = collectExcludedMediaIds(media, file, noteFoldersOf(notes));
  const sourceIds = excludedMediaSourceIds(media, mediaIds);
  let noteIds = collectExcludedNoteIds(notes, file, sourceIds);
  if (!file) return { noteIds, mediaIds, sourceIds, sharedIds: new Set() };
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
  return { noteIds, mediaIds, sourceIds, sharedIds: collectSharedIds(notes, noteIds, media, mediaIds) };
}

/** 何も外さない集合（印のファイルが無い・印が無いとき） */
export function noExcluded(): ExcludedSets {
  return { noteIds: new Set(), mediaIds: new Set(), sourceIds: new Set(), sharedIds: new Set() };
}
