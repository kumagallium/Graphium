// MCP Apps・カスタムブロック・HTML のプレビューを描く隔離ページと、その CSP の正本（純粋関数）。
//
// 隔離ページを出す口は 1 つではない（/mcp-app-sandbox・専用オリジンの panel-server.ts）。守りの決まりが口ごとに
// ずれないよう、ページと CSP はここだけで組み立てる。Node.js にも Hono にも頼らない
// （sidecar の無い端末向けに、ビルド時に書き出して使えるようにするため）。
// 宣言ドメインは、呼ぶ側が services/panel-domains.ts で検査してから渡す。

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

/** 検査済みの宣言（通信してよい先・読み込んでよい先） */
export type SandboxDomains = { connect: readonly string[]; resource: readonly string[] };

/**
 * 隔離ページの CSP。
 *  - opaque: 不透明なオリジンの枠（/mcp-app-sandbox と、iPad の口 src-tauri/src/sandbox_host.rs）。
 *    iPad では、枠に入れてよい親（ancestors）も絞る
 *  - origin: 専用オリジンの枠（panel-server.ts）。オリジンが乱数のホストなので allow-same-origin を許し、
 *    宣言した resource の Worker と入れ子の iframe も許す。枠に入れてよい親（ancestors）を絞る
 */
export function buildSandboxCsp(
  { connect, resource }: SandboxDomains,
  mode: { kind: "opaque"; ancestors?: readonly string[] } | { kind: "origin"; ancestors: readonly string[] },
): string {
  const origin = mode.kind === "origin";
  const r = resource.length > 0 ? ` ${resource.join(" ")}` : "";
  return [
    // 枠の属性が落ちても popups・top-navigation を開かないよう、ヘッダーにも残す
    origin ? "sandbox allow-scripts allow-same-origin allow-forms" : "sandbox allow-scripts allow-forms",
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:${r}`,
    `style-src 'unsafe-inline' blob: data:${r}`,
    `img-src data: blob:${r}`,
    `font-src data: blob:${r}`,
    `media-src data: blob:${r}`,
    // 'self' は付けない（ネットワーク URL の Worker は作成元の CSP に縛られない）
    // iPad の不透明な枠（ancestors あり）にも宣言した resource を足す: blob: の Worker が import するファイルを
    // WebKit は worker-src で見る（Cesium の計算役が動かない）。別オリジンの URL から直接は、不透明な枠では作れない
    `worker-src blob:${origin || mode.ancestors ? r : ""}`,
    `connect-src ${connect.length > 0 ? connect.join(" ") : "'none'"}`,
    // 入れ子の iframe は、専用オリジンのときに宣言した resource だけ
    `frame-src ${origin && resource.length > 0 ? resource.join(" ") : "'none'"}`,
    "form-action 'none'",
    // WebRTC（STUN などで UDP が外へ出る）。connect-src では止まらない
    "webrtc 'block'",
    "base-uri 'none'",
    ...(mode.ancestors ? [`frame-ancestors ${mode.ancestors.join(" ")}`] : []),
  ].join("; ");
}
