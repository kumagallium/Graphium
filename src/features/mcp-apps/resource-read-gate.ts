// 画面（パネル）が resources/read・resources/list を使うとき、使ってよいかを決める関所（1 つの枠につき 1 つ作る）
//   - `ui://` で始まる読み出しは確認なしで通す
//   - それ以外の読み出しは「読む先」（classifyResourceRead の key）ごとに利用者へ聞く。許したら、この枠の間は聞き直さない。
//     答えを待っている間に同じ読む先の要求が続いても、聞くのは 1 回で同じ答えを使う
//   - 断った読む先も、この枠の間は断りとして覚える（聞き直して根負けさせない）
//   - 一覧（ui:// 以外の項目を含むとき）も、この枠で 1 回だけ聞く
//   - 聞く回数（読み出し・一覧の合計）は 1 つの枠で 3 回まで。超えたら以後は聞かずに止める（"limit"。利用者の断りとは区別する）
//   - 枠を閉じたら dispose() で、出ているダイアログを取り下げる（以後の要求は "closed"）。
//   覚えは枠の中だけ（保存しない）。枠を作り直すと消える

import { classifyResourceRead, RESOURCE_ASK_MAX_PER_FRAME } from "../../lib/mcp-app-resource-read";

/** ok = 通す / declined = 利用者が断った（過去の断りを含む）/ limit = 聞く回数の上限で止めた / closed = 枠が閉じた・読ませない URI */
export type ResourceGateAnswer = "ok" | "declined" | "limit" | "closed";

/** 聞く内容: 読み出し（実際に要求された URI）か、一覧 */
export type ResourceAskInfo = { uri: string } | { list: true };

export type ResourceReadGate = {
  /** resources/read の 1 件 */
  (uri: string): Promise<ResourceGateAnswer>;
  /** resources/list の結果に ui:// 以外が含まれるとき、見せてよいか（その枠で 1 回だけ聞く） */
  list(): Promise<ResourceGateAnswer>;
  /** 枠を閉じるとき: 出ているダイアログを取り下げ、以後は止める */
  dispose(): void;
};

/** ask は利用者に聞く関数（signal は枠を閉じたとき中断される）。例外は断りとして扱う */
export function createResourceReadGate(ask: (info: ResourceAskInfo, signal: AbortSignal) => Promise<boolean>): ResourceReadGate {
  const answers = new Map<string, Promise<boolean>>();
  const ctrl = new AbortController();
  let asked = 0;
  const askOnce = async (key: string, info: ResourceAskInfo): Promise<ResourceGateAnswer> => {
    let answer = answers.get(key);
    if (!answer) {
      if (asked >= RESOURCE_ASK_MAX_PER_FRAME) return "limit";
      asked++;
      answer = ask(info, ctrl.signal).catch(() => false);
      answers.set(key, answer);
    }
    const ok = await answer;
    if (ctrl.signal.aborted) return "closed";
    return ok ? "ok" : "declined";
  };
  const gate = (async (uri: string) => {
    if (ctrl.signal.aborted) return "closed";
    const decision = classifyResourceRead(uri);
    if (!decision) return "closed";
    if (decision.kind === "free") return "ok";
    return askOnce(decision.key, { uri: decision.uri });
  }) as ResourceReadGate;
  gate.list = async () => {
    if (ctrl.signal.aborted) return "closed";
    return askOnce("list:", { list: true });
  };
  gate.dispose = () => ctrl.abort();
  return gate;
}
