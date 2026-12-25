// ──────────────────────────────────────────────
// 「AI に渡してよいか」をアプリの各所から同期で聞くための窓口。
//
// 判定の規則は trust-resolve.ts（純関数）、印は trust-store.ts。ここはその 2 つと、
// いまのノート・素材の索引を束ねて、「外れている ID の集合」を持つだけ。
//
// 索引は note-app が setAiGateIndexes で差し込む（retriever の setWikiTitleMap などと同じ流儀）。
// 印が変わる・索引が変わると、次に聞かれたときに集合を作り直す。
//
// 検索（⌘K・一覧）はここを見ない。「参照しない」は AI に渡さないだけで、
// 利用者が探す・開くことは今まで通りにする。
// ──────────────────────────────────────────────

import { useSyncExternalStore } from "react";
import { ensureTrustFile, getTrustFileSnapshot, isTrustFileLoaded, subscribeTrustFile } from "./trust-store";
import {
  collectExcluded,
  collectTrashedSharedIds,
  folderMarksOf,
  noExcluded,
  noteFoldersOf,
  resolveItemTrust,
  resolveNoteTrust,
  resolveVersionedMediaTrust,
  type ExcludedSets,
  type TrustMediaEntry,
  type TrustMemoEntry,
  type TrustNoteEntry,
  type TrustNoteFolders,
} from "./trust-resolve";
import type { ResolvedTrust, SourceTrust, TrustMarks } from "./trust";
import { linkedVersionsOf } from "../asset-browser/material-versions";
import { isTrustFileEmpty } from "./trust-file-format";
import { collectMentionTitles, maskExcludedMentions, maskRawCitations, type MentionTitles } from "./mention-mask";
import { ownGet } from "../../lib/own-table";

let notes: readonly TrustNoteEntry[] = [];
let media: readonly TrustMediaEntry[] = [];
let memos: readonly TrustMemoEntry[] = [];
// 索引が差し込まれたか。差し込まれる前は、フォルダ由来・派生由来の除外が判定できない
let notesInjected = false;
let mediaInjected = false;
let memosInjected = false;

/** 索引を待つ上限。超えたら送らずに例外（呼び出し側を永久に待たせない） */
export const INDEX_WAIT_TIMEOUT_MS = 60_000;
let cached: ExcludedSets | null = null;
/** 印で外れた写しの id（ゴミ箱の分は含まない）。cached と一緒に作り直す */
let cachedMarkedSharedIds: Set<string> | null = null;
let cachedLookup: { marks: TrustMarks; noteFolders: TrustNoteFolders } | null = null;
let cachedSourceCount: number | null = null;
let cachedMentionTitles: MentionTitles | null = null;
const listeners = new Set<() => void>();

function invalidate(): void {
  cached = null;
  cachedMarkedSharedIds = null;
  cachedLookup = null;
  cachedSourceCount = null;
  cachedMentionTitles = null;
  for (const listener of listeners) listener();
}

// 印が変わったら作り直す（モジュールの読み込み時に 1 回だけ購読する）
subscribeTrustFile(invalidate);

/**
 * いまの索引を差し込む。notes はゴミ箱・アーカイブも含む生の索引でよい
 *（外れたノートだけから作ったナレッジを見分けるのに、アーカイブ済みの元も要るため）。
 * null は「まだ読めていない」、空の配列は「読めて 0 件」。undefined は変えない。
 */
export function setAiGateIndexes(next: {
  notes?: readonly TrustNoteEntry[] | null;
  media?: readonly TrustMediaEntry[] | null;
  memos?: readonly TrustMemoEntry[] | null;
}): void {
  if (next.notes !== undefined) {
    notes = next.notes ?? [];
    notesInjected = next.notes !== null;
  }
  if (next.media !== undefined) {
    media = next.media ?? [];
    mediaInjected = next.media !== null;
  }
  if (next.memos !== undefined) {
    memos = next.memos ?? [];
    memosInjected = next.memos !== null;
  }
  invalidate();
}

