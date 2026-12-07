// パネルからの道具の呼び出しに、チャットと同じ承認の決まりを当てる（純粋関数。画面・通信は持たない）
//
// サーバー側の approvalReasons（src/server/services/tool-approval.ts）と同じ規則:
//   - writes: 書き換えるかもしれない道具
//       - 利用者が「今後確認しない」と決めたサーバー（skipApproval）の道具は確認しない
//       - 「確認なしの道具の一覧」（approvalFreeTools）を持つサーバーは、一覧にある名前だけ確認しない
//       - それ以外は readOnlyHint が true の道具だけ確認しない（印の無い道具は書き換えるとみなす）
//   - url: URL を受け取る道具か、渡す値に URL がある。上の免除に関係なく確認する
//   - changed: 前回確かめたときから中身が変わった道具（端末の記録と比べる）
// 免除は名前で照合するので、同名のサーバーが複数あるときは免除を付けない。

import { findUrlsInValue, type ApprovalReason } from "../../lib/mcp-tool-guard";

/** 設定に登録された MCP サーバーのうち、承認の判定に使う部分 */
export type ApprovalServerSetting = { name: string; skipApproval?: boolean; approvalFreeTools?: readonly string[] };

/** /api/mcp-apps/resource が返す、そのサーバーの道具の注釈 */
export type PanelToolMeta = {
  name: string;
  title?: string;
  readOnly?: boolean;
  visibility?: ("model" | "app")[];
  takesUrl?: boolean;
  fingerprint?: string;
};

/**
 * 端末に記録した、確かめ済みの指紋を引く（tool-fingerprints.ts の knownToolFingerprint）。
 * undefined は記録の無いサーバー（比べない）、null は増えたばかりで確かめていない道具
 */
export type KnownFingerprintLookup = (server: string, tool: string) => string | null | undefined;

/** 書き換えの確認が要るか（「今後確認しない」・確認なしの道具の一覧・readOnlyHint を見る） */
function needsWriteApproval(
  servers: readonly ApprovalServerSetting[],
  serverName: string,
  toolName: string,
  meta: PanelToolMeta | undefined,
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
  return meta?.readOnly !== true;
}

/** パネルが呼ぼうとしている道具を確かめる理由（空なら確かめずに呼ぶ）と、渡す値の中の URL */
export function panelToolApproval(
  servers: readonly ApprovalServerSetting[],
  serverName: string,
  toolName: string,
  tools: readonly PanelToolMeta[] | undefined,
  args: unknown,
  known?: KnownFingerprintLookup,
): { reasons: ApprovalReason[]; urls: string[]; fingerprint?: string } {
  const meta = tools?.find((t) => t.name === toolName);
  const reasons: ApprovalReason[] = [];
  if (needsWriteApproval(servers, serverName, toolName, meta)) reasons.push("writes");
  const scan = findUrlsInValue(args);
  if (meta?.takesUrl || scan.urls.length > 0 || scan.unsure) reasons.push("url");
  if (known && meta?.fingerprint) {
    const before = known(serverName, toolName);
    if (before !== undefined && before !== meta.fingerprint) reasons.push("changed");
  }
  return { reasons, urls: scan.urls, ...(meta?.fingerprint ? { fingerprint: meta.fingerprint } : {}) };
}

/** パネルが呼ぼうとしている道具に、実行前の確認が要るか（panelToolApproval の理由が 1 つ以上） */
export function panelToolNeedsApproval(
  servers: readonly ApprovalServerSetting[],
  serverName: string,
  toolName: string,
  tools: readonly PanelToolMeta[] | undefined,
  args?: unknown,
  known?: KnownFingerprintLookup,
): boolean {
  return panelToolApproval(servers, serverName, toolName, tools, args, known).reasons.length > 0;
}
