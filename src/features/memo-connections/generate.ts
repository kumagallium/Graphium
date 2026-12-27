// 「関連メモ」の候補の組を、アプリの中で作る。
//
// 2 段:
// - A（いつも・AI を呼ばない）: メモ本文の埋め込みで、メモごとに相手を 5 件。近い順の 3 件と、残りの幅から
//   散らして拾った 2 件（上位だけだと同じ話題ばかりになるため）。しきい値は設けず、リアクションで順位を変えない。
//   失敗したら静かにあきらめる
// - B（自動・AI が使えるときだけ）: ワクワクの付いたメモについてだけ、相手の候補を広げて AI に渡し、
//   「話題は遠いが関係の形が同じ」ものを選んで似ている点を 1 文で添えてもらう。まだ見てもらっていないメモの分だけ送る。
//   結果はファイルの ai 節に置き、画面では先に並べる（A の作り直しでは消さない）

import { apiBase } from "../../lib/platform";
import { ensureAiGate, isMemoExcludedFromAi } from "../source-trust/ai-gate";
import type { GenerationLanguage } from "../../lib/language";
import { embedTexts } from "../embedding/client";
import { getMeetingAiModelName, isAgentConfigured, isMeetingAiEnabled, isMemoConnectionsAiEnabled } from "../settings/store";
import { cleanupHeaders } from "../meeting-recorder/cleanup-service";
import { splitMemoBody } from "../asset-browser/MemoList";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import {
  MEMO_CONNECTION_PER_MEMO_LIMIT,
  MEMO_CONNECTION_REASON_MAX,
  loadMemoConnectionCandidateFile,
  saveMemoConnectionCandidateFile,
  type MemoConnectionAiSection,
  type MemoConnectionCandidateFile,
  type MemoConnectionCandidatePair,
} from "./candidates";
import { ownGet, ownSet } from "../../lib/own-table";

/** 本文がこの文字数に満たないメモは対象にしない */
export const MEMO_CONNECTION_MIN_BODY = 15;
/** 対象にするメモの上限（新しい順） */
export const MEMO_CONNECTION_MAX_MEMOS = 400;
/** 作り直しを受け付ける間隔（ミリ秒） */
export const MEMO_CONNECTION_ENSURE_INTERVAL_MS = 30_000;
/** B: 1 回に AI へ送るメモの上限（新しい順） */
export const MEMO_CONNECTION_AI_MAX_OWN = 120;
/** B: 各メモについて AI に見せる相手の数 */
export const MEMO_CONNECTION_AI_CANDIDATES = 8;
/** B: 1 回の送信に入れるメモの数 */
export const MEMO_CONNECTION_AI_BATCH = 10;
/** B: 送る本文の長さの上限 */
export const MEMO_CONNECTION_AI_TEXT_MAX = 800;
/** B: 失敗したあと送らない時間（ミリ秒） */
export const MEMO_CONNECTION_AI_BACKOFF_MS = 10 * 60_000;
/** 組の選び方の版。選び方を変えたら上げる（基準が変わり、埋め込みの組を 1 回作り直す） */
const MEMO_CONNECTION_PICK_VERSION = "spread1";

export type MemoTarget = {
  id: string;
  body: string;
  createdAt: string;
  /** 出典のキー（素材・ノート）。1 つでも重なる組は候補にしない */
  sourceKeys: string[];
  /** 基準の計算用（modifiedAt ?? createdAt） */
  stamp: string;
};

/** 出典のキー。素材・ノートは別の id の空間なので接頭辞で分ける */
export function memoSourceKeys(memo: Pick<CaptureEntry, "sourceAsset" | "sourceNote">): string[] {
  const keys: string[] = [];
  if (memo.sourceAsset?.fileId) keys.push(`asset:${memo.sourceAsset.fileId}`);
  if (memo.sourceNote?.fileId) keys.push(`note:${memo.sourceNote.fileId}`);
  return keys;
}

/** 候補にしない組か（出典が 1 つでも重なる） */
export function sharesMemoSource(a: MemoTarget, b: MemoTarget): boolean {
  return a.sourceKeys.some((k) => b.sourceKeys.includes(k));
}

/**
 * 対象のメモを選ぶ。ゴミ箱・アーカイブ・本文が短いものは除き、本文が同じものは先に作られた方 1 件にまとめ、
 * 新しい順に最大 MEMO_CONNECTION_MAX_MEMOS 件
 */
