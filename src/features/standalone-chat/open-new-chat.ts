// 送る前の新しい会話を開く（取り込み完了の「AI に聞く」）。
//
// ほかの経路は作ってすぐ送るので送信が保存してくれるが、こちらは利用者が書くまで送らない。
// URL（#chats/<id>）からの復元は保存済みの会話を読むので、戻る・再読み込みで
// 添えた参照ごと残るように、ここで先に保存する。

import type { StorageProvider } from "../../lib/storage/types";
import { loadStandaloneChatIndex, saveStandaloneChat } from "./store";
import type { StandaloneChat, StandaloneChatSummary } from "./types";

/** URL に載せて保存し、読み直した一覧を返す */
export async function keepNewChatAtUrl(
  provider: StorageProvider,
  chat: StandaloneChat,
  navigate: (route: { view: "chat"; chatId: string }) => void,
): Promise<StandaloneChatSummary[]> {
  navigate({ view: "chat", chatId: chat.id });
  await saveStandaloneChat(provider, chat);
  return loadStandaloneChatIndex(provider);
}
