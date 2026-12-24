// モデルが一度に受け取れる量（1 枠の文脈長）と同時に処理できる数を知る
//
// ローカルの LLM サーバー（llama.cpp の `-c 65536 -np 2` なら 1 枠 32k・同時 2 枠）は、
// クラウドのモデルより入力の枠がずっと小さい。トピックの振り分けは既存トピックの一覧を
// 全部送るので、トピックが増えると枠に入らず 400 で失敗する。送る前に枠を知って一覧を絞り、
// 知れなかったときは失敗の文から枠を学んでやり直す（learnContextFromError）。
//
// - llama.cpp: GET <origin>/props の default_generation_settings.n_ctx（1 枠あたり）と total_slots
// - LM Studio: 既存の fetchLoadedContext
// - それ以外（クラウドなど）や取れなかったとき: {}（今までどおり全部送る）。
//   問い合わせない（無駄な要求を出さない）のは、既知のクラウドの提供先だけ。自前ドメイン・トンネル・*.ts.net などは問い合わせる
// 結果は apiBase + modelId ごとに 10 分覚える。例外は投げない。

import type { ModelConfig } from "../config/models.js";
import { errorText, fetchLoadedContext, isNearbyApiBase } from "./local-model.js";

/** 出力（JSON の返答・推論）のために空けておく余白（トークン） */
export const ROUTER_OUTPUT_MARGIN_TOKENS = 4096;
/** estimateTokens は日本語を実測（o200k）の約 7 割に数えるので、実測の枠を estimate の単位に直す係数 */
export const ESTIMATE_TO_ACTUAL_RATIO = 0.7;
/** 見積りの誤差に備える余裕 */
export const ROUTER_BUDGET_SAFETY = 0.9;

/**
 * モデルの 1 回の入力の枠（実測）から、入力に使ってよい目安トークン（estimateTokens の単位）を出す。
 * 分からなければ無制限
 */
export function inputBudgetForContext(contextTokens: number | undefined): number {
  if (contextTokens === undefined) return Number.POSITIVE_INFINITY;
  return Math.max(
    0,
    Math.floor((contextTokens - ROUTER_OUTPUT_MARGIN_TOKENS) * ESTIMATE_TO_ACTUAL_RATIO * ROUTER_BUDGET_SAFETY),
  );
}

/** 既定の上限（72,000 など）と、モデルの枠から出した予算の小さいほう。枠が分からなければ既定のまま */
export function capInputBudget(defaultBudget: number, contextTokens: number | undefined): number {
  return Math.min(defaultBudget, inputBudgetForContext(contextTokens));
}

export type ModelCapacity = {
  /** 1 回の呼び出しで受け取れる文脈長（トークン。実測。1 枠あたり） */
  contextTokens?: number;
  /** サーバーが同時に処理できる数 */
  parallel?: number;
};

/** 結果を覚えておく時間（10 分） */
export const MODEL_CAPACITY_TTL_MS = 10 * 60_000;
/** 問い合わせの待ち時間の上限 */
export const MODEL_CAPACITY_TIMEOUT_MS = 2000;

const cache = new Map<string, { at: number; capacity: ModelCapacity }>();

/** テスト用: 覚えた結果を消す */
export function clearModelCapacityCache(): void {
  cache.clear();
}

function cacheKey(config: Pick<ModelConfig, "apiBase" | "modelId">): string {
  return `${config.apiBase ?? ""}\u0000${config.modelId}`;
}

/** apiBase で OpenAI 互換に送るプロバイダか（llm.ts の createModel と同じ判定。openai は apiBase があるときだけ） */
function usesApiBase(config: Pick<ModelConfig, "provider" | "apiBase">): boolean {
  if (!config.apiBase) return false;
  return config.provider === "openai" || config.provider === "openai-compatible";
}

/**
 * 既知のクラウドの提供先（容量を問い合わせない）。ホスト名が一致するか、その配下のサブドメインのとき。
 * 先頭が "." のものは配下すべて（*.googleapis.com など）
 */
export const KNOWN_CLOUD_HOSTS: readonly string[] = [
  "api.openai.com",
  "api.anthropic.com",
  ".googleapis.com",
  "openrouter.ai",
  "api.groq.com",
  "api.mistral.ai",
  "api.together.xyz",
  "api.deepseek.com",
  "api.x.ai",
  ".openai.azure.com",
  "api.ai.sakura.ad.jp",
  "api.fireworks.ai",
  "api.cohere.com",
];

