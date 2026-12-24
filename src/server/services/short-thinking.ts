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
 * 長い会議の清書・要約が、考えるだけで出力の上限を使い切って切れたとき、やり直しに付ける指定。
 * 1 回目と同じ指定になるなら undefined（やり直しても同じ結果になる）。
 * - 確かめてあるモデルは、その指定（考えない）を使う
 * - ほかのクラウドのモデルは「少なめに考える」を試す。受け付けない接続先では agent-loop が指定なしで
 *   やり直すので、害は「もう一度切れる」だけ。切れたままよりは返る見込みがある
 * 初めから付けないのは、考える量を減らすと答えの質が落ちるモデルがあるため
 */
export function meetingCutOffRetryEffort(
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
 * （2026-12-24・llama.cpp。長い資料で日英とも約 10 倍速く、伏せた採点でも劣らなかった）
 */
const TOPIC_EXTRACT_NO_THINKING_RULES: readonly RegExp[] = [/gemma-4-31b/i];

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
