// MCP Apps の隔離ページ（GET /mcp-app-sandbox）。/api の外に置く。
// 画面の iframe がここを開き、postMessage で HTML を受けて描く。CSP の sandbox で
// オリジンを不透明にし、パネルが許された通信先以外へ出られないようにする。

import { Hono } from "hono";

const app = new Hono();

const MAX_DOMAINS = 20;
// https://host[:port] / https://*.host[:port]（connect は wss://host[:port] も）。パスやクエリは許さない
const HOST_RE = "(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HTTPS_RE = new RegExp(`^https://(?:\\*\\.)?${HOST_RE}(?::\\d{1,5})?$`, "i");
const WSS_RE = new RegExp(`^wss://${HOST_RE}(?::\\d{1,5})?$`, "i");

// 内向きの名前になりやすい接尾辞（社内・家庭内のホストへ出さない）
const INTERNAL_SUFFIXES = [".local", ".internal", ".lan", ".home.arpa", ".localhost", ".corp", ".home", ".intranet", ".localdomain", ".test", ".example", ".invalid"];

/** 許してよいホストか（スキーム・ポートを除いた部分。先頭の "*." は付いたままでよい） */
function isAllowedHost(hostWithWildcard: string): boolean {
  const wildcard = hostWithWildcard.startsWith("*.");
  const host = (wildcard ? hostWithWildcard.slice(2) : hostWithWildcard).toLowerCase();
  const labels = host.split(".");
  // 単一ラベル（localhost・社内ホスト名・10 進の IP など）は捨てる。
  // ワイルドカードも "*." の後ろが 2 ラベル以上必要になる（https://*.com のような広い許可を作らない）
  if (labels.length < 2) return false;
  // IP リテラル（IPv4 は最後のラベルが数字だけ。IPv6 の [..] は正規表現の段階で通らない）
  if (/^\d+$/.test(labels[labels.length - 1])) return false;
  // 16 進・8 進の IPv4 形（0x7f.0.0.1 など）と、全ラベルが数字だけのもの
  if (labels.some((l) => /^0x/i.test(l)) || labels.every((l) => /^\d+$/.test(l))) return false;
  if (host === "localhost" || INTERNAL_SUFFIXES.some((suf) => host.endsWith(suf))) return false;
  return true;
}

/** ポートは 1〜65535 だけ */
function isValidPort(v: string): boolean {
  const m = /:(\d{1,5})$/.exec(v);
  if (!m) return true;
  const n = Number(m[1]);
  return n >= 1 && n <= 65535;
}

/** "https://host:port" / "wss://host" から先頭の "*." を含むホスト部分を取り出す */
function hostPart(v: string): string {
  return v.replace(/^[a-z]+:\/\//i, "").replace(/:\d{1,5}$/, "");
}

/** カンマ区切りを検証して許す形だけ残す（それ以外は黙って捨てる） */
export function sanitizeDomains(raw: string | undefined, allowWss: boolean): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const v = part.trim();
    if (!v) continue;
    if ((HTTPS_RE.test(v) || (allowWss && WSS_RE.test(v))) && isValidPort(v) && isAllowedHost(hostPart(v))) {
      if (!out.includes(v)) out.push(v);
    }
    if (out.length >= MAX_DOMAINS) break;
  }
  return out;
}

const PAGE = `<!doctype html>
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
  parent.postMessage({ type: "graphium:mcp-sandbox-ready", token: token }, "*");
})();
</script>
</body></html>`;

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
  return new Response(PAGE, {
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
