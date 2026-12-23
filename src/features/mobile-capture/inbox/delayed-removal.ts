// まだ送っていない捕獲物の「少し待ってから消す」状態の扱い。
//
// ゴミ箱を押してもすぐには消さない。待っている間は送信の対象から外し（onHold）、
// 「元に戻す」か、画面を離れた・アプリを閉じたときは消さずに戻す（onRelease）。
// 消すのは待ち時間が経ちきったときだけ — 迷ったら残す側に倒す（撮り直せないものがある）。
// 状態は持ち帰らない（メモリだけ）ので、途中でアプリが終わればそのまま残る。

export const REMOVAL_DELAY_MS = 6000;

export type DelayedRemovalOptions = {
  /** 送信の対象から外す。すでに送り始めていて外せなければ false。 */
  hold: (id: string) => boolean;
  /** 送信の対象に戻す。 */
  release: (id: string) => void;
  /** 本当に消す。 */
  remove: (id: string) => Promise<void>;
  /** 待っている id の集合が変わった。 */
  onChange: (ids: ReadonlySet<string>) => void;
  delayMs?: number;
};

export type DelayedRemoval = {
  request: (id: string) => void;
  undo: (id: string) => void;
  /** 待っている分をすべて取り消す（消さない）。 */
  cancelAll: () => void;
};

export function createDelayedRemoval({
  hold,
  release,
  remove,
  onChange,
  delayMs = REMOVAL_DELAY_MS,
}: DelayedRemovalOptions): DelayedRemoval {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** 画面に「削除しました」と出している id（消し終わるまで残す。行が一瞬戻らないように） */
  const shown = new Set<string>();

  const drop = (id: string) => {
    shown.delete(id);
    release(id);
    onChange(new Set(shown));
  };

  const undo = (id: string) => {
    const timer = timers.get(id);
    if (timer === undefined) return; // もう消し始めている
    clearTimeout(timer);
    timers.delete(id);
    drop(id);
  };

  return {
    request: (id) => {
      if (shown.has(id) || !hold(id)) return;
      shown.add(id);
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          void remove(id)
            .catch((err) => {
              console.error("push queue remove failed:", err instanceof Error ? err.message : err);
            })
            .finally(() => drop(id));
        }, delayMs),
      );
      onChange(new Set(shown));
    },
    undo,
    cancelAll: () => {
      for (const id of [...timers.keys()]) undo(id);
    },
  };
}
