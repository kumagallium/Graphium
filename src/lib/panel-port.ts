// MCP Apps の画面用サーバーのポート（サーバーと本体の CSP が同じ値を使うので、依存を持たないここに置く）

/** 画面用サーバーの既定ポート。環境変数 PANEL_PORT で変えられる（0 で待ち受けない）。
 *  選んだ理由: IANA のウェルノウン・登録ポートの代表的な用途と重ならず、OS の一時ポート帯
 *  （Linux 32768〜、macOS・Windows 49152〜）の外。Graphium の既存の口（3001・3002・5174・6006）や
 *  一般的な開発用ポート（3000・4173・5173・8000・8080・24678 など）とも別 */
export const DEFAULT_PANEL_PORT = 29517;

/** 環境変数から待ち受けポートを決める。0 は待ち受けない。不正な値は既定に戻さず「使えない」（黙って別のポートを開かない） */
export function resolvePanelPort(env: string | undefined): number | null {
  if (env === undefined || env === "") return DEFAULT_PANEL_PORT;
  if (!/^\d{1,5}$/.test(env)) return null;
  const n = Number(env);
  if (n === 0 || n > 65535) return null;
  return n;
}