export function selectMemoTargets(captureIndex: CaptureIndex | null | undefined): MemoTarget[] {
  if (!captureIndex) return [];
  const candidates: MemoTarget[] = [];
  for (const c of captureIndex.captures) {
    if (c.deletedAt || c.archivedAt) continue;
    const body = splitMemoBody(c.text).body.trim();
    if (body.length < MEMO_CONNECTION_MIN_BODY) continue;
    candidates.push({
      id: c.id,
      body,
      createdAt: c.createdAt,
      sourceKeys: memoSourceKeys(c),
      stamp: c.modifiedAt ?? c.createdAt,
    });
  }
  // 同じ本文は先に作られた方だけ残す（作成日時が同じなら元の並びで先のもの）
  const oldestFirst = candidates.map((m, i) => ({ m, i })).sort((x, y) => (x.m.createdAt < y.m.createdAt ? -1 : x.m.createdAt > y.m.createdAt ? 1 : x.i - y.i));
  const seenBody = new Set<string>();
  const unique: { m: MemoTarget; i: number }[] = [];
  for (const e of oldestFirst) {
    if (seenBody.has(e.m.body)) continue;
    seenBody.add(e.m.body);
    unique.push(e);
  }
  unique.sort((x, y) => (x.m.createdAt < y.m.createdAt ? 1 : x.m.createdAt > y.m.createdAt ? -1 : x.i - y.i));
  return unique.slice(0, MEMO_CONNECTION_MAX_MEMOS).map((e) => e.m);
}

/** FNV-1a（32 ビット）。同期で計算できる簡単なハッシュ */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** 対象メモの「基準」。メモの増減・編集・選び方の版が変われば変わる（並びには依らない） */
export function memoConnectionBasis(memos: readonly MemoTarget[]): string {
  const parts = memos.map((m) => `${m.id}:${m.stamp}`).sort();
  return fnv1a(`${MEMO_CONNECTION_PICK_VERSION}|${parts.join("|")}`);
}

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/**
 * 埋め込みの近さで、メモごとに相手を最大 perMemo 件。出典が重なる組は除く。
 * - spread = false: 近い順の上位をそのまま（origin は near）
 * - spread = true: 前半は近い順、後半は残りの幅から等間隔に拾う（後半の origin は spread）
 * ownIds を渡すと、そのメモだけを own にする（相手は全メモから選ぶ）
 */
export function buildEmbeddingPairs(
  memos: readonly MemoTarget[],
  vectors: readonly (readonly number[])[],
  perMemo: number = MEMO_CONNECTION_PER_MEMO_LIMIT,
  opts: { spread?: boolean; ownIds?: ReadonlySet<string> } = {},
): MemoConnectionCandidatePair[] {
  const out: MemoConnectionCandidatePair[] = [];
  const n = Math.min(memos.length, vectors.length);
  for (let i = 0; i < n; i++) {
    if (opts.ownIds && !opts.ownIds.has(memos[i].id)) continue;
    const scored: { id: string; score: number }[] = [];
    for (let j = 0; j < n; j++) {
      if (i === j || sharesMemoSource(memos[i], memos[j])) continue;
      scored.push({ id: memos[j].id, score: cosine(vectors[i], vectors[j]) });
    }
    scored.sort((x, y) => y.score - x.score);
    const picked = opts.spread ? spreadPick(scored, perMemo) : scored.slice(0, perMemo);
    const nearCount = opts.spread ? spreadNearCount(scored.length, perMemo) : picked.length;
    picked.forEach((s, k) => out.push({ own: memos[i].id, candidate: s.id, origin: k < nearCount ? "near" : "spread" }));
  }
  return out;
}

/** spreadPick が近い順のまま取る数 */
export function spreadNearCount(available: number, count: number): number {
  return available <= count ? available : Math.ceil(count / 2);
}

/**
 * 近い順の並びから、前半は近いものをそのまま、後半は残りの順位の幅から等間隔に取る。
 * 上位だけだと同じ話題のメモばかりになり、話題の違う相手と出会えないため
 */
export function spreadPick<T>(ranked: readonly T[], count: number): T[] {
  if (ranked.length <= count) return [...ranked];
  const near = spreadNearCount(ranked.length, count);
  const out = ranked.slice(0, near);
  const rest = ranked.slice(near);
  const far = count - near;
  for (let k = 0; k < far; k++) {
    // 残りの幅を far 等分した各区間の中ほど
    const idx = Math.min(rest.length - 1, Math.floor(((k + 0.5) * rest.length) / far));
    out.push(rest[idx]);
  }
  return out;
}

