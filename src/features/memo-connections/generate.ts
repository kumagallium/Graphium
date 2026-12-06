// 「つながるかもしれないメモ」の候補の組を、アプリの中で作る。
//
// 2 段:
// - A（自動・AI を呼ばない）: メモ本文の埋め込みの近さで、メモごとに相手を最大 5 件。しきい値は設けず、
//   リアクションで順位を変えない（リアクションを検索順位に使わない方針）。失敗したら静かにあきらめる
// - B（押したときだけ）: A と同じ対象から相手を広げ、AI に「話題は遠いが関係の形が同じ」ものだけ選び直してもらい、
//   似ている点を 1 文で添える。結果はファイルの ai 節に置く（A の作り直しでは消さない）

import { apiBase } from "../../lib/platform";
import { aiErrorFromResponse } from "../../lib/ai-error";
import type { GenerationLanguage } from "../../lib/language";
import { embedTexts } from "../embedding/client";
import { getMeetingAiModelName } from "../settings/store";
import { cleanupHeaders } from "../meeting-recorder/cleanup-service";
import { splitMemoBody } from "../asset-browser/MemoList";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import {
  MEMO_CONNECTION_PER_MEMO_LIMIT,
  loadMemoConnectionCandidateFile,
  saveMemoConnectionCandidateFile,
  type MemoConnectionAiSection,
  type MemoConnectionCandidateFile,
  type MemoConnectionCandidatePair,
} from "./candidates";

/** 本文がこの文字数に満たないメモは対象にしない */
export const MEMO_CONNECTION_MIN_BODY = 15;
/** 対象にするメモの上限（新しい順） */
export const MEMO_CONNECTION_MAX_MEMOS = 400;
/** 作り直しを受け付ける間隔（ミリ秒） */
export const MEMO_CONNECTION_ENSURE_INTERVAL_MS = 30_000;
/** B: 選び直しの対象にするメモの上限（新しい順） */
export const MEMO_CONNECTION_AI_MAX_OWN = 120;
/** B: 各メモについて AI に見せる相手の数 */
export const MEMO_CONNECTION_AI_CANDIDATES = 8;
/** B: 1 回の送信に入れるメモの数 */
export const MEMO_CONNECTION_AI_BATCH = 10;
/** B: 送る本文の長さの上限 */
export const MEMO_CONNECTION_AI_TEXT_MAX = 800;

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

/** 対象メモの「基準」。メモの増減・編集があれば変わる（並びには依らない） */
export function memoConnectionBasis(memos: readonly MemoTarget[]): string {
  const parts = memos.map((m) => `${m.id}:${m.stamp}`).sort();
  return fnv1a(parts.join("|"));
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
 * 埋め込みの近さで、メモごとに相手を近い順に最大 perMemo 件。出典が重なる組は除く。
 * ownCount を渡すと、先頭からその数のメモだけを own にする（相手は全メモから選ぶ）
 */
export function buildEmbeddingPairs(
  memos: readonly MemoTarget[],
  vectors: readonly (readonly number[])[],
  perMemo: number = MEMO_CONNECTION_PER_MEMO_LIMIT,
  ownCount: number = memos.length,
  /** true なら近い順の上位だけでなく、遠い相手も等間隔に混ぜる（B 用） */
  spread = false,
): MemoConnectionCandidatePair[] {
  const out: MemoConnectionCandidatePair[] = [];
  const n = Math.min(memos.length, vectors.length);
  for (let i = 0; i < Math.min(ownCount, n); i++) {
    const scored: { id: string; score: number }[] = [];
    for (let j = 0; j < n; j++) {
      if (i === j || sharesMemoSource(memos[i], memos[j])) continue;
      scored.push({ id: memos[j].id, score: cosine(vectors[i], vectors[j]) });
    }
    scored.sort((x, y) => y.score - x.score);
    const picked = spread ? spreadPick(scored, perMemo) : scored.slice(0, perMemo);
    for (const s of picked) out.push({ own: memos[i].id, candidate: s.id });
  }
  return out;
}

/**
 * 近い順の並びから、前半は近いものをそのまま、後半は残りの順位の幅から等間隔に取る。
 * B で AI に「話題は遠いが形が同じ」ものを選ばせるには、話題の近い相手だけでは選びようがないため
 */
export function spreadPick<T>(ranked: readonly T[], count: number): T[] {
  if (ranked.length <= count) return [...ranked];
  const near = Math.ceil(count / 2);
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

// ── A: 自動で作る ──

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
    const memos = selectMemoTargets(captureIndex);
    const basis = memoConnectionBasis(memos);
    const existing = await loadMemoConnectionCandidateFile();
    if (existing?.basis === basis) return;
    if (memos.length < 2) return;
    const r = await embedTexts(memos.map((m) => m.body), "passage");
    if (!r.ok || r.vectors.length !== memos.length) return;
    // 書く直前の最新のファイルから ai 節を引き継ぐ（作っている間に選び直しが済んでいても消さない）
    const latest = (await loadMemoConnectionCandidateFile()) ?? existing;
    const file: MemoConnectionCandidateFile = {
      version: 1,
      generatedAt: new Date().toISOString(),
      basis,
      ...(r.modelVersion ? { model: r.modelVersion } : {}),
      pairs: buildEmbeddingPairs(memos, r.vectors),
      ...(latest?.ai ? { ai: latest.ai } : {}),
    };
    await saveMemoConnectionCandidateFile(file);
  } catch {
    // 静かにあきらめる
  } finally {
    running = false;
  }
}

