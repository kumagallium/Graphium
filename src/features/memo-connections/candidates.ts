// 「つながるかもしれないメモ」の候補を、開いている場所のメモに合わせて選ぶ。
//
// 試しの段階の作り（2026-12-04）:
// - 候補の組そのものは、アプリの外で作って appData のキー `memo-connection-candidates` に置く。
//   アプリは読むだけ。ファイルが無ければ何も出さない（＝この機能は見えない）。
//   どう作るか（埋め込み・LLM）は、横に出して閃きが起きるかを確かめてから決める。
// - ここでは「いま開いている場所のメモに対する組」を取り出し、外した組を除き、数を絞る。

import { useEffect, useState } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import { splitMemoBody } from "../asset-browser/MemoList";
import type { MemoConnectionCandidate } from "./MemoConnectionSuggestions";
import { memoConnectionKey, type MemoConnectionRecord } from "./memo-connection-store";

export const MEMO_CONNECTION_CANDIDATES_APP_DATA_KEY = "memo-connection-candidates";

/** 残していない候補を出す数の上限（外れが半分以上なので少なく。測定 21） */
export const MEMO_CONNECTION_SUGGESTION_LIMIT = 3;
/** メモ 1 件の下に持つ、残していない候補の上限（開いたときに見える数を含む） */
export const MEMO_CONNECTION_PER_MEMO_LIMIT = 5;
/** メモ 1 件の下に最初から見せる数。残りは「ほか n 件」を押すと出る（見込みの計算は測定 21 の 14 組中 6 組から） */
export const MEMO_CONNECTION_PER_MEMO_VISIBLE = 2;

/** 候補の組 1 件。own = 手がかりにした側、candidate = 相手。並びは良い順 */
export type MemoConnectionCandidatePair = { own: string; candidate: string };

export type MemoConnectionCandidateFile = {
  version: 1;
  generatedAt: string;
  pairs: MemoConnectionCandidatePair[];
};

/** 寛容な読み取り。形の違うものは空として扱う */
export function parseMemoConnectionCandidateFile(raw: unknown): MemoConnectionCandidatePair[] {
  if (typeof raw !== "object" || raw === null) return [];
  const r = raw as { version?: unknown; pairs?: unknown };
  if (r.version !== 1 || !Array.isArray(r.pairs)) return [];
  const out: MemoConnectionCandidatePair[] = [];
  for (const p of r.pairs) {
    if (typeof p !== "object" || p === null) continue;
    const { own, candidate } = p as { own?: unknown; candidate?: unknown };
    if (typeof own !== "string" || typeof candidate !== "string" || own === candidate) continue;
    out.push({ own, candidate });
  }
  return out;
}

/** 相手のメモの出どころ（ノートの題。無ければメモ本文の末尾の出典行） */
function sourceLabelOf(memo: CaptureEntry, sourceLine: string | null): string | undefined {
  if (memo.sourceNote?.title) return memo.sourceNote.title;
  if (sourceLine) return sourceLine.replace(/^—\s*/, "");
  return undefined;
}

/**
 * 開いている場所のメモ（ownMemos）に対する候補を返す。
 * - 残した組は、数の上限に関係なく出す（残したものが消えて見えないように）。並びは先頭
 * - 外した組・相手が消えたメモ・相手が同じ場所のメモは出さない
 * - 同じ相手は 1 回だけ（最初に当たった組）
 */
export function selectMemoConnectionCandidates(
  ownMemos: readonly CaptureEntry[],
  captureIndex: CaptureIndex | null | undefined,
  pairs: readonly MemoConnectionCandidatePair[],
  connections: Readonly<Record<string, MemoConnectionRecord>>,
  dismissed: Readonly<Record<string, unknown>>,
  limit: number = MEMO_CONNECTION_SUGGESTION_LIMIT,
): MemoConnectionCandidate[] {
  if (!captureIndex || ownMemos.length === 0) return [];
  const own = new Map(ownMemos.map((m) => [m.id, m] as const));
  const byId = new Map(captureIndex.captures.map((c) => [c.id, c] as const));
  const kept: MemoConnectionCandidate[] = [];
  const fresh: MemoConnectionCandidate[] = [];
  const seen = new Set<string>();

  const build = (ownMemo: CaptureEntry, other: CaptureEntry): MemoConnectionCandidate => {
    const { body, sourceLine } = splitMemoBody(other.text);
    return {
      key: memoConnectionKey(ownMemo.id, other.id),
      own: { id: ownMemo.id, text: splitMemoBody(ownMemo.text).body },
      candidate: { id: other.id, text: body, createdAt: other.createdAt, sourceLabel: sourceLabelOf(other, sourceLine) },
    };
  };

  // 残した組: 候補のファイルに無くても（作り直されても）出す
  for (const rec of Object.values(connections)) {
    const ownMemo = own.get(rec.a) ?? own.get(rec.b);
    if (!ownMemo) continue;
    const other = byId.get(ownMemo.id === rec.a ? rec.b : rec.a);
    if (!other || other.deletedAt || own.has(other.id) || seen.has(other.id)) continue;
    seen.add(other.id);
    kept.push(build(ownMemo, other));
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
): Map<string, MemoConnectionCandidate[]> {
  // 上限なしで全体を選び（残した組が先頭）、メモごとに分けてから数を絞る
  const all = selectMemoConnectionCandidates(ownMemos, captureIndex, pairs, connections, dismissed, Number.POSITIVE_INFINITY);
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

// ── 候補のファイルの読み込み（起動中に 1 回） ──

let loaded: Promise<MemoConnectionCandidatePair[]> | null = null;

async function loadPairs(): Promise<MemoConnectionCandidatePair[]> {
  try {
    const p = getActiveProvider();
    if (typeof p.readAppData !== "function") return [];
    // 在るかを先に確かめる（無いキーを読みに行って失敗の記録を残さない）
    if (typeof p.listAppDataKeys === "function") {
      const keys = await p.listAppDataKeys(MEMO_CONNECTION_CANDIDATES_APP_DATA_KEY);
      if (!keys.includes(MEMO_CONNECTION_CANDIDATES_APP_DATA_KEY)) return [];
    }
    return parseMemoConnectionCandidateFile(await p.readAppData(MEMO_CONNECTION_CANDIDATES_APP_DATA_KEY));
  } catch {
    return [];
  }
}

const NO_PAIRS: readonly MemoConnectionCandidatePair[] = Object.freeze([]);

/** 候補の組の一覧。読めるまでは空 */
export function useMemoConnectionCandidatePairs(): readonly MemoConnectionCandidatePair[] {
  const [pairs, setPairs] = useState<readonly MemoConnectionCandidatePair[]>(NO_PAIRS);
  useEffect(() => {
    let alive = true;
    loaded ??= loadPairs();
    void loaded.then((p) => {
      if (alive && p.length > 0) setPairs(p);
    });
    return () => {
      alive = false;
    };
  }, []);
  return pairs;
}

/** テスト用: 読み込みをやり直す */
export function __resetMemoConnectionCandidatesForTest(): void {
  loaded = null;
}
