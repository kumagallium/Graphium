// 実行前の確認で「今後確認しない」を出してよいか。
//
// 「今後確認しない」はサーバーの書き換える道具の確認を省く設定。URL へ送るかもしれない確認と、
// 前回から中身が変わった確認は覚えない（覚えても次も聞くので、チェックを出すと誤解させる）。

import type { ToolApprovalRequest } from "./tool-approval";

/** 書き換えの確認だけのときに true（理由の省略は書き換えだけとみなす） */
export function canRememberApproval(request: Pick<ToolApprovalRequest, "reasons" | "resourceUri" | "resourceList">): boolean {
  // リソースの読み出しの確認は、サーバーの設定では覚えない（枠ごとに聞く）
  if (request.resourceUri !== undefined || request.resourceList) return false;
  const reasons = request.reasons && request.reasons.length > 0 ? request.reasons : ["writes"];
  return reasons.every((r) => r === "writes");
}
