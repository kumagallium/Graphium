// 振り分け（/route-topics）に渡す既存トピックの一覧を、モデルの入力に収める
//
// 一覧は上限なしで全部送るのが基本（クラウドの大きなモデルは今までどおり）。ローカルの
// モデルのように 1 回の入力の枠が小さく、一覧が収まらないときだけ、資料と言葉の重なりが
// 多いトピックから順に載せる。載せなかった件数は応答で返し、取り込みの完了表示に出す。

import { estimateTokens } from "../../lib/context-estimate.js";
import { bigrams, relevance, MIN_EXISTING_INDEX_TOKENS } from "./ingest-existing-index.js";
import { formatTopicRouterLine, type TopicRouterExistingRef } from "./wiki-topic-writer.js";

/** 出力（JSON の返答・推論）のために空けておく余白（トークン） */
export const ROUTER_OUTPUT_MARGIN_TOKENS = 4096;
/** estimateTokens は日本語を実測（o200k）の約 7 割に数えるので、実測の枠を estimate の単位に直す係数 */
export const ESTIMATE_TO_ACTUAL_RATIO = 0.7;
/** 見積りの誤差に備える余裕 */
export const ROUTER_BUDGET_SAFETY = 0.9;

/**
 * 一覧に使ってよい目安トークン（estimateTokens の単位）。
 * @param contextTokens モデルの 1 回の入力の枠（実測）。分からなければ無制限（今までどおり全部送る）
 * @param fixedPromptTokens システムプロンプトと、ユーザーメッセージのうち一覧以外（見出し・資料本文）
 */
export function routerListBudget(contextTokens: number | undefined, fixedPromptTokens: number): number {
  if (contextTokens === undefined) return Number.POSITIVE_INFINITY;
  return (
    Math.floor((contextTokens - ROUTER_OUTPUT_MARGIN_TOKENS) * ESTIMATE_TO_ACTUAL_RATIO * ROUTER_BUDGET_SAFETY) -
    fixedPromptTokens
  );
}

/** 一覧（1 行ずつ改行つき）の目安トークン */
export function topicListTokens(list: TopicRouterExistingRef[]): number {
  return list.reduce((sum, t) => sum + estimateTokens(`${formatTopicRouterLine(t)}\n`), 0);
}

/**
 * 既存トピックを予算に収まる分だけ選ぶ。収まるなら並びも中身もそのまま。
 * 収まらないときは、題＋定義の 2 文字並びが資料にも出る割合が高い順（同点は元の並び）に載せ、
 * 選んだものは元の並びに戻して返す。
 */
export function selectTopicsForRouter(
  existing: TopicRouterExistingRef[],
  sourceText: string,
  budgetTokens: number,
): { shown: TopicRouterExistingRef[]; omitted: number } {
  const budget = Math.max(budgetTokens, MIN_EXISTING_INDEX_TOKENS);
  const costs = existing.map((t) => estimateTokens(`${formatTopicRouterLine(t)}\n`));
  const total = costs.reduce((a, b) => a + b, 0);
  if (total <= budget) return { shown: existing, omitted: 0 };

  const source = bigrams(sourceText);
  const ranked = existing
    .map((t, order) => ({ order, score: relevance(`${t.title}${t.oneLiner ?? ""}`, source) }))
    .sort((a, b) => b.score - a.score || a.order - b.order);
  const picked: number[] = [];
  let used = 0;
  for (const r of ranked) {
    // 1 件が入らなくても打ち切らず、入る残りを拾う（関連度の順は保つ。定義文が極端に長い 1 件で一覧が空になるのを防ぐ）
    if (used + costs[r.order] > budget) continue;
    picked.push(r.order);
    used += costs[r.order];
  }
  picked.sort((a, b) => a - b);
  return { shown: picked.map((i) => existing[i]), omitted: existing.length - picked.length };
}
