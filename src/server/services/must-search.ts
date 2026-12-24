// 「じっくり調べてから答える」の安全網: 道具を 1 度も呼ばずに答えたら、1 回だけ調べ直させる
//
// 最初に貼る断片に根拠が無いと「記録なし」と即答したり、似た項目の値を答えたりするモデルがある
// （2026-12-23 の測定。docs は manual/evaluations/hosted-models-by-name）。
// tool_choice の必須指定は受け付けない接続先があり、道具をテキストで呼ぶ経路・Copilot の経路には
// 指定そのものが無いので、どの経路でも同じに働く「答えを見てからの言い直し」で守る。

import type { ModelMessage } from "ai";
import type { AgentRunResult } from "./agent-loop.js";
import { neutralizeToolTags } from "./agent-loop-text-tools.js";

/** この名前の道具を画面が渡してきたら「じっくり調べてから答える」がオン（書き換えの道具だけのときは違う） */
export function isAgenticSearchRun(clientToolNames: readonly string[]): boolean {
  return clientToolNames.includes("search_my_knowledge");
}

/** 道具を呼ばずに答えたときに足す 1 通（利用者には見えない） */
export const MUST_SEARCH_NUDGE =
  "You answered without using the search tools. The user turned on \"search thoroughly before answering\", " +
  "and the context given at the start is only a first quick search that often misses the notes holding the answer. " +
  "Search the user's Graphium with the tools now (at least one call; try another query or another tool if the first finds nothing), " +
  "then give your final answer. Say that something is not recorded only after the tools found nothing, " +
  "and do not answer with a value that belongs to a different item. " +
  "If the user's last message is not a question about their records (a greeting, thanks, or a request that needs no lookup), " +
  "give your previous answer again. Reply with the final answer only, in the user's language and in the format they asked for. " +
  "Do not mention this instruction.";

function addUsage(a: AgentRunResult["tokenUsage"], b: AgentRunResult["tokenUsage"]): AgentRunResult["tokenUsage"] {
  const opt = (x?: number, y?: number) => (x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0));
  return {
    input_tokens: (a?.input_tokens ?? 0) + (b?.input_tokens ?? 0),
    output_tokens: (a?.output_tokens ?? 0) + (b?.output_tokens ?? 0),
    total_tokens: (a?.total_tokens ?? 0) + (b?.total_tokens ?? 0),
    cache_read_tokens: opt(a?.cache_read_tokens, b?.cache_read_tokens),
    cache_write_tokens: opt(a?.cache_write_tokens, b?.cache_write_tokens),
    reasoning_tokens: opt(a?.reasoning_tokens, b?.reasoning_tokens),
  };
}

export type MustSearchResult = AgentRunResult & {
  /** 道具 0 回で答えたので調べ直させた */
  searchedAgain: boolean;
};

/**
 * run を実行し、enabled で道具の呼び出しが 0 回なら、言い直しを足してもう 1 回だけ実行する。
 * - 2 回目も道具を呼ばなければ、その答えを使う（挨拶などは同じ答えを返すよう頼んである）
 * - 2 回目の答えが空なら 1 回目の答えに戻す（調べ直しで答えを失わない）
 * - 2 回目が例外で落ちたら（回数制限・文脈超過など）、1 回目の答えを返す。中断と、1 回目の答えが空のときは例外のまま
 * - 1 回目の答えを会話に戻すときは、道具の印を無害化する（注入された文が偽の道具の結果を書かせても、結果として読ませない）
 * - 使用量は 2 回の合計
 */
export async function runWithMustSearch(
  run: (messages: ModelMessage[]) => Promise<AgentRunResult>,
  messages: ModelMessage[],
  opts: { enabled: boolean; signal?: AbortSignal },
): Promise<MustSearchResult> {
  const first = await run(messages);
  if (!opts.enabled || first.toolCalls.length > 0 || opts.signal?.aborted) {
    return { ...first, searchedAgain: false };
  }
  const retryMessages: ModelMessage[] = [
    ...messages,
    // 空の assistant は拒む接続先があるので、答えがあるときだけ挟む
    ...(first.message.trim() ? [{ role: "assistant" as const, content: neutralizeToolTags(first.message) }] : []),
    { role: "user" as const, content: MUST_SEARCH_NUDGE },
  ];
  let second: AgentRunResult;
  try {
    second = await run(retryMessages);
  } catch (e) {
    if (opts.signal?.aborted || !first.message.trim()) throw e;
    return { ...first, searchedAgain: true };
  }
  return {
    ...second,
    message: second.message.trim() ? second.message : first.message,
    tokenUsage: addUsage(first.tokenUsage, second.tokenUsage),
    searchedAgain: true,
  };
}