/**
 * 差し込まれているノートと素材の索引（ゴミ箱・アーカイブも含む）。どちらかをまだ読めていなければ null。
 * 「この id は手元にあるか」を同期で調べる所（sharing/local-refs.ts）が使う
 */
export function getInjectedIndexes(): { notes: readonly TrustNoteEntry[]; media: readonly TrustMediaEntry[] } | null {
  return notesInjected && mediaInjected ? { notes, media } : null;
}

/** 印があるのに索引がまだ揃っていない（このあいだは「送らない」側に倒す） */
function isIndexPending(): boolean {
  if (notesInjected && mediaInjected && memosInjected) return false;
  return isTrustFileLoaded() && !isTrustFileEmpty(getTrustFileSnapshot());
}

/** 判定できる状態か（印を読み終え、印があるなら索引も差し込まれている） */
export function isAiGateReady(): boolean {
  return isTrustFileLoaded() && !isIndexPending();
}

/** どの ID を聞かれても「外れている」と答える集合（判定できないあいだの答え。件数は 0 のまま） */
class BlockedSet extends Set<string> {
  has(_id: string): boolean {
    return true;
  }
}

function waitForIndexes(): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      listeners.delete(check);
    };
    const check = () => {
      if (isIndexPending()) return;
      done();
      // 画面側の作り直し（題の一覧など）が先に済むよう、1 拍おいて進める
      setTimeout(resolve, 0);
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error("AI handling marks: the note index is not ready"));
    }, INDEX_WAIT_TIMEOUT_MS);
    listeners.add(check);
  });
}

/**
 * AI に渡さない ID の集合（同期）。判定できないあいだ（印が未読込・読めない・索引が未着）は、
 * どの ID も「外れている」と答える。送る前は ensureAiGate を待つこと
 */
export function getAiExcluded(): ExcludedSets {
  if (cached) return cached;
  if (!isAiGateReady()) {
    cached = { noteIds: new BlockedSet(), mediaIds: new BlockedSet(), sourceIds: new BlockedSet(), sharedIds: new BlockedSet() };
    cachedMarkedSharedIds = cached.sharedIds;
    return cached;
  }
  const file = getTrustFileSnapshot();
  cached = isTrustFileEmpty(file) ? noExcluded() : collectExcluded(notes, media, file, memos);
  // 印で外れた写しを控えてから、ゴミ箱の写しを足す
  cachedMarkedSharedIds = new Set(cached.sharedIds);
  // ゴミ箱の写しは印の有無と関係なく外す（規則 7）
  for (const id of collectTrashedSharedIds(notes, media)) cached.sharedIds.add(id);
  return cached;
}

/**
 * 印を読み終えてから、AI に渡さない ID の集合を返す。
 * AI に資料を送る処理の入口で待つ。印を読めなかったら例外
 *（空として進めると、「参照しない」の資料が AI に渡る）。
 */
export async function ensureAiGate(): Promise<ExcludedSets> {
  // 索引を待つあいだに印が捨てられる（サインアウト・保存先の切り替え）ことがあるので、
  // 待ったあとに確かめ直し、違っていれば読み直す
  for (;;) {
    await ensureTrustFile();
    if (isIndexPending()) await waitForIndexes();
    if (isAiGateReady()) return getAiExcluded();
  }
}

/** そのノート（ナレッジのページを含む）が外れているか */
export function isNoteExcludedFromAi(noteId: string): boolean {
  return getAiExcluded().noteIds.has(noteId);
}

/**
 * 開いているノートが外れているか。まだ保存されていない新規ノート（noteId なし）は、
 * 入っているフォルダに「参照しない」が効いているかで決める
 */
export function isNoteOrDraftExcludedFromAi(noteId: string | null | undefined, folders: readonly string[]): boolean {
  if (noteId) return isNoteExcludedFromAi(noteId);
  if (!isAiGateReady()) return true;
  return resolveItemTrust(undefined, folders, folderMarksOf(getTrustFileSnapshot()))?.trust === "excluded";
}

