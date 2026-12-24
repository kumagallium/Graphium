// 会議の清書（サーバーの POST /meeting/cleanup を呼ぶだけの薄い層）
// 長い会議は分割して順に送り、結果を連結する。1 回でも失敗したら全体を失敗にする。

import { apiBase, isTauri } from "../../lib/platform";
import { toAsciiJson } from "../../lib/ascii-json";
import { aiErrorFromResponse } from "../../lib/ai-error";
import { t } from "../../i18n";
import { getMeetingAiLLMModel, getMeetingAiModelName } from "../settings/store";
import type { SummaryUtterance } from "./summary-service";
import { badOutputMessage } from "./bad-output";
import type { GenerationLanguage } from "../../lib/language";

/** そのまま 1 行で見せる文言のエラー（「清書できませんでした」で包まない） */
export class CleanupMessageError extends Error {}

/** raw: この塊を清書できず、元の発言のまま（伏せるときは省いた旨の 1 行）入れた段落 */
export type CleanupParagraphResult = { text: string; sources: string[]; raw?: true };

/** 出力が上限で切れた（同じ文を繰り返し続けた・考えるだけで枠を使い切ったなど） */
export class CleanupTruncatedError extends CleanupMessageError {}

/** 1 回に送る発言数と、整形後のおおよその字数の上限（サーバー上限 300 発言 / 12,000 字より小さく） */
export const CLEANUP_CHUNK_MAX_UTTERANCES = 120;
export const CLEANUP_CHUNK_MAX_CHARS = 5_000;
/** 上限で切れた塊を、半分ずつに分けてやり直す最小の発言数（これより短い塊は同じ範囲でやり直す） */
export const CLEANUP_SPLIT_MIN_UTTERANCES = 20;
/** `[u123] [mm:ss] 相手: ` と改行の見積もり字数 */
const LINE_OVERHEAD = 24;

/**
 * 発言を順序を保ったまま分割する。
 * 1 件で字数上限を超える発言も、単独の塊として必ず 1 回で送る（落とさない）。
 */
