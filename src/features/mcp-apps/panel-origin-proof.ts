// 専用オリジンの隔離ページ（画面用サーバー）が ready に付ける proof を、親が照合する。
// 親は鍵を持たない。認証済みの API（/api/mcp-apps/panel-origin/nonce）で受け取った期待値と比べるだけ。
// McpAppPanel の ready 処理が panelReadyVerdict（panel-frame.ts）経由で使う。

/** ready の送り元オリジン・proof の両方が期待どおりか。どちらかが欠ける・違うなら false */
export function panelReadyIsTrusted(args: {
  eventOrigin: string;
  expectedOrigin: string;
  givenProof: unknown;
  expectedProof: string;
}): boolean {
  if (args.eventOrigin !== args.expectedOrigin) return false;
  const given = args.givenProof;
  if (typeof given !== "string" || given.length !== args.expectedProof.length || given.length === 0) return false;
  // 長さが同じ間は全文字を見る（早期に抜けない）
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ args.expectedProof.charCodeAt(i);
  return diff === 0;
}
