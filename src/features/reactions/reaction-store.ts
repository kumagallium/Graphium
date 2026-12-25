// リアクション（自分ごとのリアクション）の記録。
//
// 設計判断:
// - 文書・インデックス・メモの型には持たない。appData のキー `reactions` に 1 つの JSON で持つ
//   （リアクションは「自分が付けたもの」で、ノートや索引の中身ではない。索引の版も上げずに済む）。
// - 対象は接頭辞つきの文字列（"memo:<captureId>" / "wiki:<noteId>"）。将来 "note:" "asset:" を足せる。
// - 種類は独立した 2 つ（spark / convinced）。両方付けられ、付け外しは 1 種類ずつ。
// - 読み込みは寛容に（無い・壊れている・形が違う → 空）。ただし読み込みが「例外」で失敗したときは、
//   空として上書き保存しない。既存の記録を消さないため、書き込みの直前に必ず読み直し、
//   読めたときだけ 1 件を反映して書く（他の端末が書いたリアクションも消さない）。
// - 書き込みは直列化する（連打しても頼んだ順に書く）。
// - 画面へは useSyncExternalStore で配る。付けた直後は楽観的に反映し、保存に失敗したら元に戻す。

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import type { ReactionValue } from "./ReactionButtons";
import { ownGet, ownSet } from "../../lib/own-table";

export const REACTIONS_APP_DATA_KEY = "reactions";
/** 履歴の上限。超えたら古いものから落とす */
export const REACTION_LOG_LIMIT = 5000;

/** "memo:<captureId>" | "wiki:<noteId>"（将来 "note:" "asset:" を足せる） */
export type ReactionTarget = string;

/** 付いているリアクション 1 件。via = どこで付けたか（"list" 一覧 / "peek" ピーク / "chat" チャットの引用 など）。省略可 */
export type ReactionRecord = { at: string; via?: string };

/** on = 付けた(true) / 外した(false) */
export type ReactionLogEntry = { target: ReactionTarget; reaction: ReactionValue; on: boolean; at: string; via?: string };

export type ReactionFile = {
  version: 1;
  updatedAt: string;
  // 今付いているリアクション。対象ごとに、付いている種類だけがキーになる。何も付いていない対象はキーごと消す
  reactions: Record<ReactionTarget, Partial<Record<ReactionValue, ReactionRecord>>>;
  // 付けた・外した履歴。古い順。上限 5000
  log: ReactionLogEntry[];
};

/** 何も付いていない状態（参照が変わらない空。絞り込みをしていないときの依存に使う） */
export const NO_REACTIONS: Readonly<Record<ReactionTarget, readonly ReactionValue[]>> = Object.freeze({});

/** 何も付いていない対象の値（参照が変わらない空） */
const NONE: readonly ReactionValue[] = Object.freeze([]);

// 並びは、たどる順（納得してから、ワクワクする）
export const REACTION_VALUES: readonly ReactionValue[] = ["convinced", "spark"];

export function reactionTargetForMemo(captureId: string): ReactionTarget {
  return `memo:${captureId}`;
}

export function reactionTargetForWiki(noteId: string): ReactionTarget {
  return `wiki:${noteId}`;
}

export function createEmptyReactionFile(): ReactionFile {
  return { version: 1, updatedAt: new Date().toISOString(), reactions: {}, log: [] };
}

