// 質問を送る前の準備（本文・添付の読み込み、横断検索）を、途中で止められるようにする。
// AI への送信（chat-run-manager の run）はまだ始まっていないので、run の停止では止まらない。

export type SendPreparation = {
  /** 準備の間に「停止」が押されたか。送る直前に見る */
  readonly stopped: boolean;
  /** 準備が終わった（送った・失敗した）。以後の「停止」はこの準備に効かない */
  end: () => void;
};

export function createSendPreparations() {
  const active = new Set<{ chatId: string; stopped: boolean }>();
  return {
    begin(chatId: string): SendPreparation {
      // 同じ会話で止めてすぐ送り直すと 2 つ並ぶので、会話ごとではなく 1 回ごとに持つ
      const entry = { chatId, stopped: false };
      active.add(entry);
      return {
        get stopped() {
          return entry.stopped;
        },
        end: () => {
          active.delete(entry);
        },
      };
    },
    /** この会話の準備を止める。止めたものがあれば true */
    stop(chatId: string): boolean {
      let any = false;
      for (const entry of active) {
        if (entry.chatId !== chatId) continue;
        entry.stopped = true;
        active.delete(entry);
        any = true;
      }
      return any;
    },
  };
}
