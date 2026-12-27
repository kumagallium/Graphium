// 「関連メモ」の候補を、開いている場所のメモに合わせて選ぶ。
//
// - 候補の組は appData のキー `memo-connection-candidates` に置く。作るのは generate.ts
//   （埋め込みの組はいつも。AI の組は AI が使えて、ワクワクの付いたメモについてだけ）。
// - ここでは「いま開いている場所のメモに対する組」を取り出し、外した組を除き、数を絞る。

import { useEffect, useState } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import { splitMemoBody } from "../asset-browser/memo-body";
import type { MemoConnectionCandidate } from "./MemoConnectionSuggestions";
import { connectedNoteId, memoConnectionKey, noteConnectionId, type MemoConnectionOrigin, type MemoConnectionRecord } from "./memo-connection-store";
import { ownSet } from "../../lib/own-table";

export const MEMO_CONNECTION_CANDIDATES_APP_DATA_KEY = "memo-connection-candidates";

/** 残していない候補を出す数の上限（外れが半分以上なので少なく。測定 21） */
export const MEMO_CONNECTION_SUGGESTION_LIMIT = 3;
/** メモ 1 件の下に持つ、残していない候補の上限（開いたときに見える数を含む） */
export const MEMO_CONNECTION_PER_MEMO_LIMIT = 5;
/** メモ 1 件の下に最初から見せる数。残りは「ほか n 件」を押すと出る（見込みの計算は測定 21 の 14 組中 6 組から） */
export const MEMO_CONNECTION_PER_MEMO_VISIBLE = 2;

/** 埋め込みの組の出どころ。near = 近い順の上位、spread = 残りの幅から散らして拾った相手 */
export type MemoConnectionEmbeddingOrigin = "near" | "spread";

/**
 * 候補の組 1 件。own = 手がかりにした側、candidate = 相手。並びは良い順。
 * reason は AI が添えた一言（AI の組だけ）。origin は埋め込みの組の出どころ（無い古いファイルもある）
 */
export type MemoConnectionCandidatePair = { own: string; candidate: string; reason?: string; origin?: MemoConnectionEmbeddingOrigin };

/** AI の一言の上限（文字） */
export const MEMO_CONNECTION_REASON_MAX = 200;

export type MemoConnectionAiSection = {
  generatedAt: string;
  model?: string;
  pairs: (MemoConnectionCandidatePair & { reason: string })[];
  /** AI に見てもらったメモ（id → そのときの modifiedAt ?? createdAt）。0 件を選んだメモも入る。編集されたら見直す */
  checked?: Record<string, string>;
};

export type MemoConnectionCandidateFile = {
  version: 1;
  generatedAt: string;
  /** 埋め込みの組を作ったときの対象メモの基準（同じなら作り直さない） */
  basis?: string;
  model?: string;
  pairs: MemoConnectionCandidatePair[];
  /** AI が選んだ組（ワクワクの付いたメモについて自動で作る。埋め込みの作り直しでは消さない） */
  ai?: MemoConnectionAiSection;
};

function parsePairs(raw: unknown): MemoConnectionCandidatePair[] {
  const out: MemoConnectionCandidatePair[] = [];
  if (!Array.isArray(raw)) return out;
  for (const p of raw) {
    if (typeof p !== "object" || p === null) continue;
    const { own, candidate, origin } = p as { own?: unknown; candidate?: unknown; origin?: unknown };
    if (typeof own !== "string" || typeof candidate !== "string" || own === candidate) continue;
    out.push({ own, candidate, ...(origin === "near" || origin === "spread" ? { origin } : {}) });
  }
  return out;
}