/** 「参照しない」の付け先を持つメモを落とした一覧 */
function withoutExcludedMemos(captureIndex: CaptureIndex): CaptureIndex {
  return { ...captureIndex, captures: captureIndex.captures.filter((c) => !isMemoExcludedFromAi(c.id)) };
}

// ── 埋め込みの使い回し（A と B で同じメモを 2 度埋め込まない） ──

let vectorCache: { basis: string; vectors: number[][]; model?: string } | null = null;

async function vectorsFor(memos: readonly MemoTarget[], basis: string): Promise<{ vectors: number[][]; model?: string } | null> {
  if (vectorCache?.basis === basis) return vectorCache;
  const r = await embedTexts(memos.map((m) => m.body), "passage");
  if (!r.ok || r.vectors.length !== memos.length) return null;
  vectorCache = { basis, vectors: r.vectors, ...(r.modelVersion ? { model: r.modelVersion } : {}) };
  return vectorCache;
}

// ── A: 埋め込みの組（いつも。AI を呼ばない） ──

let running = false;
let lastRunAt = 0;

/**
 * 候補のファイルが今のメモに合っていなければ、埋め込みで作り直す。
 * セッション中は同時に 1 本だけ。前回から 30 秒以内の呼び出しは無視。失敗は静かにあきらめる
 */
export async function ensureMemoConnectionCandidates(captureIndex: CaptureIndex | null | undefined): Promise<void> {
  if (!captureIndex || running) return;
  const now = Date.now();
  if (now - lastRunAt < MEMO_CONNECTION_ENSURE_INTERVAL_MS) return;
  running = true;
  lastRunAt = now;
  try {
    // 「参照しない」の付け先を持つメモは、埋め込みにも AI にも送らない。印を読めないときは何もしない
    await ensureAiGate();
    const memos = selectMemoTargets(withoutExcludedMemos(captureIndex));
    const basis = memoConnectionBasis(memos);
    const existing = await loadMemoConnectionCandidateFile();
    if (existing?.basis === basis) return;
    if (memos.length < 2) return;
    const v = await vectorsFor(memos, basis);
    if (!v) return;
    // 書く直前の最新のファイルから ai 節を引き継ぐ（作っている間に AI の組が足されていても消さない）
    const latest = (await loadMemoConnectionCandidateFile()) ?? existing;
    const file: MemoConnectionCandidateFile = {
      version: 1,
      generatedAt: new Date().toISOString(),
      basis,
      ...(v.model ? { model: v.model } : {}),
      pairs: buildEmbeddingPairs(memos, v.vectors, MEMO_CONNECTION_PER_MEMO_LIMIT, { spread: true }),
      ...(latest?.ai ? { ai: latest.ai } : {}),
    };
    await saveMemoConnectionCandidateFile(file);
  } catch {
    // 静かにあきらめる
  } finally {
    running = false;
  }
}

// ── B: AI の組（ワクワクの付いたメモだけ・自動・まだ見てもらっていない分だけ） ──

/** AI に選んでもらえる状態か（設定がオン・モデルがある）。3 段のころは高度の段のスイッチも見ていた。
 *  高度をオフにしていた人は、引き継ぎでこの設定がオフになる（migrateModelByFeature）。
 *  音声ノートの「清書とまとめに AI を使う」をオフにしていれば動かない（メモの本文を自動で送るので、
 *  設定とマニュアルの約束どおりに止める） */
export function memoConnectionsAiAllowed(): boolean {
  return isMemoConnectionsAiEnabled() && isMeetingAiEnabled() && isAgentConfigured();
}

let aiRunning = false;
let aiBackoffUntil = 0;

/**
 * ワクワクの付いたメモのうち、まだ AI に見てもらっていない（または見てもらったあとに編集された）ものだけを送り、
 * 結果を ai 節に足す。相手の候補は全部のメモから（近い 4 件＋散らした 4 件）。
 * 送るたびに保存する（途中で止まっても、それまでの分は残る）。失敗したら 10 分は送らない。例外は投げない。
 * 返り値は送ったメモの数（テスト・記録用）
 */
