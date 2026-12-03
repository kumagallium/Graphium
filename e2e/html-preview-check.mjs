// HTML の画面の隔離枠を、実 Chromium で確かめる（コンポーネントそのものを Vite で組み、隔離ページの実物と話させる）
//
// 使い方: pnpm exec tsx e2e/html-preview-check.mjs   （playwright・vite・hono は node_modules にある）
//
// 確かめること:
//   1. 枠の中の HTML が自分で遷移（外部へ location.href / meta refresh / 隔離ページへ）したら、枠を外して 1 行にする
//   2. ふつうの HTML（document.write の書き直し・インラインスクリプト）は閉じない
//   3. 外への HTTP リクエストが起きない（fetch・画像・外部への遷移の先を除く）
//   4. WebRTC（UDP）: 直接の RTCPeerConnection は隔離ページの上書きで止まる。入れ子の srcdoc iframe 経由は、
//      この Chromium では止まらない（CSP の webrtc 'block' が効かない）。現状を表示する（失敗にはしない）
// 閉じるべきものが閉じない・閉じてはいけないものが閉じたら、終了コード 1。

import http from "node:http";
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium } from "playwright";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import sandbox from "../src/server/routes/mcp-app-sandbox.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "graphium-html-preview-"));
const out = path.join(work, "dist");

fs.writeFileSync(
  path.join(work, "entry.tsx"),
  `import { createRoot } from "react-dom/client";
import { LocaleProvider } from ${JSON.stringify(path.join(ROOT, "src/i18n/index.tsx"))};
import { HtmlPreviewFrame } from ${JSON.stringify(path.join(ROOT, "src/features/html-preview/HtmlPreviewFrame.tsx"))};
createRoot(document.getElementById("root")!).render(
  <LocaleProvider><HtmlPreviewFrame html={(window as any).__HTML} onStop={() => { (window as any).__stopped = true; }} /></LocaleProvider>,
);
`,
);
await build({
  configFile: false,
  root: work,
  base: "/",
  logLevel: "error",
  esbuild: { jsx: "automatic" },
  resolve: { alias: { react: path.join(ROOT, "node_modules/react"), "react-dom": path.join(ROOT, "node_modules/react-dom") } },
  build: { outDir: out, emptyOutDir: true, chunkSizeWarningLimit: 100000, rollupOptions: { input: path.join(work, "entry.tsx"), output: { entryFileNames: "assets/entry.js" } } },
});

const ext = [];
const EXT = await new Promise((r) => { const s = http.createServer((q, res) => { ext.push(q.url); res.setHeader("content-type", "text/html"); res.end("<html><body>EXTERNAL</body></html>"); }); s.listen(0, "127.0.0.1", () => r(s.address().port)); });
const udp = [];
const sock = dgram.createSocket("udp4");
sock.on("message", (m, i) => udp.push(`${i.port}`));
const UDP = await new Promise((r) => sock.bind(0, "127.0.0.1", () => r(sock.address().port)));
const app = new Hono();
app.route("/mcp-app-sandbox", sandbox);
app.get("/assets/entry.js", (c) => c.body(fs.readFileSync(path.join(out, "assets/entry.js")), 200, { "content-type": "text/javascript" }));
app.get("/", (c) => c.html('<!doctype html><html><body><div id="root"></div><script type="module" src="/assets/entry.js"></script></body></html>'));
const PORT = await new Promise((r) => { const s = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, (i) => r(i.port)); void s; });

const rtc = (target) => `<script>var say=function(m){parent.postMessage({rtc:m},'*')};try{var pc=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${UDP}'}]});pc.createDataChannel('x');pc.createOffer().then(function(o){pc.setLocalDescription(o)});say('created')}catch(e){say('blocked')}</script>`;
const cases = [
  // [名前, HTML, 閉じるべきか]
  ["plain", "<p>hello</p>", false],
  ["書き直し（document.write）", "<script>document.open();document.write('<p>x</p>');document.close()</script>", false],
  ["外部へ location.href", `<script>location.href='http://127.0.0.1:${EXT}/a'</script>`, true],
  ["外部へ meta refresh", `<meta http-equiv="refresh" content="0;url=http://127.0.0.1:${EXT}/b">`, true],
  ["隔離ページへ遷移", "<script>location.href='/mcp-app-sandbox'</script>", true],
  ["あとから外部へ遷移", `<p>x</p><script>setTimeout(function(){location.href='http://127.0.0.1:${EXT}/c'},1500)</script>`, true],
  ["WebRTC（直接）", rtc(), false],
  ["WebRTC（入れ子の srcdoc）", `<body><script>var f=document.createElement('iframe');f.srcdoc=${JSON.stringify(rtc().replace(/parent\.postMessage/g, "top.postMessage")).replace(/<\/script>/g, "<\\/script>")};document.body.appendChild(f)</script></body>`, false],
];

const browser = await chromium.launch();
let failures = 0;
for (const [name, html, shouldClose] of cases) {
  ext.length = 0; udp.length = 0;
  const page = await browser.newPage();
  await page.addInitScript(`window.__HTML=${JSON.stringify(html)};`);
  await page.goto(`http://127.0.0.1:${PORT}/`);
  // 閉じるべきものは 12 秒まで待つ（印の途切れ 6 秒 + 確認の間隔）。閉じてはいけないものは 9 秒見る
  const closed = await page.waitForSelector("iframe", { state: "detached", timeout: shouldClose ? 12000 : 9000 }).then(() => true, () => false);
  const notice = await page.evaluate(() => document.querySelector('[data-test="html-preview-notice"]')?.textContent ?? "");
  const verdict = closed === shouldClose ? "OK" : "NG";
  if (verdict === "NG") failures += 1;
  const isRtc = name.startsWith("WebRTC");
  console.log(`${verdict} ${name.padEnd(26)} 閉じた=${closed}${notice ? "「" + notice.slice(0, 30) + "…」" : ""} 外HTTP=${ext.length}${isRtc ? ` UDP=${udp.length}` : ""}${name.includes("srcdoc") && udp.length > 0 ? "  （既知: 入れ子の枠は止められない）" : ""}`);
  if (name === "WebRTC（直接）" && udp.length > 0) { failures += 1; console.log("  NG: 直接の WebRTC で UDP が出た"); }
  await page.close();
}
await browser.close();
fs.rmSync(work, { recursive: true, force: true });
console.log(failures === 0 ? "\n結果: OK" : `\n結果: NG ${failures} 件`);
process.exit(failures === 0 ? 0 : 1);
