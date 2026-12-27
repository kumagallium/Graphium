// メモどうし・メモとノートのつながり（残した組・候補から外した組）の記録。
//
// 設計判断（リアクションの記録 reactions/reaction-store.ts と同じ型）:
// - 文書・インデックス・メモの型には持たない。appData のキー `memo-connections` に 1 つの JSON で持つ。
// - 組は向きを持たない。2 つのメモの id を文字列順に並べて "|" でつないだものをキーにする。
// - ノートは "note:<ノートの id>" と書いて、メモの id と見分ける（組の少なくとも片方はメモ）。
//   前の版のアプリは note: の組を「もう無いメモ」として扱い、書くときも落とさない。
// - 読み込みは寛容に（無い・壊れている・形が違う → 空）。ただし読み込みが「例外」で失敗したときは、
//   空として上書き保存しない。書き込みの直前に必ず読み直し、読めたときだけ 1 件を反映して書く
//   （他の端末が書いたものも消さない）。
// - 書き込みは直列化する（連打しても頼んだ順に書く）。
// - 画面へは useSyncExternalStore で配る。操作の直後は楽観的に反映し、保存に失敗したら元に戻す。

import { useEffect, useSyncExternalStore } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import { ownGet, ownSet } from "../../lib/own-table";

export const MEMO_CONNECTIONS_APP_DATA_KEY = "memo-connections";
/** 履歴の上限。超えたら古いものから落とす */
export const MEMO_CONNECTION_LOG_LIMIT = 5000;

/** 組のキー。2 つのメモの id を文字列順に並べて "|" でつなぐ（向きを持たない） */
export function memoConnectionKey(a: string, b: string): string {
  return a <= b ? `${a}|${b}` : `${b}|${a}`;
}

const NOTE_CONNECTION_PREFIX = "note:";

/** ノートを組の片方として書くときの id。wiki: / skill: の接頭辞は外してそろえる */
export function noteConnectionId(noteId: string): string {
  return `${NOTE_CONNECTION_PREFIX}${noteId.replace(/^(wiki|skill):/, "")}`;
}

/** 組の id がノートなら、そのノートの id。メモなら null */
export function connectedNoteId(id: string): string | null {
  return id.startsWith(NOTE_CONNECTION_PREFIX) ? id.slice(NOTE_CONNECTION_PREFIX.length) : null;
}

/** 候補がどこから来たか。near = 埋め込みの近い順・spread = 埋め込みで散らして拾った相手・ai = AI が選んだ */
export type MemoConnectionOrigin = "near" | "spread" | "ai";

function isOrigin(v: unknown): v is MemoConnectionOrigin {
  return v === "near" || v === "spread" || v === "ai";
}

/** 残した組 1 件。a < b（キーと同じ順）。via = どこで残したか。origin = 残したときの候補の出どころ。どちらも省略可 */
export type MemoConnectionRecord = { a: string; b: string; at: string; note?: string; via?: string; origin?: MemoConnectionOrigin };

export type MemoConnectionAction = "keep" | "remove" | "note" | "dismiss";

export type MemoConnectionLogEntry = { key: string; action: MemoConnectionAction; at: string; via?: string; origin?: MemoConnectionOrigin };

export type MemoConnectionFile = {
  version: 1;
  updatedAt: string;
  // 残した組
  connections: Record<string, MemoConnectionRecord>;
  /** 以前の版の × で候補から外した組。いまは増えないが、読んで候補に出さない・書くときも落とさない */
  dismissed: Record<string, { at: string }>;
  // 履歴。古い順。上限 5000
  log: MemoConnectionLogEntry[];
};