/** その素材が外れているか */
export function isMediaExcludedFromAi(fileId: string): boolean {
  return getAiExcluded().mediaIds.has(fileId);
}

/** そのメモが外れているか（メモは付け先に従う。trust-resolve.ts の規則 5） */
export function isMemoExcludedFromAi(memoId: string): boolean {
  return isExcludedFromAi(`memo:${memoId}`);
}

/**
 * 共有の写し（共有エントリ id）が外れているか。元になった手元のノート・素材の印とゴミ箱に従う。
 * 他の人の写し・手元に元が無い写しは外れない（trust-resolve.ts の規則 6・7）
 */
export function isSharedEntryExcludedFromAi(sharedEntryId: string): boolean {
  return getAiExcluded().sharedIds.has(sharedEntryId);
}

/**
 * 共有の写しの元（手元のノート・素材）が「参照しない」か。ゴミ箱は見ない。
 * 利用者が自分で開いた写しの横のチャットは、こちらで決める。ゴミ箱の写しは、AI が自分で探す・読む経路
 *（isSharedEntryExcludedFromAi）からは外すが、開いて聞くのは、手元のゴミ箱のノートと同じく止めない
 */
export function isSharedEntryMarkedExcluded(sharedEntryId: string): boolean {
  getAiExcluded();
  return cachedMarkedSharedIds?.has(sharedEntryId) ?? true;
}

/**
 * そのノート・素材・メモ（`memo:<id>`）が、いまゴミ箱にあるか（差し込まれた索引で見る）。
 * 順番を待ってから AI に送る処理が、送る直前に聞く（待っている間に捨てた資料を送らない）。
 * 索引に無い id は「ゴミ箱でない」と答える
 */
export function isTrashedNow(id: string): boolean {
  if (id.startsWith("memo:")) {
    const memoId = id.slice("memo:".length);
    return memos.some((m) => m.id === memoId && Boolean(m.deletedAt));
  }
  return (
    notes.some((n) => n.noteId === id && Boolean(n.deletedAt)) ||
    // 素材のゴミ箱は isTrashedMedia（asset-browser/media-index.ts）と同じ条件
    media.some((m) => m.fileId === id && Boolean(m.deletedAt && m.archivedAt))
  );
}

/**
 * ID の種類を問わず、外れた資料を指すか。
 * noteId・素材の fileId・共有の写しの id・派生元の ID（`pdf:<fileId>`・`url:<URL>`・`memo:<id>` など）のどれでも受ける
 *（検索の断片は sourceId に noteId か fileId を持ち、出典は派生元の ID を持つため）。
 */
export function isExcludedFromAi(id: string): boolean {
  const sets = getAiExcluded();
  return sets.noteIds.has(id) || sets.mediaIds.has(id) || sets.sourceIds.has(id) || sets.sharedIds.has(id);
}

/**
 * ナレッジのページの本文を AI に渡す直前に通す。外れた資料を指す「@題」と生の引用の形を落とす
 *（混在ページの References や文中の引用に、外した資料の題が残っているため）。
 * 人が書いたノートの本文には使わない。
 */
export function maskKnowledgeText(text: string): string {
  if (!hasAiExcluded() || !isAiGateReady()) return text;
  cachedMentionTitles ??= collectMentionTitles(notes, media, getAiExcluded());
  return maskRawCitations(maskExcludedMentions(text, cachedMentionTitles), cachedMentionTitles, isExcludedFromAi);
}

/** 何か 1 つでも外れているか（外すものが無いときに余計な絞り込みをしないため） */
export function hasAiExcluded(): boolean {
  if (!isAiGateReady()) return true;
  const sets = getAiExcluded();
  return sets.noteIds.size > 0 || sets.mediaIds.size > 0;
}

/** 一覧から「参照しない」のページ・ノートを落とす（AI に題や中身を見せる一覧を作るとき） */
export function withoutAiExcluded<T>(items: readonly T[], idOf: (item: T) => string): T[] {
  return items.filter((item) => !isNoteExcludedFromAi(idOf(item)));
}