/** apiBase のホストが既知のクラウドか（`api.openai.com.evil.com` は一致しない） */
export function isKnownCloudApiBase(apiBase: string): boolean {
  let host: string;
  try {
    host = new URL(apiBase).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return false;
  }
  return KNOWN_CLOUD_HOSTS.some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h));
}

function positiveInt(v: unknown): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : undefined;
}

/** llama.cpp の /props を読む。鍵を別のホストへ運ばないよう、リダイレクトは追わない */
async function fetchLlamaCppProps(config: ModelConfig, fetchImpl: typeof fetch): Promise<ModelCapacity> {
  try {
    const origin = new URL(config.apiBase as string).origin;
    const headers: Record<string, string> = {};
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    const res = await fetchImpl(`${origin}/props`, {
      headers,
      signal: AbortSignal.timeout(MODEL_CAPACITY_TIMEOUT_MS),
      redirect: "error",
    });
    if (!res.ok) return {};
    const json = (await res.json()) as { default_generation_settings?: { n_ctx?: unknown }; total_slots?: unknown };
    const out: ModelCapacity = {};
    const ctx = positiveInt(json?.default_generation_settings?.n_ctx);
    const slots = positiveInt(json?.total_slots);
    if (ctx) out.contextTokens = ctx;
    if (slots) out.parallel = slots;
    return out;
  } catch {
    return {};
  }
}

/**
 * モデルの容量を調べる。分からない項目は付けない（全部分からなければ {}）。
 * 通信は専用の長待ち fetch（llm-fetch）ではなく素の fetch で、2 秒で切る
 */
export async function getModelCapacity(
  config: ModelConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<ModelCapacity> {
  if (!usesApiBase(config)) return {};
  const key = cacheKey(config);
  const hit = cache.get(key);
  // 覚えた値の確認は、クラウドの判定より前（失敗の文から学んだ値は、問い合わせないホストでも使う）
  if (hit && Date.now() - hit.at < MODEL_CAPACITY_TTL_MS) return hit.capacity;
  if (isKnownCloudApiBase(config.apiBase as string)) return {};

  let capacity: ModelCapacity = {};
  try {
    capacity = await fetchLlamaCppProps(config, fetchImpl);
    if (capacity.contextTokens === undefined) {
      const ctx = await fetchLoadedContext(config.apiBase as string, config.modelId, fetchImpl, MODEL_CAPACITY_TIMEOUT_MS);
      if (ctx && ctx > 0) capacity = { ...capacity, contextTokens: ctx };
    }
  } catch {
    capacity = {};
  }
  cache.set(key, { at: Date.now(), capacity });
  return capacity;
}

/** 失敗の文から読んだ、送った量と枠 */
export type LearnedContext = { promptTokens: number; contextTokens: number };

/**
 * 「文脈の枠を超えた」失敗の文から、送った量（N）と枠（M）を読む。
 * 読めたら M をこのモデルの contextTokens として覚え直す（同時数は保つ）。
 *   llama.cpp: request (N tokens) exceeds the available context size (M tokens)
 *   llama.cpp: input (N tokens) is larger than the max context size (M tokens)
 */
export function learnContextFromError(
  config: Pick<ModelConfig, "apiBase" | "modelId">,
  err: unknown,
): LearnedContext | null {
  const text = errorText(err);
  const m =
    text.match(/request \((\d+) tokens\) exceeds the available context size \((\d+) tokens\)/) ??
    text.match(/input \((\d+) tokens\) is larger than the max context size \((\d+) tokens\)/);
  if (!m) return null;
  const promptTokens = Number(m[1]);
  const contextTokens = Number(m[2]);
  if (!(promptTokens > 0) || !(contextTokens > 0)) return null;
  const key = cacheKey(config);
  const prev = cache.get(key)?.capacity ?? {};
  cache.set(key, { at: Date.now(), capacity: { ...prev, contextTokens } });
  return { promptTokens, contextTokens };
}

/**
 * 自分で動かしているサーバーのモデルか（この端末・同じネットワーク・枠数を知らせる llama.cpp）。
 * クラウドより遅いことがあるので、待ち時間とトピックの書き方をこれで分ける
 */
export async function isSelfHostedModel(config: ModelConfig, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  return isNearbyApiBase(config.apiBase) || (await getModelCapacity(config, fetchImpl)).parallel !== undefined;
}