export function chunkUtterances(utterances: SummaryUtterance[]): SummaryUtterance[][] {
  const chunks: SummaryUtterance[][] = [];
  let cur: SummaryUtterance[] = [];
  let chars = 0;
  for (const u of utterances) {
    const len = u.text.length + LINE_OVERHEAD;
    if (cur.length > 0 && (cur.length >= CLEANUP_CHUNK_MAX_UTTERANCES || chars + len > CLEANUP_CHUNK_MAX_CHARS)) {
      chunks.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(u);
    chars += len;
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

// 要約と同じ流儀: デスクトップ以外ではブラウザ側のモデル設定をヘッダーで渡す
export function cleanupHeaders(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (!isTauri()) {
    const model = getMeetingAiLLMModel();
    if (model) {
      h["X-LLM-API-Key"] = toAsciiJson({
        provider: model.provider,
        modelId: model.modelId,
        apiKey: model.apiKey,
        apiBase: model.apiBase,
        name: model.name,
        rate: model.rate,
      });
    }
  }
  return h;
}

/**
 * 清書・要約に使うモデルが、このパソコンの LM Studio で読み込み中なら、そのコンテキスト長。
 * ローカルでない・確かめられない・失敗したときは null（送る前の確認をしない）
 */
export async function fetchMeetingModelContext(signal?: AbortSignal): Promise<number | null> {
  try {
    const res = await fetch(`${apiBase()}/meeting/context`, {
      method: "POST",
      headers: cleanupHeaders(),
      signal: signal ?? AbortSignal.timeout(4000),
      body: JSON.stringify(getMeetingAiModelName() ? { model: getMeetingAiModelName() } : {}),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { loadedContext?: unknown };
    return typeof json.loadedContext === "number" ? json.loadedContext : null;
  } catch {
    return null;
  }
}

/** 名前などを伏せる指定（terms は設定の「必ず伏せる語」、カンマ区切り） */
export type MaskOption = { terms: string };

/** AI が直した語（聞こえたまま → 直した語） */
export type CleanupFix = { heard: string; meant: string };

function parseFixes(v: unknown): CleanupFix[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((f): f is { heard: string; meant: string } => !!f && typeof f.heard === "string" && typeof f.meant === "string")
    .map((f) => ({ heard: f.heard, meant: f.meant }));
}

type CleanupOnceResult = {
  paragraphs: CleanupParagraphResult[];
  fixes: CleanupFix[];
  model: string;
  masked: boolean;
  /** 考える部分に使ったトークン数（分からなければ null） */
  reasoningTokens: number | null;
};

async function cleanupOnce(
  utterances: SummaryUtterance[],
  language: GenerationLanguage,
  vocabulary: string | undefined,
  notes: string | undefined,
  mask: MaskOption | undefined,
  signal: AbortSignal | undefined,
  run: { outputBudget: "tight" | "roomy"; retry: boolean } = { outputBudget: "roomy", retry: false },
): Promise<CleanupOnceResult> {
  const res = await fetch(`${apiBase()}/meeting/cleanup`, {
    method: "POST",
    headers: cleanupHeaders(),
    signal,
    body: JSON.stringify({
      language,
      utterances,
      ...(vocabulary ? { vocabulary } : {}),
      ...(notes ? { notes } : {}),
      ...(mask ? { mask: true, maskTerms: mask.terms } : {}),
      // 清書と要約は「音声ノート」の設定で選んだモデル（空ならチャット → デフォルト）
      ...(getMeetingAiModelName() ? { model: getMeetingAiModelName() } : {}),
      outputBudget: run.outputBudget,
      ...(run.retry ? { retry: true } : {}),
    }),
  });
  if (res.status === 413) throw new CleanupMessageError(t("meetingBlock.cleanupTooLarge"));
  if (res.status === 502) {
    const message = await badOutputMessage(res, t("meetingBlock.cleanupBadOutput"));
    // 上限で切れたときは、この塊だけやり直せるように分けて投げる
    throw message === t("aiError.outputTruncated") ? new CleanupTruncatedError(message) : new CleanupMessageError(message);
  }
  if (!res.ok) throw await aiErrorFromResponse(res, `Cleanup failed (${res.status})`);
  const json = (await res.json()) as {
    paragraphs?: unknown;
    fixes?: unknown;
    model?: unknown;
    masked?: unknown;
    reasoningTokens?: unknown;
  };
  return {
    paragraphs: Array.isArray(json.paragraphs) ? (json.paragraphs as CleanupParagraphResult[]) : [],
    fixes: parseFixes(json.fixes),
    model: typeof json.model === "string" ? json.model : "",
    // 伏せると頼んだのにサーバーが伏せていない（古いサーバー）なら、伏せたとは記録しない
    masked: json.masked === true,
    reasoningTokens: typeof json.reasoningTokens === "number" ? json.reasoningTokens : null,
  };
}

/**
 * 清書できなかった塊の代わりの段落。伏せないときは元の発言を 1 つずつ、伏せるときは
 * 生の文を入れず「この部分は省いた」1 行だけ（伏せていない名前がノートに出ないように）
 */
export function rawFallbackParagraphs(chunk: SummaryUtterance[], masked: boolean): CleanupParagraphResult[] {
  if (masked) {
    return [{ text: t("meetingBlock.cleanupSkippedMasked"), sources: chunk.map((u) => u.id), raw: true }];
  }
  return chunk.map((u) => ({ text: u.text.trim(), sources: [u.id], raw: true }));
}

export async function cleanupMeeting(params: {
  utterances: SummaryUtterance[];
  language: GenerationLanguage;
  vocabulary?: string;
  /** ノートに書かれたメモ（議題・会議中のメモ）。話題と用語の手がかりとして毎回渡す */
  notes?: string;
  /** 名前などを伏せる（ブロックのチェック）。terms は設定の「必ず伏せる語」 */
  mask?: MaskOption;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<{ paragraphs: CleanupParagraphResult[]; fixes: CleanupFix[]; model: string; masked: boolean }> {
  const chunks = chunkUtterances(params.utterances.filter((u) => u.text.trim().length > 0));
  const paragraphs: CleanupParagraphResult[] = [];
  const fixes: CleanupFix[] = [];
  const seen = new Set<string>();
  let model = "";
  // 分けて送ったうち 1 回でも伏せていなければ、全体を伏せたとは扱わない
  let masked = !!params.mask;
  // 前の回で考える部分を使ったか（使わないモデルなら出力上限を詰めて、繰り返しを早く打ち切る）
  let thinks: boolean | null = null;
  params.onProgress?.(0, chunks.length);
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const once = (utterances: SummaryUtterance[], retry: boolean) =>
      cleanupOnce(utterances, params.language, params.vocabulary, params.notes, params.mask, params.signal, {
        outputBudget: thinks === false ? "tight" : "roomy",
        retry,
      });
    // 上限で切れた塊は、半分ずつに分け、温度を少し上げて 1 回だけやり直す（長く考えるモデルは、量が
    // 減ると上限に収まりやすい）。それでも切れたら、その半分だけ元の発言のまま。
    // ほかの失敗（接続・読めない出力）は握りつぶさず投げる（部分的な結果は返さない）
    const results: CleanupOnceResult[] = [];
    try {
      results.push(await once(chunk, false));
    } catch (e) {
      if (!(e instanceof CleanupTruncatedError)) throw e;
      const half = Math.ceil(chunk.length / 2);
      const parts = chunk.length >= CLEANUP_SPLIT_MIN_UTTERANCES ? [chunk.slice(0, half), chunk.slice(half)] : [chunk];
      for (const part of parts) {
        try {
          results.push(await once(part, true));
        } catch (e2) {
          if (!(e2 instanceof CleanupTruncatedError)) throw e2;
          results.push({ paragraphs: rawFallbackParagraphs(part, !!params.mask), fixes: [], model: "", masked: !!params.mask, reasoningTokens: null });
        }
      }
    }
    for (const r of results) {
      if (r.reasoningTokens !== null) thinks = r.reasoningTokens > 0;
      if (!r.masked) masked = false;
      paragraphs.push(...r.paragraphs);
      // 直した語は回をまたいで同じ組を 1 つに
      for (const f of r.fixes) {
        const k = `${f.heard}\u0000${f.meant}`;
        if (seen.has(k)) continue;
        seen.add(k);
        fixes.push(f);
      }
      if (r.model) model = r.model;
    }
    params.onProgress?.(i + 1, chunks.length);
  }
  return { paragraphs, fixes, model, masked };
}
