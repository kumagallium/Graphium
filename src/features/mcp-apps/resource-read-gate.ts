// 画面（パネル）が resources/read で読もうとしたとき、読んでよいかを決める関所（1 つの枠につき 1 つ作る）
//   - ui:// は確認なしで通す
//   - それ以外は「読む先」（classifyResourceRead の key）ごとに利用者へ聞く。許したら、この枠の間は聞き直さない。
//     答えを待っている間に同じ読む先の要求が続いても、聞くのは 1 回で同じ答えを使う
//   - 断ったら覚えない（次の要求ではまた聞く）。枠を作り直すと覚えは消える（保存しない）

import { classifyResourceRead } from "../../lib/mcp-app-resource-read";

export type ResourceReadGate = (uri: string) => Promise<boolean>;

/** ask は利用者に聞く関数（display は見せる読む先）。例外は断りとして扱う */
export function createResourceReadGate(ask: (info: { uri: string; display: string }) => Promise<boolean>): ResourceReadGate {
  const answers = new Map<string, Promise<boolean>>();
  return async (uri) => {
    const decision = classifyResourceRead(uri);
    if (!decision) return false;
    if (decision.kind === "free") return true;
    let answer = answers.get(decision.key);
    if (!answer) {
      answer = ask({ uri, display: decision.display }).catch(() => false);
      answers.set(decision.key, answer);
    }
    const approved = await answer;
    // 断ったら覚えない（待っていた要求は同じく断る）
    if (!approved && answers.get(decision.key) === answer) answers.delete(decision.key);
    return approved;
  };
}
