// 書き換えの確認だけで聞く画面の呼び出しを、枠ごとに直列にさばける小さな部品（純粋。画面・通信は持たない）。
//
// 同じ形（サーバー × 道具名 × 引数の形）の呼び出しが続けて来たら、先のダイアログの答えを待ってから決める:
//   - 先で「開いている間は聞かない」が選ばれていれば、あとの呼び出しは聞かずに通る
//   - 選ばれていない・断られたときは、あとの呼び出しは自分で聞く（先の答えは流用しない）
//   - 待つ間に理由が変わったら（「今後確認しない」が選ばれた・URL が混ざったなど）、計算し直して決める
// 形の違う呼び出しは待たずに、それぞれ聞く。覚えた鍵は枠ごと（このゲートごと）で、保存しない。

import type { ApprovalReason } from "../../lib/mcp-tool-guard";
import { canApproveWhileOpen } from "./call-approval";

export type WhileOpenAnswer = { approved: boolean; whileOpen: boolean };

export function createWhileOpenGate() {
  const approved = new Set<string>();
  const inFlight = new Map<string, Promise<unknown>>();
  return {
    /** 覚えた鍵（テスト・判定用の読み取り） */
    has: (key: string) => approved.has(key),
    /**
     * @param key whileOpenKey の値。undefined（形を作れない）なら覚えず、直列にもせず毎回聞く
     * @param recheck 今の確認の理由を計算し直す（空なら確認なしで通す）
     * @param ask ダイアログで聞く（理由を渡す）
     * @param isClosed 枠が閉じたか（待ったあとに閉じていたら走らせない）
     * @returns 実行してよいか
     */
    async run(
      key: string | undefined,
      recheck: () => ApprovalReason[],
      ask: (reasons: ApprovalReason[]) => Promise<WhileOpenAnswer>,
      isClosed: () => boolean,
    ): Promise<boolean> {
      if (key !== undefined) {
        for (let prior = inFlight.get(key); prior; prior = inFlight.get(key)) await prior.catch(() => {});
      }
      if (isClosed()) throw new Error("The panel is closed");
      const reasons = recheck();
      if (reasons.length === 0) return true;
      const rememberable = key !== undefined && canApproveWhileOpen(reasons);
      if (rememberable && approved.has(key)) return true;
      // 覚えるのは待つ側が起きる前に済ませる（答えの連鎖の中で入れる）
      const p = ask(reasons)
        .catch((): WhileOpenAnswer => ({ approved: false, whileOpen: false }))
        .then((r) => {
          if (rememberable && r.approved && r.whileOpen) approved.add(key);
          return r;
        });
      if (rememberable) {
        const mine = p.then(() => undefined);
        inFlight.set(key, mine);
        void mine.then(() => {
          if (inFlight.get(key) === mine) inFlight.delete(key);
        });
      }
      const r = await p;
      if (r.approved && isClosed()) throw new Error("The panel is closed");
      return r.approved;
    },
  };
}
