// 答える前に長く考えるモデルに、考える量を抑えるよう頼む指定（reasoning_effort）を決める。
//
// 長い会議の清書・要約では、考える部分だけで出力の上限を使い切り、本文が 1 文字も返らない
// モデルがある（提供側の上限なので、こちらで上限を上げても直らない）。測って効いたモデルにだけ送る。
// - 指定の効き方はモデルごとに違う（同じ系列でも、止めると考えた過程が本文に混ざるものがある）ので、
//   確かめていないモデルへは広げない
// - 手元（このパソコン・同じネットワーク）のサーバーは指定の扱いが実装ごとに違うので送らない。
//   例外はトピックの抜き出し（topicExtractEffort）。確かめたモデルにだけ送る
// - 受け付けない接続先では agent-loop が指定なしでやり直す

import type { ModelConfig } from "../config/models.js";
import type { AgentRunResult } from "./agent-loop.js";
import { isNearbyApiBase } from "./local-model.js";
import { isSelfHostedModel } from "./model-capacity.js";

/** none = 考えない / low = 少なめに考える */
export type ShortThinkingEffort = "none" | "low";

/** 2026-12-23〜24 に長い会議で確かめたモデル */
const SHORT_THINKING_RULES: ReadonlyArray<{ name: RegExp; effort: ShortThinkingEffort }> = [
  // low では考える部分が減りきらず、上限で切れた
  { name: /deepseek-v4\.1-flash/i, effort: "none" },
  // 考えるのを止める指定は効かない。low で短くなる
  { name: /glm-5\.3-flash/i, effort: "low" },
];

/** 長い会議の処理でこのモデルに送る指定。要らない・確かめていないモデルは undefined */
export function shortThinkingEffort(
  model: Pick<ModelConfig, "provider" | "modelId" | "apiBase"> | null | undefined,
): ShortThinkingEffort | undefined {
  if (!model?.apiBase || (model.provider !== "openai-compatible" && model.provider !== "openai")) return undefined;
  if (isNearbyApiBase(model.apiBase)) return undefined;
  return SHORT_THINKING_RULES.find((r) => r.name.test(model.modelId ?? ""))?.effort;
}

/** 考えずに答えさせても、考えた過程が本文に混ざらず、形の合う答えが返ると確かめたモデル（2026-12-24・手書きの行の位置） */
const NO_THINKING_RETRY_RULES: readonly RegExp[] = [/qwen3\.6/i];

/**
 * 考えるだけで出力の上限を使い切って返事が切れたとき、やり直しに付ける指定。やり直さないモデルは undefined。
 * 初めから付けると答えの質が落ちるモデルがあるので、切れたときだけ使う
 */
export function cutOffRetryEffort(
  model: Pick<ModelConfig, "provider" | "modelId" | "apiBase"> | null | undefined,
): ShortThinkingEffort | undefined {
  if (!model?.apiBase || (model.provider !== "openai-compatible" && model.provider !== "openai")) return undefined;
  if (isNearbyApiBase(model.apiBase)) return undefined;
  return NO_THINKING_RETRY_RULES.some((r) => r.test(model.modelId ?? "")) ? "none" : undefined;
}

/**
 * 考えるだけで出力の上限を使い切って返事が切れたとき、やり直しに付ける指定
 * （会議・声・紙の取り込み、手順の抽出、実験計画、トピック、点検、翻訳、つなぎ先の道具などで使う）。
 * 1 回目と同じ指定になるなら undefined（やり直しても同じ結果になる）。
 * - 確かめてあるモデルは、その指定（考えない）を使う
 * - ほかのクラウドのモデルは「少なめに考える」を試す。受け付けない接続先では agent-loop が指定なしで
 *   やり直すので、害は「もう一度切れる」だけ。切れたままよりは返る見込みがある
 * 初めから付けないのは、考える量を減らすと答えの質が落ちるモデルがあるため
 */
export function reducedThinkingRetryEffort(
  model: Pick<ModelConfig, "provider" | "modelId" | "apiBase"> | null | undefined,
  firstEffort: ShortThinkingEffort | undefined,
): ShortThinkingEffort | undefined {
  if (!model?.apiBase || (model.provider !== "openai-compatible" && model.provider !== "openai")) return undefined;
  if (isNearbyApiBase(model.apiBase)) return undefined;
  const effort: ShortThinkingEffort = cutOffRetryEffort(model) ?? "low";
  return effort === firstEffort ? undefined : effort;
}

/**
 * 自分で動かすサーバーで、考えずに資料を抜き出させても拾える文と正しさが落ちないと確かめたモデル
 * （llama.cpp。31B は 2026-12-24、12B は 2026-12-27。長い資料で日英とも 8〜15 倍速く、伏せた採点でも劣らなかった）
 */
const TOPIC_EXTRACT_NO_THINKING_RULES: readonly RegExp[] = [/gemma-4-(?:12b|31b)/i];