function isReactionValue(v: unknown): v is ReactionValue {
  return v === "spark" || v === "convinced";
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 寛容な読み取り。形の違うものは空として扱い、知らない種類や壊れた項目は捨てる */
export function parseReactionFile(raw: unknown): ReactionFile {
  const empty = createEmptyReactionFile();
  if (!isRecord(raw) || raw.version !== 1) return empty;
  const reactions: ReactionFile["reactions"] = {};
  if (isRecord(raw.reactions)) {
    for (const [target, kinds] of Object.entries(raw.reactions)) {
      if (!isRecord(kinds)) continue;
      const entry: Partial<Record<ReactionValue, ReactionRecord>> = {};
      for (const [kind, v] of Object.entries(kinds)) {
        if (!isReactionValue(kind) || !isRecord(v) || typeof v.at !== "string") continue;
        entry[kind] = { at: v.at, ...(typeof v.via === "string" ? { via: v.via } : {}) };
      }
      if (Object.keys(entry).length > 0) ownSet(reactions, target, entry);
    }
  }
  const log: ReactionLogEntry[] = [];
  if (Array.isArray(raw.log)) {
    for (const e of raw.log) {
      if (!isRecord(e) || typeof e.target !== "string" || typeof e.at !== "string") continue;
      if (!isReactionValue(e.reaction) || typeof e.on !== "boolean") continue;
      log.push({ target: e.target, reaction: e.reaction, on: e.on, at: e.at, ...(typeof e.via === "string" ? { via: e.via } : {}) });
    }
  }
  return {
    version: 1,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : empty.updatedAt,
    reactions,
    log: log.length > REACTION_LOG_LIMIT ? log.slice(log.length - REACTION_LOG_LIMIT) : log,
  };
}

/** 1 種類の付け外しを反映した新しいファイルを返す（元は変えない）。変化が無ければ同じ参照を返す */
export function applyReaction(
  file: ReactionFile,
  target: ReactionTarget,
  reaction: ReactionValue,
  on: boolean,
  at: string,
  via?: string,
): ReactionFile {
  const current = ownGet(file.reactions, target)?.[reaction] !== undefined;
  if (current === on) return file;
  const reactions = { ...file.reactions };
  const entry = { ...ownGet(reactions, target)! };
  if (on) {
    entry[reaction] = { at, ...(via ? { via } : {}) };
    ownSet(reactions, target, entry);
  } else {
    delete entry[reaction];
    // 何も付いていない対象はキーごと消す
    if (Object.keys(entry).length === 0) delete reactions[target];
    else ownSet(reactions, target, entry);
  }
  let log = [...file.log, { target, reaction, on, at, ...(via ? { via } : {}) }];
  if (log.length > REACTION_LOG_LIMIT) log = log.slice(log.length - REACTION_LOG_LIMIT);
  return { version: 1, updatedAt: at, reactions, log };
}

/** 絞り込み用の純粋関数。選ばれたものが無ければ全件、あれば選んだ種類のどれかが付いているものだけ（OR） */
export function filterByReactions<T>(
  items: readonly T[],
  getTarget: (item: T) => ReactionTarget,
  reactions: Readonly<Record<ReactionTarget, readonly ReactionValue[]>>,
  selected: readonly string[],
): T[] {
  if (selected.length === 0) return items as T[];
  const set = new Set(selected);
  return items.filter((item) => (ownGet(reactions, getTarget(item)) ?? NONE).some((r) => set.has(r)));
}

// ── 保存先 ──

export type ReactionProvider = Pick<StorageProvider, "readAppData" | "writeAppData" | "listAppDataKeys">;

let providerOverride: ReactionProvider | null = null;

/** テスト・Storybook 用。null で既定（アクティブな保存先）に戻す */
export function __setReactionProviderForTest(provider: ReactionProvider | null): void {
  providerOverride = provider;
  resetReactionsForTest();
}

type ReadyProvider = Required<Pick<ReactionProvider, "readAppData" | "writeAppData">> & Pick<ReactionProvider, "listAppDataKeys">;

function resolveProvider(): ReadyProvider | null {
  let p: ReactionProvider | null = providerOverride;
  if (!p) {
    try {
      p = getActiveProvider();
    } catch {
      return null; // 起動直後・Storybook など保存先が無いとき
    }
  }
  if (typeof p.readAppData !== "function" || typeof p.writeAppData !== "function") return null;
  return p as ReadyProvider;
}

/** リアクションを付けられる保存先か（ボタンを出すかの判断に使う） */
export function reactionsAvailable(): boolean {
  return resolveProvider() !== null;
}

// ── 状態 ──

/** 付ける(on = true) / 外す(on = false) の楽観反映 1 件 */
type Pending = { id: number; target: ReactionTarget; reaction: ReactionValue; on: boolean };

let base: ReactionFile = createEmptyReactionFile();
let pending: Pending[] = [];
let pendingSeq = 0;
/**
 * 画面に配る値。useSyncExternalStore の getSnapshot は参照が安定している必要があるので、
 * recompute のときに作り、中身が変わらない対象は前の参照を使い回す。
 */
let snapshot: Record<ReactionTarget, readonly ReactionValue[]> = {};
let loadedFor: ReadyProvider | null = null;
let loadPromise: Promise<void> | null = null;
let generation = 0;
let writeChain: Promise<void> = Promise.resolve();
/** 書き込みが済むたびに進む番号。読み込みが、あとから済んだ書き込みを古い中身で戻さないために見る */
let writeEpoch = 0;
const listeners = new Set<() => void>();

function sameValues(a: readonly ReactionValue[], b: readonly ReactionValue[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function recompute(): void {
  // 対象ごとの付いている種類（base + 楽観反映）
  const sets = new Map<ReactionTarget, Set<ReactionValue>>();
  for (const [target, kinds] of Object.entries(base.reactions)) {
    sets.set(target, new Set(REACTION_VALUES.filter((r) => kinds[r] !== undefined)));
  }
  for (const p of pending) {
    const s = sets.get(p.target) ?? new Set<ReactionValue>();
    if (p.on) s.add(p.reaction);
    else s.delete(p.reaction);
    sets.set(p.target, s);
  }
  const out: Record<ReactionTarget, readonly ReactionValue[]> = {};
  let changed = false;
  for (const [target, s] of sets) {
    if (s.size === 0) continue;
    const next = REACTION_VALUES.filter((r) => s.has(r));
    const prev = ownGet(snapshot, target)!;
    if (prev && sameValues(prev, next)) ownSet(out, target, prev);
    else {
      ownSet(out, target, next);
      changed = true;
    }
  }
  if (Object.keys(out).length !== Object.keys(snapshot).length) changed = true;
  // 何も変わっていなければ全体の参照も保つ（購読側の再計算を避ける）
  if (changed) snapshot = out;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 読み込み状態とリアクションをまっさらに戻す（テスト・保存先の切り替え用） */
export function resetReactionsForTest(): void {
  generation++;
  base = createEmptyReactionFile();
  pending = [];
  snapshot = {};
  loadedFor = null;
  loadPromise = null;
  writeChain = Promise.resolve();
  for (const l of listeners) l();
}

/** null が返ったときに読み直すまでの待ち時間 */
const NULL_REREAD_DELAY_MS = 150;

function hasRecords(file: ReactionFile): boolean {
  return file.log.length > 0 || Object.keys(file.reactions).length > 0;
}

type ReadResult = { state: "ok"; raw: unknown } | { state: "absent" } | { state: "unreadable" };

/**
 * 記録を読む。保存先は読み込みの失敗（I/O の一時失敗・壊れた JSON）も null で返す（例外にしない）ので、
 * null だけでは「まだ無い」と区別できない。キーの一覧で在るかを確かめ、在るのに読めないなら
 * unreadable とする（空として扱って 1 件だけのファイルで既存を消さないため）。
 * 一覧を持たない保存先では、読み込み済みのリアクションがあるのに null なら少し待って読み直し、それでも null なら unreadable。
 */
async function readReactions(provider: ReadyProvider): Promise<ReadResult> {
  const raw = await provider.readAppData(REACTIONS_APP_DATA_KEY);
  if (raw !== null && raw !== undefined) return { state: "ok", raw };
  if (typeof provider.listAppDataKeys === "function") {
    const keys = await provider.listAppDataKeys(REACTIONS_APP_DATA_KEY);
    return keys.includes(REACTIONS_APP_DATA_KEY) ? { state: "unreadable" } : { state: "absent" };
  }
  if (!hasRecords(base)) return { state: "absent" };
  await new Promise((r) => setTimeout(r, NULL_REREAD_DELAY_MS));
  const again = await provider.readAppData(REACTIONS_APP_DATA_KEY);
  return again !== null && again !== undefined ? { state: "ok", raw: again } : { state: "unreadable" };
}

/**
 * 初回の読み込み。複数回呼んでも 1 回だけ読む。保存先が切り替わっていたら読み直す。
 * 読み込みに失敗しても例外にしない（画面を落とさない。リアクションは空のまま。次に呼ばれたときに読み直す。
 * 書き込みは直前に読み直すので既存は消えない）。
 */
export function ensureReactionsLoaded(): Promise<void> {
  const provider = resolveProvider();
  if (!provider) return Promise.resolve();
  if (loadedFor && loadedFor !== provider) resetReactionsForTest();
  if (loadPromise) return loadPromise;
  loadedFor = provider;
  const gen = generation;
  const epoch = writeEpoch;
  loadPromise = (async () => {
    try {
      const res = await readReactions(provider);
      if (gen !== generation) return;
      if (res.state === "unreadable") throw new Error("リアクションの記録を読めませんでした");
      // 読んでいる間に書き込みが済んでいたら、そちらが新しい（古い中身で戻さない）
      if (epoch !== writeEpoch) return;
      base = res.state === "ok" ? parseReactionFile(res.raw) : createEmptyReactionFile();
      recompute();
    } catch (err) {
      console.warn("リアクションの読み込みに失敗:", err);
      // 次に呼ばれたときに読み直せるようにする
      if (gen === generation) loadPromise = null;
    }
  })();
  return loadPromise;
}

/** 1 種類のリアクションを付ける(on = true)・外す(on = false)。直後に画面へ反映し、保存に失敗したら戻す。保存の成否を返す */
export function setReaction(target: ReactionTarget, reaction: ReactionValue, on: boolean, via?: string): Promise<boolean> {
  const provider = resolveProvider();
  if (!provider) return Promise.resolve(false);
  const gen = generation;
  // 時刻は押した時点（保存の順番待ちで遅れた時刻を記録しない）
  const at = new Date().toISOString();
  const item: Pending = { id: ++pendingSeq, target, reaction, on };
  pending = [...pending, item];
  recompute();

  const run = writeChain.then(async (): Promise<boolean> => {
    try {
      // 最新を読み直す。読めなかったら書かない（既存の記録を空で上書きしない）
      const res = await readReactions(provider);
      if (res.state === "unreadable") throw new Error("リアクションの記録を読めなかったため、上書きしません");
      const raw = res.state === "ok" ? res.raw : null;
      if (isRecord(raw) && raw.version !== 1) {
        throw new Error("知らない版のリアクションの記録のため、上書きしません");
      }
      const fresh = parseReactionFile(raw);
      const updated = applyReaction(fresh, target, reaction, on, at, via);
      if (updated !== fresh) await provider.writeAppData(REACTIONS_APP_DATA_KEY, updated);
      if (gen === generation) {
        writeEpoch++;
        base = updated;
        pending = pending.filter((p) => p.id !== item.id);
        recompute();
      }
      return true;
    } catch (err) {
      console.warn("リアクションの保存に失敗:", err);
      if (gen === generation) {
        pending = pending.filter((p) => p.id !== item.id);
        recompute();
      }
      return false;
    }
  });
  // 失敗しても鎖は切らない
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * メモを書く画面で選んだリアクションを、できたメモに付ける（via = "create"）。
 * メモの保存が成功して id が決まった後にだけ呼ぶ。保存に失敗・キャンセルしたときは呼ばない
 */
export function setReactionsOnCreate(captureId: string, reactions: readonly ReactionValue[]): Promise<boolean[]> {
  return Promise.all(reactions.map((r) => setReaction(reactionTargetForMemo(captureId), r, true, "create")));
}

// ── 画面から使う hook ──

/** 全部のリアクション（絞り込み用） */
export function useReactions(): Record<ReactionTarget, readonly ReactionValue[]> {
  useEffect(() => {
    void ensureReactionsLoaded();
  }, []);
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

/** 1 件の対象に付いているリアクションと、1 種類を付け外しする関数 */
export function useReaction(target: ReactionTarget, via?: string): [readonly ReactionValue[], (reaction: ReactionValue) => void] {
  useEffect(() => {
    void ensureReactionsLoaded();
  }, []);
  // 値は recompute で作ったものを返すだけ（参照が安定。無ければ共通の空）
  const value = useSyncExternalStore(
    subscribe,
    () => ownGet(snapshot, target) ?? NONE,
    () => ownGet(snapshot, target) ?? NONE,
  );
  const toggle = useCallback((reaction: ReactionValue) => {
    // 押した時点の表示（楽観反映込み）を見て、付いていれば外し、無ければ付ける
    const on = !(ownGet(snapshot, target) ?? NONE).includes(reaction);
    void setReaction(target, reaction, on, via);
  }, [target, via]);
  return [value, toggle];
}
