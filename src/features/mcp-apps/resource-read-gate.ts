// 画面（パネル）が resources/read で読もうとしたとき、読んでよいかを決める関所（1 つの枠につき 1 つ作る）
//   - `ui://` で始まるものは確認なしで通す
//   - それ以外は「読む先」（classifyResourceRead の key）ごとに利用者へ聞く。許したら、この枠の間は聞き直さない。
//     答えを待っている間に同じ読む先の要求が続いても、聞くのは 1 回で同じ答えを使う
//   - 断った読む先も、この枠の間は断りとして覚える（聞き直して根負けさせない）
//   - 聞く回数は 1 つの枠で 3 回まで。超えたら以後は聞かずに断る
//   - 枠を閉じたら dispose() で、出ているダイアログを取り下げる（以後の要求は断る）。
//   覚えは枠の中だけ（保存しない）。枠を作り直すと消える

import { classifyResourceRead, RESOURCE_ASK_MAX_PER_FRAME } from "../../lib/mcp-app-resource-read";

export type ResourceReadGate = {
  (uri: string): Promise<boolean>;
  /** 枠を閉じるとき: 出ているダイアログを取り下げ、以後は断る */
  dispose(): void;
};

/** ask は利用者に聞く関数（uri は実際に要求された URI。signal は枠を閉じたとき中断される）。例外は断りとして扱う */
export function createResourceReadGate(
  ask: (info: { uri: string }, signal: AbortSignal) => Promise<boolean>,
): ResourceReadGate {
  const answers = new Map<string, Promise<boolean>>();
  const ctrl = new AbortController();
  let asked = 0;
  const gate = (async (uri: string) => {
    if (ctrl.signal.aborted) return false;
    const decision = classifyResourceRead(uri);
    if (!decision) return false;
    if (decision.kind === "free") return true;
    let answer = answers.get(decision.key);
    if (!answer) {
      if (asked >= RESOURCE_ASK_MAX_PER_FRAME) return false;
      asked++;
      answer = ask({ uri: decision.uri }, ctrl.signal).catch(() => false);
      answers.set(decision.key, answer);
    }
    return answer;
  }) as ResourceReadGate;
  gate.dispose = () => ctrl.abort();
  return gate;
}