/** 寛容な読み取り（basis・ai も含む）。形の違うものは null */
export function parseMemoConnectionCandidateFileFull(raw: unknown): MemoConnectionCandidateFile | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || !Array.isArray(r.pairs)) return null;
  const file: MemoConnectionCandidateFile = {
    version: 1,
    generatedAt: typeof r.generatedAt === "string" ? r.generatedAt : "",
    pairs: parsePairs(r.pairs),
  };
  if (typeof r.basis === "string") file.basis = r.basis;
  if (typeof r.model === "string") file.model = r.model;
  const ai = r.ai;
  if (typeof ai === "object" && ai !== null && Array.isArray((ai as { pairs?: unknown }).pairs)) {
    const a = ai as { generatedAt?: unknown; model?: unknown; pairs: unknown[]; checked?: unknown };
    const pairs: MemoConnectionAiSection["pairs"] = [];
    for (const p of a.pairs) {
      if (typeof p !== "object" || p === null) continue;
      const { own, candidate, reason } = p as { own?: unknown; candidate?: unknown; reason?: unknown };
      if (typeof own !== "string" || typeof candidate !== "string" || own === candidate) continue;
      if (typeof reason !== "string") continue;
      const text = reason.trim().slice(0, MEMO_CONNECTION_REASON_MAX);
      if (!text) continue;
      pairs.push({ own, candidate, reason: text });
    }
    const checked: Record<string, string> = {};
    if (typeof a.checked === "object" && a.checked !== null && !Array.isArray(a.checked)) {
      for (const [id, stamp] of Object.entries(a.checked as Record<string, unknown>)) {
        if (typeof stamp === "string") ownSet(checked, id, stamp);
      }
    }
    file.ai = {
      generatedAt: typeof a.generatedAt === "string" ? a.generatedAt : "",
      ...(typeof a.model === "string" ? { model: a.model } : {}),
      pairs,
      ...(Object.keys(checked).length > 0 ? { checked } : {}),
    };
  }
  return file;
}

/** 寛容な読み取り。形の違うものは空として扱う（埋め込みの組だけ） */
export function parseMemoConnectionCandidateFile(raw: unknown): MemoConnectionCandidatePair[] {
  return parseMemoConnectionCandidateFileFull(raw)?.pairs ?? [];
}

/** 並べる順の組: AI が選んだ組が先、そのあと埋め込みの組 */
export function orderedMemoConnectionPairs(file: MemoConnectionCandidateFile | null): MemoConnectionCandidatePair[] {
  if (!file) return [];
  return [...(file.ai?.pairs ?? []), ...file.pairs];
}

/** つなげた相手のノートを引く。消えたノートは null */
export type ConnectedNoteLookup = (noteId: string) => { title: string; modifiedAt: string } | null;

/** 題や名前を引く口。渡さなければ、そのぶんは出ない */
export type MemoConnectionLookups = { noteOf?: ConnectedNoteLookup; assetNameOf?: (fileId: string) => string | undefined };

/** メモを書いた場所（ノートの題 → 素材の名前 → メモ本文の末尾の出典行） */
export function memoSourceLabel(memo: CaptureEntry, assetNameOf?: MemoConnectionLookups["assetNameOf"]): string | undefined {
  if (memo.sourceNote?.title) return memo.sourceNote.title;
  const assetName = memo.sourceAsset && assetNameOf?.(memo.sourceAsset.fileId);
  if (assetName) return assetName;
  return splitMemoBody(memo.text).sourceLine?.replace(/^—\s*/, "") || undefined;
}

/**
 * 開いている場所のメモ（ownMemos）に対する候補を返す。
 * - 残した組は、数の上限に関係なく出す（残したものが消えて見えないように）。並びは先頭
 * - 外した組・相手が消えたメモ・相手が同じ場所のメモは出さない
 * - 残した組は、その場所のメモどうし（同じ素材に付けた前のメモなど）でも、両方の下に出す。
 *   相手がノートのときは noteOf で題を引く（引けない = 消えたノートは出さない）
 * - 残していない候補は、同じ相手を 1 回だけ（最初に当たった組）
 */