/**
 * 検索の「除く ID」に、外れている資料を足した集合を返す。
 * 外すものが無ければ渡された集合をそのまま返す（今までと同じ動き）。
 */
export function withAiExcluded(excludeIds: Set<string> | undefined): Set<string> | undefined {
  const sets = getAiExcluded();
  // ゴミ箱の写しは印が 1 つも無くても外れるので、sharedIds も見る
  if (!hasAiExcluded() && sets.sharedIds.size === 0) return excludeIds;
  // 判定できないあいだは、何を聞かれても除く
  if (!isAiGateReady()) return sets.noteIds;
  const merged = new Set<string>(excludeIds);
  for (const id of sets.noteIds) merged.add(id);
  for (const id of sets.mediaIds) merged.add(id);
  for (const id of sets.sharedIds) merged.add(id);
  return merged;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function lookup(): { marks: TrustMarks; noteFolders: TrustNoteFolders } {
  cachedLookup ??= { marks: folderMarksOf(getTrustFileSnapshot()), noteFolders: noteFoldersOf(notes) };
  return cachedLookup;
}

/** 素材の一覧から「参照しない」を落とす（AI に送る素材を選ばせる一覧を作るとき） */
export function withoutAiExcludedMedia<T extends { fileId: string }>(items: readonly T[]): T[] {
  return items.filter((item) => !isMediaExcludedFromAi(item.fileId));
}

/** 素材を AI に送ってよいか、送る直前に確かめる。null なら送ってよい */
export async function mediaAiBlockReason(fileId: string): Promise<"load-failed" | "excluded" | null> {
  try {
    await ensureAiGate();
  } catch {
    return "load-failed";
  }
  return isMediaExcludedFromAi(fileId) ? "excluded" : null;
}

/**
 * ノート・ナレッジ（`wiki:` つきの id も受ける）を AI に渡してよいか、渡す直前に確かめる。null なら渡してよい
 */
export async function noteAiBlockReason(noteId: string): Promise<"load-failed" | "excluded" | null> {
  try {
    await ensureAiGate();
  } catch {
    return "load-failed";
  }
  return isNoteExcludedFromAi(noteId.replace(/^wiki:/, "")) ? "excluded" : null;
}

/**
 * 派生元の資料が外れているかを、送る直前に聞く（順番待ちや処理の途中で付いた印も効くように）。
 * 印を読めなければ「外れている」と答える
 */
export async function isSourceExcludedNow(id: string): Promise<boolean> {
  await ensureAiGate().catch(() => undefined);
  return isExcludedFromAi(id);
}

/** 一覧の行に出す印（ノート）。自身の印 → フォルダの印の順。印なしは null */
export function noteTrustForDisplay(entry: TrustNoteEntry): ResolvedTrust | null {
  return resolveNoteTrust(entry, getTrustFileSnapshot(), lookup().marks);
}

/**
 * 一覧の行に出す印（素材）。フォルダは、自分に付けたものと使われているノートのフォルダ。
 * つながっている版の「参照しない」も出す（AI に渡るかどうかと同じ答えにする）
 */
export function mediaTrustForDisplay(entry: TrustMediaEntry): ResolvedTrust | null {
  const { marks, noteFolders } = lookup();
  return resolveVersionedMediaTrust(entry, linkedVersionsOf(media).get(entry.fileId), getTrustFileSnapshot(), marks, noteFolders);
}

/**
 * 素材に直接付いている印（フォルダから効いている分は数えない）。
 * 版は一覧で 1 つの素材に見えるので、どれかの版に「参照しない」が付いていれば「参照しない」と答える。
 * ほかの版のフォルダから「参照しない」が効いているあいだは、自分の「信頼できる」は効いていないので数えない
 */
export function directMediaTrust(fileId: string): SourceTrust | null {
  const marks = getTrustFileSnapshot().media;
  const own = ownGet(marks, fileId) ?? null;
  const versions = linkedVersionsOf(media).get(fileId);
  if (!versions) return own;
  if (versions.some((v) => ownGet(marks, v.fileId) === "excluded")) return "excluded";
  const self = versions.find((v) => v.fileId === fileId);
  return own && self && mediaTrustForDisplay(self)?.trust !== own ? null : own;
}

/** 素材の id に、つながっている版の id を足す（一覧の 1 行に付けた印を、すべての版に付けるため） */
export function withLinkedMediaVersions(fileIds: readonly string[]): string[] {
  const linked = linkedVersionsOf(media);
  const out = new Set(fileIds);
  for (const id of fileIds) for (const v of linked.get(id) ?? []) out.add(v.fileId);
  return [...out];
}

/**
 * 外れている資料の件数（利用者に見せる数）。ノートと素材だけを数え、
 * そこから作られて一緒に外れたナレッジのページは数えない（利用者が印を付けたものの数に近づける）。
 * 素材の版は、一覧と同じくまとめて 1 件と数える。
 */
export function getAiExcludedSourceCount(): number {
  if (cachedSourceCount !== null) return cachedSourceCount;
  const sets = getAiExcluded();
  const linked = linkedVersionsOf(media);
  let count = new Set([...sets.mediaIds].map((id) => linked.get(id) ?? id)).size;
  if (sets.noteIds.size > 0) {
    const knowledge = new Set(notes.filter((n) => Boolean(n.wikiKind) || n.source === "ai").map((n) => n.noteId));
    for (const id of sets.noteIds) if (!knowledge.has(id)) count += 1;
  }
  cachedSourceCount = count;
  return count;
}

/**
 * 回答の出典（`note:<id>`・`asset:<fileId>`・ナレッジの id）が「信頼できる」の資料か。
 * 出典のボタンに印を出すために使う。
 */
export function isSourceRefTrusted(ref: string): boolean {
  if (ref.startsWith("shared:")) return false;
  if (ref.startsWith("asset:")) {
    const fileId = ref.slice("asset:".length);
    const entry = media.find((m) => m.fileId === fileId);
    return (entry ? mediaTrustForDisplay(entry) : null)?.trust === "trusted" || ownGet(getTrustFileSnapshot().media, fileId) === "trusted";
  }
  const noteId = ref.startsWith("note:") ? ref.slice("note:".length) : ref;
  const entry = notes.find((n) => n.noteId === noteId);
  return (entry ? noteTrustForDisplay(entry) : null)?.trust === "trusted" || ownGet(getTrustFileSnapshot().notes, noteId) === "trusted";
}

/** 検索や道具の sourceId（接頭辞なしの noteId・ナレッジの id・素材の fileId）が「信頼できる」の資料か */
export function isSourceIdTrusted(id: string): boolean {
  return isSourceRefTrusted(id) || isSourceRefTrusted(`asset:${id}`);
}

/** 「信頼できる」の印が 1 つでもあるか（印の使い方を AI に伝えるかどうかを決める） */
export function hasTrustedMarks(): boolean {
  const file = getTrustFileSnapshot();
  return [file.folders, file.notes, file.media].some((marks) => Object.values(marks).includes("trusted"));
}

/** 外れている ID の集合を購読する React フック */
export function useAiExcluded(): ExcludedSets {
  return useSyncExternalStore(subscribe, getAiExcluded, getAiExcluded);
}

/**
 * 判定できる状態になったか（React フック）。
 * 人の操作を待たずに AI へ送る処理（自動の出典照合など）は、これが true になるまで動かさない
 * — 読み終える前は getAiExcluded が空で、外したはずの資料を送ってしまう。
 */
export function useAiGateReady(): boolean {
  // 印の変化は invalidate 経由でも届くので、こちらの購読で索引の注入も拾える
  return useSyncExternalStore(subscribe, isAiGateReady, isAiGateReady);
}

/** テスト用: 索引と集合を空に戻す */
export function __resetAiGateForTest(): void {
  notes = [];
  media = [];
  memos = [];
  notesInjected = false;
  mediaInjected = false;
  memosInjected = false;
  invalidate();
}
