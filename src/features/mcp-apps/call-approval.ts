// パネルからの道具の呼び出しに、チャットと同じ承認の決まりを当てる（純粋関数。画面・通信は持たない）
//
// サーバー側の isApprovalExempt（src/server/services/tool-approval.ts）と同じ規則:
//   - 利用者が「今後確認しない」と決めたサーバー（skipApproval）の道具は確認しない
//   - 「確認なしの道具の一覧」（approvalFreeTools）を持つサーバーは、一覧にある名前だけ確認しない
//   - それ以外は readOnlyHint が true の道具だけ確認しない（印の無い道具は書き換えるとみなす）
// 免除は名前で照合するので、同名のサーバーが複数あるときは免除を付けない。

/** 設定に登録された MCP サーバーのうち、承認の判定に使う部分 */
export type ApprovalServerSetting = { name: string; skipApproval?: boolean; approvalFreeTools?: readonly string[] };

/** /api/mcp-apps/resource が返す、そのサーバーの道具の注釈 */
export type PanelToolMeta = { name: string; title?: string; readOnly?: boolean; visibility?: ("model" | "app")[] };

/** パネルが呼ぼうとしている道具に、実行前の確認が要るか */
export function panelToolNeedsApproval(
  servers: readonly ApprovalServerSetting[],
  serverName: string,
  toolName: string,
  tools: readonly PanelToolMeta[] | undefined,
): boolean {
  const same = servers.filter((s) => s.name === serverName);
  if (same.length === 1) {
    const setting = same[0];
    if (setting.skipApproval) return false;
    if (setting.approvalFreeTools && setting.approvalFreeTools.length > 0) {
      return !setting.approvalFreeTools.includes(toolName);
    }
  }
  // 道具の注釈が分からないときは、書き換えるかもしれないものとして確認する
  const meta = tools?.find((t) => t.name === toolName);
  return meta?.readOnly !== true;
}
