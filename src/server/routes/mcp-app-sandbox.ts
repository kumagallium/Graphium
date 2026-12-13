// MCP Apps の隔離ページ（GET /mcp-app-sandbox）。/api の外に置く。
// 画面の iframe がここを開き、postMessage で HTML を受けて描く。CSP の sandbox で
// オリジンを不透明にし、パネルが許された通信先以外へ出られないようにする。

import { Hono } from "hono";
import { sanitizeDomains } from "../services/panel-domains.js";

const app = new Hono();

// 宣言ドメインの検査規則は services/panel-domains.ts（専用オリジンの画面用サーバーと共通）
export { sanitizeDomains };

/**
 * 隔離ページの HTML。proof を渡すと ready に付ける（専用オリジンの画面用サーバーが使う。panel-server.ts）。
 * proof は HMAC の確認用で、親だけが期待値を持つ。渡さなければ今までどおり
 */
export function buildSandboxPage(proof?: string): string {
  const proofField = proof ? `, proof: ${JSON.stringify(proof)}` : "";
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="x-dns-prefetch-control" content="off"><title>MCP App</title></head>
<body>
<script>
(function () {
  var parent = window.parent;
  // この枠の持ち主の目印。HTML を書く前の、この関数の中だけが知っている（枠の中の HTML のスクリプトからは読めない）。
  // 別のページへ遷移した枠は新しい Window になるので、この目印を返せない（親はそれで遷移を見分ける）
  var token = "";
  try {
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    for (var i = 0; i < bytes.length; i++) token += ("0" + bytes[i].toString(16)).slice(-2);
  } catch (e) {
    token = String(Math.random()).slice(2) + String(Date.now());
  }
  // WebRTC は connect-src で止まらない（UDP が外へ出る）。CSP の webrtc 'block' に加えて、HTML を書く前に
  // 書き換え不可で潰す（document.open は同じ Window を保つ）
  ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCSessionDescription", "RTCIceCandidate", "RTCRtpSender", "RTCRtpReceiver", "RTCRtpTransceiver", "RTCSctpTransport", "RTCDtlsTransport", "RTCIceTransport"].forEach(function (name) {
    try {
      Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });
    } catch (e) {}
  });
  var received = false;
  window.addEventListener("message", function (event) {
    if (event.source !== parent) return;
    var data = event.data;
    if (!data) return;
    if (received) return;
    if (data.type !== "graphium:mcp-sandbox-html" || typeof data.html !== "string") return;
    received = true;
    document.open();
    document.write(data.html);
    document.close();
    // 生きている印。HTML を書いたあとも、この Window が残る限り打ち続ける（document.open はタイマーを残す）。
    // 別のページへ遷移した枠は新しい Window になり、この目印を打てない。目印は HTML のスクリプトからは読めない
    var beat = function () {
      parent.postMessage({ type: "graphium:mcp-sandbox-alive", token: token }, "*");
    };
    beat();
    setInterval(beat, 1000);
  });
  parent.postMessage({ type: "graphium:mcp-sandbox-ready", token: token${proofField} }, "*");
})();
</script>
</body></html>`;
}

app.get("/", (c) => {
  const connect = sanitizeDomains(c.req.query("connect"), true);
  const resource = sanitizeDomains(c.req.query("resource"), false).join(" ");
  const r = resource ? ` ${resource}` : "";
  const csp = [
    "sandbox allow-scripts allow-forms",
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:${r}`,
    `style-src 'unsafe-inline' blob: data:${r}`,
    `img-src data: blob:${r}`,
    `font-src data: blob:${r}`,
    `media-src data: blob:${r}`,
    "worker-src blob:",
    `connect-src ${connect.length > 0 ? connect.join(" ") : "'none'"}`,
    "frame-src 'none'",
    "form-action 'none'",
    // WebRTC（STUN などで UDP が外へ出る）。connect-src では止まらない
    "webrtc 'block'",
    "base-uri 'none'",
  ].join("; ");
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