export function createEmptyMemoConnectionFile(): MemoConnectionFile {
  return { version: 1, updatedAt: new Date().toISOString(), connections: {}, dismissed: {}, log: [] };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isAction(v: unknown): v is MemoConnectionAction {
  return v === "keep" || v === "remove" || v === "note" || v === "dismiss";
}

/** 寛容な読み取り。形の違うものは空として扱い、壊れた項目・キーと a/b が合わない項目は捨てる */
export function parseMemoConnectionFile(raw: unknown): MemoConnectionFile {
  const empty = createEmptyMemoConnectionFile();
  if (!isRecord(raw) || raw.version !== 1) return empty;
  const connections: MemoConnectionFile["connections"] = {};
  if (isRecord(raw.connections)) {
    for (const [key, v] of Object.entries(raw.connections)) {
      if (!isRecord(v) || typeof v.a !== "string" || typeof v.b !== "string" || typeof v.at !== "string") continue;
      if (v.a === v.b || v.a > v.b || key !== memoConnectionKey(v.a, v.b)) continue;
      ownSet(connections, key, {
        a: v.a,
        b: v.b,
        at: v.at,
        ...(typeof v.note === "string" && v.note.trim() !== "" ? { note: v.note } : {}),
        ...(typeof v.via === "string" ? { via: v.via } : {}),
        ...(isOrigin(v.origin) ? { origin: v.origin } : {}),
      });
    }
  }
  const dismissed: MemoConnectionFile["dismissed"] = {};
  if (isRecord(raw.dismissed)) {
    for (const [key, v] of Object.entries(raw.dismissed)) {
      if (!isRecord(v) || typeof v.at !== "string") continue;
      ownSet(dismissed, key, { at: v.at });
    }
  }
  const log: MemoConnectionLogEntry[] = [];
  if (Array.isArray(raw.log)) {
    for (const e of raw.log) {
      if (!isRecord(e) || typeof e.key !== "string" || typeof e.at !== "string" || !isAction(e.action)) continue;
      log.push({
        key: e.key,
        action: e.action,
        at: e.at,
        ...(typeof e.via === "string" ? { via: e.via } : {}),
        ...(isOrigin(e.origin) ? { origin: e.origin } : {}),
      });
    }
  }
  return {
    version: 1,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : empty.updatedAt,
    connections,
    dismissed,
    log: log.length > MEMO_CONNECTION_LOG_LIMIT ? log.slice(log.length - MEMO_CONNECTION_LOG_LIMIT) : log,
  };
}

function appendLog(log: MemoConnectionLogEntry[], entry: MemoConnectionLogEntry): MemoConnectionLogEntry[] {
  const next = [...log, entry];
  return next.length > MEMO_CONNECTION_LOG_LIMIT ? next.slice(next.length - MEMO_CONNECTION_LOG_LIMIT) : next;
}

/** 組を残す(on = true)・外す(on = false)。外すと note も消える。変化が無ければ同じ参照を返す（元は変えない） */
export function applyKeep(
  file: MemoConnectionFile,
  a: string,
  b: string,
  on: boolean,
  at: string,
  via?: string,
  origin?: MemoConnectionOrigin,
): MemoConnectionFile {
  if (a === b) return file;
  const key = memoConnectionKey(a, b);
  const current = ownGet(file.connections, key) !== undefined;
  if (current === on) return file;
  const connections = { ...file.connections };
  if (on) {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    ownSet(connections, key, { a: lo, b: hi, at, ...(via ? { via } : {}), ...(origin ? { origin } : {}) });
  } else {
    delete connections[key];
  }
  return {
    ...file,
    updatedAt: at,
    connections,
    log: appendLog(file.log, { key, action: on ? "keep" : "remove", at, ...(via ? { via } : {}), ...(on && origin ? { origin } : {}) }),
  };
}

/** 残っている組にだけ効く。空（trim 後）なら note を消す。値が同じなら同じ参照を返す */
export function applyNote(file: MemoConnectionFile, key: string, note: string, at: string): MemoConnectionFile {
  const rec = ownGet(file.connections, key)!;
  if (!rec) return file;
  const trimmed = note.trim();
  if (trimmed === "") {
    if (rec.note === undefined) return file;
    const { note: _removed, ...rest } = rec;
    return { ...file, updatedAt: at, connections: { ...file.connections, [key]: rest }, log: appendLog(file.log, { key, action: "note", at }) };
  }
  if (rec.note === trimmed) return file;
  return {
    ...file,
    updatedAt: at,
    connections: { ...file.connections, [key]: { ...rec, note: trimmed } },
    log: appendLog(file.log, { key, action: "note", at }),
  };
}

// ── 保存先 ──

export type MemoConnectionProvider = Pick<StorageProvider, "readAppData" | "writeAppData" | "listAppDataKeys">;

let providerOverride: MemoConnectionProvider | null = null;

/** テスト・Storybook 用。null で既定（アクティブな保存先）に戻す */
export function __setMemoConnectionProviderForTest(provider: MemoConnectionProvider | null): void {
  providerOverride = provider;
  __resetMemoConnectionStoreForTest();
}

type ReadyProvider = Required<Pick<MemoConnectionProvider, "readAppData" | "writeAppData">> & Pick<MemoConnectionProvider, "listAppDataKeys">;

function resolveProvider(): ReadyProvider | null {
  let p: MemoConnectionProvider | null = providerOverride;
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

// ── 状態 ──

type Apply = (file: MemoConnectionFile) => MemoConnectionFile;
/** 楽観反映 1 件 */
type Pending = { id: number; apply: Apply };

export type MemoConnectionsView = {
  connections: Readonly<Record<string, MemoConnectionRecord>>;
  dismissed: Readonly<Record<string, { at: string }>>;
};

let base: MemoConnectionFile = createEmptyMemoConnectionFile();
let pending: Pending[] = [];
let pendingSeq = 0;
/** 画面に配る値。getSnapshot の参照を安定させるため、recompute で中身が変わったときだけ作り直す */
let snapshot: MemoConnectionsView = { connections: {}, dismissed: {} };
let loadedFor: ReadyProvider | null = null;
let loadPromise: Promise<void> | null = null;
let generation = 0;
let writeChain: Promise<void> = Promise.resolve();
/** 書き込みが済むたびに進む番号。読み込みが、あとから済んだ書き込みを古い中身で戻さないために見る */
let writeEpoch = 0;
const listeners = new Set<() => void>();

function sameConnection(x: MemoConnectionRecord, y: MemoConnectionRecord): boolean {
  return x.a === y.a && x.b === y.b && x.at === y.at && x.note === y.note && x.via === y.via && x.origin === y.origin;
}

/** 前の値と中身が同じなら前の参照を返す（キーごとにも使い回す） */
function stabilize<T>(prev: Readonly<Record<string, T>>, next: Record<string, T>, same: (x: T, y: T) => boolean): Readonly<Record<string, T>> {
  const out: Record<string, T> = {};
  let changed = Object.keys(prev).length !== Object.keys(next).length;
  for (const [k, v] of Object.entries(next)) {
    const p = ownGet(prev, k)!;
    if (p !== undefined && same(p, v)) ownSet(out, k, p);
    else {
      ownSet(out, k, v);
      changed = true;
    }
  }
  return changed ? out : prev;
}

function recompute(): void {
  const file = pending.reduce((f, p) => p.apply(f), base);
  const connections = stabilize(snapshot.connections, file.connections, sameConnection);
  const dismissed = stabilize(snapshot.dismissed, file.dismissed, (x, y) => x.at === y.at);
  if (connections !== snapshot.connections || dismissed !== snapshot.dismissed) snapshot = { connections, dismissed };
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 読み込み状態と記録をまっさらに戻す（テスト・保存先の切り替え用） */
export function __resetMemoConnectionStoreForTest(): void {
  generation++;
  base = createEmptyMemoConnectionFile();
  pending = [];
  snapshot = { connections: {}, dismissed: {} };
  loadedFor = null;
  loadPromise = null;
  writeChain = Promise.resolve();
  for (const l of listeners) l();
}

/** null が返ったときに読み直すまでの待ち時間 */
const NULL_REREAD_DELAY_MS = 150;

function hasRecords(file: MemoConnectionFile): boolean {
  return file.log.length > 0 || Object.keys(file.connections).length > 0 || Object.keys(file.dismissed).length > 0;
}

type ReadResult = { state: "ok"; raw: unknown } | { state: "absent" } | { state: "unreadable" };

/**
 * 記録を読む。保存先は読み込みの失敗も null で返す（例外にしない）ので、null だけでは「まだ無い」と区別できない。
 * キーの一覧で在るかを確かめ、在るのに読めないなら unreadable とする（1 件だけのファイルで既存を消さないため）。
 * 一覧を持たない保存先では、読み込み済みの記録があるのに null なら少し待って読み直し、それでも null なら unreadable。
 */
async function readFile(provider: ReadyProvider): Promise<ReadResult> {
  const raw = await provider.readAppData(MEMO_CONNECTIONS_APP_DATA_KEY);
  if (raw !== null && raw !== undefined) return { state: "ok", raw };
  if (typeof provider.listAppDataKeys === "function") {
    const keys = await provider.listAppDataKeys(MEMO_CONNECTIONS_APP_DATA_KEY);
    return keys.includes(MEMO_CONNECTIONS_APP_DATA_KEY) ? { state: "unreadable" } : { state: "absent" };
  }
  if (!hasRecords(base)) return { state: "absent" };
  await new Promise((r) => setTimeout(r, NULL_REREAD_DELAY_MS));
  const again = await provider.readAppData(MEMO_CONNECTIONS_APP_DATA_KEY);
  return again !== null && again !== undefined ? { state: "ok", raw: again } : { state: "unreadable" };
}

/**
 * 初回の読み込み。複数回呼んでも 1 回だけ読む。保存先が切り替わっていたら読み直す。
 * 失敗しても例外にしない（画面を落とさない。空のまま。次に呼ばれたときに読み直す）。
 */
export function ensureMemoConnectionsLoaded(): Promise<void> {
  const provider = resolveProvider();
  if (!provider) return Promise.resolve();
  if (loadedFor && loadedFor !== provider) __resetMemoConnectionStoreForTest();
  if (loadPromise) return loadPromise;
  loadedFor = provider;
  const gen = generation;
  const epoch = writeEpoch;
  loadPromise = (async () => {
    try {
      const res = await readFile(provider);
      if (gen !== generation) return;
      if (res.state === "unreadable") throw new Error("メモのつながりの記録を読めませんでした");
      // 読んでいる間に書き込みが済んでいたら、そちらが新しい（古い中身で戻さない）
      if (epoch !== writeEpoch) return;
      base = res.state === "ok" ? parseMemoConnectionFile(res.raw) : createEmptyMemoConnectionFile();
      recompute();
    } catch (err) {
      console.warn("メモのつながりの読み込みに失敗:", err);
      if (gen === generation) loadPromise = null;
    }
  })();
  return loadPromise;
}

/**
 * 1 件の操作を、楽観的に反映してから保存する。保存に失敗したら戻し、false を返す（例外は投げない）。
 * 書く直前に読み直し、読めなかったら書かない。
 */
function mutate(build: (at: string) => Apply): Promise<boolean> {
  const provider = resolveProvider();
  if (!provider) return Promise.resolve(false);
  const gen = generation;
  // 時刻は操作した時点（保存の順番待ちで遅れた時刻を記録しない）
  const at = new Date().toISOString();
  const apply = build(at);
  const item: Pending = { id: ++pendingSeq, apply };
  pending = [...pending, item];
  recompute();

  const run = writeChain.then(async (): Promise<boolean> => {
    try {
      const res = await readFile(provider);
      if (res.state === "unreadable") throw new Error("メモのつながりの記録を読めなかったため、上書きしません");
      const raw = res.state === "ok" ? res.raw : null;
      if (isRecord(raw) && raw.version !== 1) {
        throw new Error("知らない版のメモのつながりの記録のため、上書きしません");
      }
      const fresh = parseMemoConnectionFile(raw);
      const updated = apply(fresh);
      if (updated !== fresh) await provider.writeAppData(MEMO_CONNECTIONS_APP_DATA_KEY, updated);
      if (gen === generation) {
        writeEpoch++;
        base = updated;
        pending = pending.filter((p) => p.id !== item.id);
        recompute();
      }
      return true;
    } catch (err) {
      console.warn("メモのつながりの保存に失敗:", err);
      if (gen === generation) {
        pending = pending.filter((p) => p.id !== item.id);
        recompute();
      }
      return false;
    }
  });
  // 失敗しても鎖は切らない
  writeChain = run.then(() => undefined);
  return run;
}

/** 組を残す(on = true)・外す(on = false)。origin = 残した候補の出どころ（あとで出どころごとの残す率を比べるため） */
export async function setMemoConnectionKept(a: string, b: string, on: boolean, via?: string, origin?: MemoConnectionOrigin): Promise<void> {
  await mutate((at) => (f) => applyKeep(f, a, b, on, at, via, origin));
}

/** メモを、選んだ相手（メモの id・noteConnectionId）とまとめてつなげる。保存できたら true */
export function connectMemo(memoId: string, targetIds: readonly string[], via: string): Promise<boolean> {
  return mutate((at) => (f) => targetIds.reduce((acc, id) => applyKeep(acc, memoId, id, true, at, via), f));
}

/** 残した組のメモ（ひとこと）を書く。空で消す */
export async function setMemoConnectionNote(key: string, note: string): Promise<void> {
  await mutate((at) => (f) => applyNote(f, key, note, at));
}

// ── 画面から使う hook ──

/** 残した組と、候補から外した組。初回に読み込み、以後は購読する */
export function useMemoConnections(): MemoConnectionsView {
  useEffect(() => {
    void ensureMemoConnectionsLoaded();
  }, []);
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}