export async function ensureMemoConnectionAiPicks(
  captureIndex: CaptureIndex | null | undefined,
  sparkMemoIds: ReadonlySet<string>,
  opts: { language: GenerationLanguage; signal?: AbortSignal },
): Promise<number> {
  if (!captureIndex || sparkMemoIds.size === 0 || aiRunning) return 0;
  if (Date.now() < aiBackoffUntil || !memoConnectionsAiAllowed()) return 0;
  aiRunning = true;
  let sent = 0;
  try {
    await ensureAiGate();
    const memos = selectMemoTargets(withoutExcludedMemos(captureIndex));
    if (memos.length < 2) return 0;
    const existing = await loadMemoConnectionCandidateFile();
    const checked = existing?.ai?.checked ?? {};
    const targets = memos.filter((m) => sparkMemoIds.has(m.id) && ownGet(checked, m.id) !== m.stamp).slice(0, MEMO_CONNECTION_AI_MAX_OWN);
    if (targets.length === 0) return 0;
    const v = await vectorsFor(memos, memoConnectionBasis(memos));
    if (!v) return 0;
    const pairs = buildEmbeddingPairs(memos, v.vectors, MEMO_CONNECTION_AI_CANDIDATES, {
      spread: true,
      ownIds: new Set(targets.map((m) => m.id)),
    });
    const byId = new Map(memos.map((m) => [m.id, m] as const));
    const items = new Map<string, { id: string; text: string; candidates: { id: string; text: string }[] }>();
    for (const p of pairs) {
      const own = byId.get(p.own);
      const cand = byId.get(p.candidate);
      if (!own || !cand) continue;
      let item = items.get(own.id);
      if (!item) {
        item = { id: own.id, text: own.body.slice(0, MEMO_CONNECTION_AI_TEXT_MAX), candidates: [] };
        items.set(own.id, item);
      }
      item.candidates.push({ id: cand.id, text: cand.body.slice(0, MEMO_CONNECTION_AI_TEXT_MAX) });
    }
    const all = [...items.values()];
    const modelName = getMeetingAiModelName();
    const liveIds = new Set(memos.map((m) => m.id));

    for (let i = 0; i < all.length; i += MEMO_CONNECTION_AI_BATCH) {
      const batch = all.slice(i, i + MEMO_CONNECTION_AI_BATCH);
      const res = await fetch(`${apiBase()}/memo-connections/pick`, {
        method: "POST",
        headers: cleanupHeaders(),
        signal: opts.signal,
        body: JSON.stringify({ language: opts.language, items: batch, ...(modelName ? { model: modelName } : {}) }),
      });
      if (!res.ok) throw new Error(`Memo connections pick failed (${res.status})`);
      const json = (await res.json()) as { picks?: unknown; model?: unknown };
      const batchIds = new Set(batch.map((b) => b.id));
      const newPairs: MemoConnectionAiSection["pairs"] = [];
      if (Array.isArray(json.picks)) {
        for (const p of json.picks as { own?: unknown; candidate?: unknown; reason?: unknown }[]) {
          if (typeof p?.own !== "string" || typeof p.candidate !== "string" || typeof p.reason !== "string") continue;
          if (!batchIds.has(p.own) || !p.reason.trim()) continue;
          newPairs.push({ own: p.own, candidate: p.candidate, reason: p.reason.trim().slice(0, MEMO_CONNECTION_REASON_MAX) });
        }
      }
      // 書く直前の最新のファイルに足す（このメモの前の AI の組は差し替え・消えたメモの印は捨てる）
      const base = (await loadMemoConnectionCandidateFile()) ?? { version: 1 as const, generatedAt: new Date().toISOString(), pairs: [] };
      const prevChecked = base.ai?.checked ?? {};
      const nextChecked: Record<string, string> = {};
      for (const [id, stamp] of Object.entries(prevChecked)) if (liveIds.has(id)) ownSet(nextChecked, id, stamp);
      for (const id of batchIds) ownSet(nextChecked, id, byId.get(id)!.stamp);
      const model = typeof json.model === "string" ? json.model : base.ai?.model;
      await saveMemoConnectionCandidateFile({
        ...base,
        ai: {
          generatedAt: new Date().toISOString(),
          ...(model ? { model } : {}),
          pairs: [...(base.ai?.pairs ?? []).filter((p) => !batchIds.has(p.own)), ...newPairs],
          checked: nextChecked,
        },
      });
      sent += batch.length;
    }
  } catch {
    // 静かにあきらめ、しばらく送らない（つながらない・枠切れのときに繰り返し送らないため）
    aiBackoffUntil = Date.now() + MEMO_CONNECTION_AI_BACKOFF_MS;
  } finally {
    aiRunning = false;
  }
  return sent;
}

/** テスト用 */
export function __resetEnsureMemoConnectionCandidatesForTest(): void {
  running = false;
  lastRunAt = 0;
  aiRunning = false;
  aiBackoffUntil = 0;
  vectorCache = null;
}