/**
 * 資料をトピックに抜き出す一連の呼び出し（見取り図・振り分け・抜き出し・整理）に送る指定。
 * 自分で動かすサーバーの、確かめたモデルだけ。クラウドと本文の書き直し（revise-topic）には送らない
 */
export async function topicExtractEffort(
  model: ModelConfig,
  selfHosted: (config: ModelConfig) => Promise<boolean> = isSelfHostedModel,
): Promise<ShortThinkingEffort | undefined> {
  if (!model.apiBase || (model.provider !== "openai-compatible" && model.provider !== "openai")) return undefined;
  if (!TOPIC_EXTRACT_NO_THINKING_RULES.some((r) => r.test(model.modelId ?? ""))) return undefined;
  return (await selfHosted(model)) ? "none" : undefined;
}

/**
 * 上限で切れたら、考える量を抑えて 1 回だけやり直す。
 * - retried は、やり直した結果を返したとき true（読めなかったら「切れた」と伝えるために使う）
 * - effort は最後に使った指定。同じ処理の中で続けて頼むときに渡すと、また切れるのを避けられる
 */
export async function askWithCutOffRetry<R extends { finishReason?: string }>(
  modelConfig: Pick<ModelConfig, "provider" | "modelId" | "apiBase"> | null | undefined,
  firstEffort: ShortThinkingEffort | undefined,
  ask: (reasoningEffort: ShortThinkingEffort | undefined) => Promise<R>,
): Promise<{ result: R; retried: boolean; effort: ShortThinkingEffort | undefined }> {
  const first = await ask(firstEffort);
  const retryEffort = first.finishReason === "length" ? reducedThinkingRetryEffort(modelConfig, firstEffort) : undefined;
  if (!retryEffort) return { result: first, retried: false, effort: firstEffort };
  return { result: await ask(retryEffort), retried: true, effort: retryEffort };
}

type TokenUsage = AgentRunResult["tokenUsage"];

function addUsage(first: TokenUsage | undefined, second: TokenUsage | undefined): TokenUsage | undefined {
  if (!first || !second) return second ?? first;
  const sum: Record<string, unknown> = { ...second };
  for (const [key, value] of Object.entries(first)) {
    if (typeof value === "number") sum[key] = ((sum[key] as number | undefined) ?? 0) + value;
  }
  return sum as TokenUsage;
}

/** askWithCutOffRetry（1 回目は指定なし）の、切れた 1 回目の使用量も答えに足すもの */
export async function askWithCutOffRetryAddingUsage<R extends { finishReason?: string; tokenUsage?: TokenUsage }>(
  modelConfig: Pick<ModelConfig, "provider" | "modelId" | "apiBase"> | null | undefined,
  ask: (reasoningEffort: ShortThinkingEffort | undefined) => Promise<R>,
): Promise<{ result: R; retried: boolean }> {
  let first: R | undefined;
  const { result, retried } = await askWithCutOffRetry(modelConfig, undefined, async (reasoningEffort) => {
    const answer = await ask(reasoningEffort);
    first ??= answer;
    return answer;
  });
  if (!retried) return { result, retried };
  return { result: { ...result, tokenUsage: addUsage(first?.tokenUsage, result.tokenUsage) }, retried };
}

/**
 * 資料をトピックに抜き出す呼び出し（見取り図・振り分け・抜き出し・整理）が出力の上限で切れたら、1 回だけ聞き直す。
 * - 自分で動かすサーバー: 考えない指定で。考えるだけで上限を使い切るモデルは、同じ頼み方では同じところで切れる
 *   （確かめていないモデルでも、切れたままよりは返る見込みがある）
 * - クラウド: ほかの処理と同じ（reducedThinkingRetryEffort）
 * effort は続きの呼び出しに使う指定。切れた 1 回目の使用量も答えに足す
 */
export async function askTopicWithCutOffRetry<R extends { finishReason?: string; tokenUsage?: TokenUsage }>(
  model: ModelConfig,
  firstEffort: ShortThinkingEffort | undefined,
  ask: (effort: ShortThinkingEffort | undefined) => Promise<R>,
  selfHosted: (config: ModelConfig) => Promise<boolean> = isSelfHostedModel,
): Promise<{ result: R; effort: ShortThinkingEffort | undefined }> {
  const first = await ask(firstEffort);
  if (first.finishReason !== "length" || firstEffort === "none") return { result: first, effort: firstEffort };
  if (model.provider !== "openai-compatible" && model.provider !== "openai") return { result: first, effort: firstEffort };
  const effort = (await selfHosted(model)) ? "none" : reducedThinkingRetryEffort(model, firstEffort);
  if (!effort) return { result: first, effort: firstEffort };
  const second = await ask(effort);
  return { result: first.tokenUsage ? { ...second, tokenUsage: addUsage(first.tokenUsage, second.tokenUsage) } : second, effort };
}