export function selectMemoConnectionCandidates(
  ownMemos: readonly CaptureEntry[],
  captureIndex: CaptureIndex | null | undefined,
  pairs: readonly MemoConnectionCandidatePair[],
  connections: Readonly<Record<string, MemoConnectionRecord>>,
  dismissed: Readonly<Record<string, unknown>>,
  limit: number = MEMO_CONNECTION_SUGGESTION_LIMIT,
  lookups: MemoConnectionLookups = {},
): MemoConnectionCandidate[] {
  if (!captureIndex || ownMemos.length === 0) return [];
  const own = new Map(ownMemos.map((m) => [m.id, m] as const));
  const byId = new Map(captureIndex.captures.map((c) => [c.id, c] as const));
  const kept: MemoConnectionCandidate[] = [];
  const fresh: MemoConnectionCandidate[] = [];
  const seen = new Set<string>();
  const reasonOf = new Map<string, string>();
  const originOf = new Map<string, MemoConnectionOrigin>();
  for (const p of pairs) {
    const key = memoConnectionKey(p.own, p.candidate);
    if (originOf.has(key)) continue; // 先に当たった組（AI が先）を採る
    if (p.reason) {
      reasonOf.set(key, p.reason);
      originOf.set(key, "ai");
    } else if (p.origin) originOf.set(key, p.origin);
  }

  const build = (ownMemo: CaptureEntry, other: CaptureEntry): MemoConnectionCandidate => {
    const { body } = splitMemoBody(other.text);
    const key = memoConnectionKey(ownMemo.id, other.id);
    const reason = reasonOf.get(key);
    const origin = originOf.get(key);
    return {
      key,
      own: { id: ownMemo.id, text: splitMemoBody(ownMemo.text).body },
      candidate: { id: other.id, text: body, createdAt: other.createdAt, sourceLabel: memoSourceLabel(other, lookups.assetNameOf) },
      ...(reason ? { reason } : {}),
      ...(origin ? { origin } : {}),
    };
  };

  // 残した組: 候補のファイルに無くても（作り直されても）出す
  for (const rec of Object.values(connections)) {
    for (const [ownId, otherId] of [[rec.a, rec.b], [rec.b, rec.a]]) {
      const ownMemo = own.get(ownId);
      if (!ownMemo) continue;
      const noteId = connectedNoteId(otherId);
      if (noteId !== null) {
        const note = lookups.noteOf?.(noteId);
        if (!note) continue;
        kept.push({
          key: memoConnectionKey(ownId, otherId),
          own: { id: ownId, text: splitMemoBody(ownMemo.text).body },
          candidate: { id: otherId, kind: "note", text: note.title, createdAt: note.modifiedAt },
        });
        continue;
      }
      const other = byId.get(otherId);
      if (!other || other.deletedAt) continue;
      seen.add(other.id);
      kept.push(build(ownMemo, other));
    }
  }

  for (const p of pairs) {
    if (fresh.length >= limit) break;
    const ownMemo = own.get(p.own);
    if (!ownMemo) continue;
    const other = byId.get(p.candidate);
    if (!other || other.deletedAt || other.archivedAt || own.has(other.id) || seen.has(other.id)) continue;
    const key = memoConnectionKey(ownMemo.id, other.id);
    if (dismissed[key] !== undefined) continue;
    seen.add(other.id);
    fresh.push(build(ownMemo, other));
  }
  return [...kept, ...fresh];
}

/**
 * メモごとに分けた候補（メモ 1 件の下に字下げして出す形）。キーは開いている側のメモの id。
 * 同じ相手は、その場所で 1 回だけ出す（最初に当たったメモの下）。
 */
export function groupMemoConnectionCandidatesByOwn(
  ownMemos: readonly CaptureEntry[],
  captureIndex: CaptureIndex | null | undefined,
  pairs: readonly MemoConnectionCandidatePair[],
  connections: Readonly<Record<string, MemoConnectionRecord>>,
  dismissed: Readonly<Record<string, unknown>>,
  perMemo: number = MEMO_CONNECTION_PER_MEMO_LIMIT,
  lookups: MemoConnectionLookups = {},
): Map<string, MemoConnectionCandidate[]> {
  // 上限なしで全体を選び（残した組が先頭）、メモごとに分けてから数を絞る
  const all = selectMemoConnectionCandidates(ownMemos, captureIndex, pairs, connections, dismissed, Number.POSITIVE_INFINITY, lookups);
  const out = new Map<string, MemoConnectionCandidate[]>();
  const fresh = new Map<string, number>();
  for (const c of all) {
    const kept = connections[c.key] !== undefined;
    if (!kept) {
      const n = fresh.get(c.own.id) ?? 0;
      if (n >= perMemo) continue;
      fresh.set(c.own.id, n + 1);
    }
    const list = out.get(c.own.id) ?? [];
    list.push(c);
    out.set(c.own.id, list);
  }
  return out;
}

// ── 候補のファイルの読み込み・保存（購読できる小さなストア） ──

let loaded: Promise<void> | null = null;
/** 読み込んだときの保存先。切り替わっていたら読み直す（起動直後は保存先が決まる前に呼ばれうる） */
let loadedFor: unknown = null;
let currentFile: MemoConnectionCandidateFile | null = null;
let snapshot: readonly MemoConnectionCandidatePair[] = Object.freeze([]);
const listeners = new Set<() => void>();

function publish(file: MemoConnectionCandidateFile | null): void {
  currentFile = file;
  const ordered = orderedMemoConnectionPairs(file);
  snapshot = ordered.length > 0 ? ordered : Object.freeze([]);
  for (const l of [...listeners]) l();
}

