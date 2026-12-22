// 素材に残っている AI との会話の数（素材ピークの印に使う）。
//
// 会話の実体は appData の `asset-chats:<fileId>`（asset-chat-store）。全画面の
// 「AI に質問」で話した分がここに残る。メッセージが 1 つも無い会話は数えない。
// 読めないとき・保存先が appData に対応していないときは 0（印を出さないだけ）。

import { useEffect, useState } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import { loadAssetChats } from "./asset-chat-store";

export function useAssetChatCount(fileId: string, enabled = true): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setCount(0);
      return;
    }
    let cancelled = false;
    setCount(0);
    loadAssetChats(getActiveProvider(), fileId)
      .then((chats) => {
        if (!cancelled) setCount(chats.filter((c) => c.messages.length > 0).length);
      })
      .catch(() => {
        if (!cancelled) setCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [fileId, enabled]);
  return count;
}