/** テスト用 */
export function __resetEnsureMemoConnectionCandidatesForTest(): void {
  running = false;
  lastRunAt = 0;
}

// ── B: 押したときだけ AI が選び直す ──

export type PickProgress = { done: number; total: number };

/**
 * AI に候補を選び直してもらい、ai 節として保存する。返り値は候補が付いたメモの数。
 * 途中で失敗したら、それまでの分を保存してからエラーを投げる
 */
export async function pickMemoConnectionsWithAI(
  captureIndex: CaptureIndex | null | undefined,
  opts: { language: GenerationLanguage; signal?: AbortSignal; onProgress?: (p: PickProgress) => void },
): Promise<number> {
  const memos = selectMemoTargets(captureIndex);
  if (memos.length < 2) return 0;
  const r = await embedTexts(memos.map((m) => m.body), "passage");
  if (!r.ok) throw r.error;
  const ownCount = Math.min(MEMO_CONNECTION_AI_MAX_OWN, memos.length);
  const pairs = buildEmbeddingPairs(memos, r.vectors, MEMO_CONNECTION_AI_CANDIDATES, ownCount, true);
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
  const aiPairs: MemoConnectionAiSection["pairs"] = [];
  let model: string | undefined;
  const modelName = getMeetingAiModelName();

  const save = async () => {
    const base = (await loadMemoConnectionCandidateFile()) ?? { version: 1 as const, generatedAt: new Date().toISOString(), pairs: [] };
    await saveMemoConnectionCandidateFile({
      ...base,
      ai: { generatedAt: new Date().toISOString(), ...(model ? { model } : {}), pairs: aiPairs },
    });
  };

  opts.onProgress?.({ done: 0, total: all.length });
  try {
    for (let i = 0; i < all.length; i += MEMO_CONNECTION_AI_BATCH) {
      const batch = all.slice(i, i + MEMO_CONNECTION_AI_BATCH);
      const res = await fetch(`${apiBase()}/memo-connections/pick`, {
        method: "POST",
        headers: cleanupHeaders(),
        signal: opts.signal,
        body: JSON.stringify({ language: opts.language, items: batch, ...(modelName ? { model: modelName } : {}) }),
      });
      if (!res.ok) throw await aiErrorFromResponse(res, `Memo connections pick failed (${res.status})`);
      const json = (await res.json()) as { picks?: unknown; model?: unknown };
      if (typeof json.model === "string") model = json.model;
      if (Array.isArray(json.picks)) {
        for (const p of json.picks as { own?: unknown; candidate?: unknown; reason?: unknown }[]) {
          if (typeof p?.own === "string" && typeof p.candidate === "string" && typeof p.reason === "string" && p.reason.trim()) {
            aiPairs.push({ own: p.own, candidate: p.candidate, reason: p.reason.trim().slice(0, 200) });
          }
        }
      }
      opts.onProgress?.({ done: Math.min(i + batch.length, all.length), total: all.length });
    }
  } catch (e) {
    // それまでの分は残す
    if (aiPairs.length > 0) await save().catch(() => {});
    throw e;
  }
  await save();
  return new Set(aiPairs.map((p) => p.own)).size;
}
