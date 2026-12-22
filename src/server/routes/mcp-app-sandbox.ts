// MCP Apps の隔離ページ（GET /mcp-app-sandbox）。/api の外に置く。
// 画面の iframe がここを開き、postMessage で HTML を受けて描く。CSP の sandbox で
// オリジンを不透明にし、パネルが許された通信先以外へ出られないようにする。
// ページと CSP の中身は services/sandbox-page.ts。

import { Hono } from "hono";
import { sanitizeDomains } from "../services/panel-domains.js";
import { buildSandboxCsp, buildSandboxPage } from "../services/sandbox-page.js";

const app = new Hono();

// 宣言ドメインの検査規則は services/panel-domains.ts（専用オリジンの画面用サーバーと共通）
export { sanitizeDomains };

app.get("/", (c) => {
  const connect = sanitizeDomains(c.req.query("connect"), true);
  const resource = sanitizeDomains(c.req.query("resource"), false);
  const csp = buildSandboxCsp({ connect, resource }, { kind: "opaque" });
  return new Response(buildSandboxPage(), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      // DNS の先読みを止める強化（これで外への道が止まると主張するものではない）
      "X-DNS-Prefetch-Control": "off",
      "Cache-Control": "no-store",
    },
  });
});

export default app;
