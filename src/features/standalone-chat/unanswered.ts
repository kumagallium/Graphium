// AI が未設定のまま送った質問の扱い。質問は会話に残し、下の失敗の案内（ChatFailureNotice）で
// 設定と送り直しを案内する。設定の窓や知らせは出さない。

import { loadStandaloneChatIndex, saveStandaloneChat } from "./store";
import type { StandaloneChat } from "./types";

/** 答えを待たずに会話を保存して、一覧に出す要約を返す */
export async function keepUnansweredChat(
  provider: Parameters<typeof saveStandaloneChat>[0],
  chat: StandaloneChat,
) {
  await saveStandaloneChat(provider, chat);
  return loadStandaloneChatIndex(provider);
}

/**
 * 失敗の案内の「再試行」で送り直す位置。失敗した問いが会話の最後の発言のときだけ
 * （その位置から送り直すので、質問は 2 件にならない）
 */
export function retryIndexOf(messages: ReadonlyArray<{ role: string; content: string }>, query: string): number | null {
  const last = messages[messages.length - 1];
  return last?.role === "user" && last.content === query ? messages.length - 1 : null;
}