function activeProviderOrNull(): ReturnType<typeof getActiveProvider> | null {
  try {
    return getActiveProvider();
  } catch {
    return null;
  }
}

async function readFile(p: ReturnType<typeof getActiveProvider> | null): Promise<MemoConnectionCandidateFile | null> {
  if (!p) return null;
  try {
    if (typeof p.readAppData !== "function") return null;
    // 在るかを先に確かめる（無いキーを読みに行って失敗の記録を残さない）
    if (typeof p.listAppDataKeys === "function") {
      const keys = await p.listAppDataKeys(MEMO_CONNECTION_CANDIDATES_APP_DATA_KEY);
      if (!keys.includes(MEMO_CONNECTION_CANDIDATES_APP_DATA_KEY)) return null;
    }
    return parseMemoConnectionCandidateFileFull(await p.readAppData(MEMO_CONNECTION_CANDIDATES_APP_DATA_KEY));
  } catch {
    return null;
  }
}

/** 起動中に 1 回だけ読み込み、いまのファイルを返す */
export async function loadMemoConnectionCandidateFile(): Promise<MemoConnectionCandidateFile | null> {
  const p = activeProviderOrNull();
  if (loaded && loadedFor !== p) loaded = null;
  if (!loaded) {
    loadedFor = p;
    loaded = readFile(p).then((f) => {
      // 読んでいる間に保存先が切り替わっていたら、古い保存先の中身を配らない
      if (loadedFor === p) publish(f);
    });
  }
  await loaded;
  return currentFile;
}

/** ファイルを保存して、購読側へ反映する。書き込めないプロバイダでは false（何もしない） */
export async function saveMemoConnectionCandidateFile(file: MemoConnectionCandidateFile): Promise<boolean> {
  const p = getActiveProvider();
  if (typeof p.writeAppData !== "function") return false;
  await p.writeAppData(MEMO_CONNECTION_CANDIDATES_APP_DATA_KEY, file);
  if (loadedFor !== p) {
    loadedFor = p;
    loaded = Promise.resolve();
  }
  loaded ??= Promise.resolve();
  publish(file);
  return true;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 候補の組の一覧（AI の組が先）。読めるまでは空。
 * reloadKey が変わると読み直す（アプリの根元では保存先を渡す。保存先が決まる前に読んだ空の結果を使い回さないため）
 */
export function useMemoConnectionCandidatePairs(reloadKey?: unknown): readonly MemoConnectionCandidatePair[] {
  const [pairs, setPairs] = useState<readonly MemoConnectionCandidatePair[]>(snapshot);
  useEffect(() => {
    let alive = true;
    const unsub = subscribe(() => {
      if (alive) setPairs(snapshot);
    });
    void loadMemoConnectionCandidateFile().then(() => {
      if (alive) setPairs(snapshot);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [reloadKey]);
  return pairs;
}

/** テスト用: 読み込みをやり直す */
export function __resetMemoConnectionCandidatesForTest(): void {
  loaded = null;
  loadedFor = null;
  currentFile = null;
  snapshot = Object.freeze([]);
  listeners.clear();
}

/** ノートとつなげたメモ（新しくつなげた順）。ノートに付けたメモ（exclude）は、その下に出るので除く */
export function memosConnectedToNote(
  noteId: string,
  captureIndex: CaptureIndex | null | undefined,
  connections: Readonly<Record<string, MemoConnectionRecord>>,
  exclude: ReadonlySet<string> = new Set(),
  assetNameOf?: MemoConnectionLookups["assetNameOf"],
): MemoConnectionCandidate[] {
  if (!captureIndex || !noteId) return [];
  const target = noteConnectionId(noteId);
  const byId = new Map(captureIndex.captures.map((c) => [c.id, c] as const));
  return Object.entries(connections)
    .filter(([, r]) => r.a === target || r.b === target)
    .sort(([, x], [, y]) => y.at.localeCompare(x.at))
    .flatMap(([key, r]) => {
      const memo = byId.get(r.a === target ? r.b : r.a);
      if (!memo || memo.deletedAt || exclude.has(memo.id)) return [];
      const { body } = splitMemoBody(memo.text);
      return [{
        key,
        own: { id: target, text: "" },
        candidate: { id: memo.id, text: body, createdAt: memo.createdAt, sourceLabel: memoSourceLabel(memo, assetNameOf) },
      }];
    });
}
