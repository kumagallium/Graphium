// Mermaid の描画で外への読み込みが起きないことを、実 Chromium で確かめる
//
// 使い方: node e2e/mermaid-leak-check.mjs   （playwright と vite は node_modules にある。dist は無くてもよい）
//
// 背景: mermaid.render は描画の間、SVG を生きた DOM に置いて測る。その間に、図の中の画像
// （`A@{ img: "http://…" }`）や CSS の url() が外へ読み込みに行く。src/lib/mermaid-render.ts は
// mermaid を丸ごと、CSP 付きの見えない iframe の中で動かして止める（lib/mermaid-frame-entry.ts）。
// アプリと同じ Vite の設定（worker の出力）で、描画部品（renderMermaid）を入れた小さなページを組み、次を確かめる:
//   1. 保護なしで mermaid.render を直接呼ぶと、攻撃用の文で外へのリクエストが起きる（検査が空振りしていない証拠）
//   2. renderMermaid（保護あり）では、同じ文でも外へのリクエストが 0 件（図は描かれ、blockedExternal が付く）
//   3. ふつうの図（Docker image: nginx・数式・C:\data・シーケンス図の URL）が描け、blockedExternal が付かない
//   4. Web と Tauri の CSP の下でも、枠（about:blank の同一オリジン iframe と専用 bundle）が動き、親の文書で違反が 0 件
// 外へのリクエストが 1 件でもあれば、終了コード 1。

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, loadConfigFromFile } from "vite";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "graphium-mermaid-leak-"));
const out = path.join(work, "dist");

// ── 1. 描画部品を、アプリと同じ worker の設定で組む（専用 bundle は ?worker&url で別ファイルになる） ──
fs.writeFileSync(
  path.join(work, "entry.ts"),
  `import * as R from ${JSON.stringify(path.join(ROOT, "src/lib/mermaid-render.ts"))};
(window as any).R = R;
(window as any).loadM = async () => (await import("mermaid")).default;
`,
);
const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, path.join(ROOT, "vite.config.ts"));
await build({
  configFile: false,
  root: work,
  base: "/",
  logLevel: "error",
  worker: loaded.config.worker,
  build: {
    outDir: out,
    emptyOutDir: true,
    chunkSizeWarningLimit: 100000,
    rollupOptions: { input: path.join(work, "entry.ts"), output: { entryFileNames: "assets/entry.js" } },
  },
  resolve: { alias: { mermaid: path.join(ROOT, "node_modules/mermaid") } },
});

// ── CSP ──
const tauriCsp = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/tauri.conf.json"), "utf8")).app.security.csp;
let webCsp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: https: http:; connect-src 'self' https: blob: data:; worker-src 'self' blob:; frame-src 'self' blob:; object-src blob:; base-uri 'self'";
const distHtml = path.join(ROOT, "dist/index.html");
if (fs.existsSync(distHtml)) {
  const m = fs.readFileSync(distHtml, "utf8").match(/http-equiv="Content-Security-Policy" content="([^"]*)"/);
  if (m) webCsp = m[1];
}
const tauriMacCsp = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/tauri.macos.conf.json"), "utf8")).app.security.csp;
const csps = { none: "", web: webCsp, tauri: tauriCsp, tauriMac: tauriMacCsp };

// ── サーバー: ページ側（同じオリジン）と、外のつもりのサーバー ──
const leaked = [];
const outside = http.createServer((req, res) => {
  leaked.push(req.url);
  res.writeHead(200, { "content-type": "image/svg+xml", "access-control-allow-origin": "*" });
  res.end('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
});
await new Promise((r) => outside.listen(0, "127.0.0.1", r));
const OUT_PORT = outside.address().port;

// dist の枠の専用 bundle の場所
const distFrameDir = path.join(ROOT, "dist/assets/mermaid-frame");
const distEntry = fs.existsSync(distFrameDir) ? fs.readdirSync(distFrameDir).find((f) => /^mermaid-frame-entry-.*\.js$/.test(f)) : undefined;
// 親の描画部品（mermaid-render.ts）と同じ手順で枠を作り、1 つ描かせる
const distTestJs = `
const CSP = ${JSON.stringify("default-src 'none'; script-src 'self'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'")};
const iframe = document.createElement("iframe");
iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:1200px;height:800px;border:0;visibility:hidden;";
document.body.appendChild(iframe);
const win = iframe.contentWindow, doc = iframe.contentDocument;
const result = new Promise((resolve) => window.addEventListener("message", (e) => {
  if (e.source !== win) return;
  if (e.data.type === "ready") win.postMessage({ type: "render", id: 1, source: "flowchart TD\\n A[Docker image: nginx] --> B", config: { startOnLoad: false, securityLevel: "strict", theme: "default" } }, window.origin);
  if (e.data.type === "result" || e.data.type === "error") resolve(e.data);
}));
const meta = doc.createElement("meta"); meta.httpEquiv = "Content-Security-Policy"; meta.content = CSP; doc.head.appendChild(meta);
const sc = doc.createElement("script"); sc.type = "module"; sc.src = ${JSON.stringify(distEntry ? "/Graphium/assets/mermaid-frame/" + distEntry : "")}; doc.head.appendChild(sc);
window.__distResult = await Promise.race([result, new Promise((r) => setTimeout(() => r({ type: "timeout" }), 20000))]);
`;
const indexHtml = '<!doctype html><html><head></head><body><script type="module" src="/assets/entry.js"></script></body></html>';
const site = http.createServer((req, res) => {
  const u = req.url.split("?")[0];
  const variant = /^\/page-(none|web|tauri)$/.exec(u)?.[1];
  if (variant) {
    const meta = csps[variant] ? `<meta http-equiv="Content-Security-Policy" content="${csps[variant]}">` : "";
    res.setHeader("content-type", "text/html");
    return res.end(indexHtml.replace("<head>", `<head>${meta}`));
  }
  // 本物の dist（あれば）。枠の専用 bundle を、Web / Tauri の CSP の下で実際に動かす
  const dv = /^\/dist-page-(web|tauri|tauriMac)$/.exec(u)?.[1];
  if (dv) {
    res.setHeader("content-type", "text/html");
    return res.end(`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${csps[dv]}"></head><body><script type="module" src="/dist-test.js"></script></body></html>`);
  }
  if (u === "/dist-test.js") {
    res.setHeader("content-type", "text/javascript");
    return res.end(distTestJs);
  }
  if (u.startsWith("/Graphium/")) {
    const df = path.join(ROOT, "dist", u.slice("/Graphium/".length));
    if (!df.startsWith(path.join(ROOT, "dist")) || !fs.existsSync(df) || fs.statSync(df).isDirectory()) { res.statusCode = 404; return res.end(); }
    res.setHeader("content-type", df.endsWith(".js") ? "text/javascript" : "application/octet-stream");
    return res.end(fs.readFileSync(df));
  }
  const f = path.join(out, u);
  if (!f.startsWith(out) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
  res.setHeader("content-type", f.endsWith(".js") ? "text/javascript" : "application/octet-stream");
  res.end(fs.readFileSync(f));
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const SITE_PORT = site.address().port;

const L = `http://127.0.0.1:${OUT_PORT}`;
// 同じ URL は 2 回目をブラウザが覚えて取りに行かないので、直接 / 保護ありで別の URL にする（tag）
const attacks = {
  "click という名前のノード + @{ img }": (tag) => `flowchart TD\n click@{ img: "${L}/${tag}a", label:"x", w:60, h:60 }\n click --> B`,
  "YAML エスケープの img キー": (tag) => `flowchart TD\n A@{ "\\x69mg": "${L.replace("//", "\\/\\/")}\\/${tag}b", label:"x", w:60, h:60 }\n A --> B`,
  "image-set()": (tag) => `stateDiagram-v2\n [*] --> a\n classDef c mask:image-set("${L}/${tag}c" 1x)\n class a c`,
  "@{ img } の https/http": (tag) => `flowchart TD\n A@{ img: "${L}/${tag}d", label:"x", w:60, h:60 }\n A --> B`,
  "classDef fill:url()": (tag) => `stateDiagram-v2\n [*] --> a\n classDef c fill:url(${L}/${tag}e)\n class a c`,
  "ラベルの <img>": (tag) => `flowchart TD\n A["<img src='${L}/${tag}f'>"] --> B`,
  "ラベルの Markdown 画像": (tag) => `flowchart TD\n A["\`![x](${L}/${tag}g)\`"] --> B`,
};
const normals = {
  "Docker image: nginx": `flowchart LR\n A[Docker image: nginx] --> B[run]`,
  "数式 $$\\alpha$$": `flowchart TD\n A["$$\\alpha$$"] --> B`,
  "C:\\data": `flowchart TD\n A[C:\\data] --> B[D:\\out]`,
  "シーケンス図の URL": `sequenceDiagram\n A->>B: GET https://api.example.com/users\n B-->>A: 200`,
  "ふつうの flowchart": `flowchart TD\n A[開始] --> B{条件}\n B -->|はい| C[完了]`,
};

const browser = await chromium.launch();
let failures = 0;
const fail = (msg) => { failures += 1; console.log("  NG:", msg); };

for (const variant of ["none", "web"]) {
  console.log(`\n== ページの CSP: ${variant} ==`);
  const page = await browser.newPage();
  const requests = [];
  // CSP が止めた読み込みは、request イベントは出るが通信は起きない（requestfailed: csp）。数えるのは通信が起きたものだけ
  const blockedByCsp = new Set();
  page.on("requestfailed", (r) => { if (process.env.DEBUG_LEAK) console.log("   failed:", r.url().slice(-30), r.failure()?.errorText); if (/csp/i.test(r.failure()?.errorText ?? "")) blockedByCsp.add(r.url()); });
  page.on("request", (r) => {
    const u = r.url();
    if (u.startsWith(`http://127.0.0.1:${SITE_PORT}/`) || u.startsWith("data:") || u.startsWith("blob:") || u.startsWith("about:")) return;
    requests.push(u);
  });
  const cspLogs = [];
  page.on("console", (m) => { if (/Content Security Policy|Refused/.test(m.text())) cspLogs.push(m.text().slice(0, 140)); });
  await page.goto(`http://127.0.0.1:${SITE_PORT}/page-${variant}`);
  await page.waitForFunction(() => window.R, null, { timeout: 30000 });

  for (const [name, make] of Object.entries(attacks)) {
    // 1. 保護なしの直接呼び出し（穴が実在する証拠）
    leaked.length = 0; requests.length = 0;
    await page.evaluate(async (s) => {
      try {
        const M = await window.loadM();
        M.initialize(window.R.buildMermaidConfig("light"));
        await Promise.race([M.render("direct" + Math.random().toString(36).slice(2), window.R.stripMermaidConfig(s)), new Promise((_, j) => setTimeout(() => j(new Error("timeout")), 15000))]);
      } catch {}
    }, make(`d${Math.random().toString(36).slice(2)}_`));
    await new Promise((r) => setTimeout(r, 500));
    const directHits = leaked.length;
    // 2. 保護あり
    leaked.length = 0; requests.length = 0;
    const res = await page.evaluate(async (s) => {
      const r = await window.R.renderMermaid(s, "light");
      return { ok: r.ok, blocked: !!r.blockedExternal, msg: r.ok ? "" : r.message };
    }, make(`p${Math.random().toString(36).slice(2)}_`));
    await new Promise((r) => setTimeout(r, 500));
    if (process.env.DEBUG_LEAK) console.log("   server hits:", leaked.length, "events:", requests.length);
    const protectedHits = leaked.length + requests.filter((u) => !blockedByCsp.has(u)).length;
    const blockedCount = requests.filter((u) => blockedByCsp.has(u)).length;
    const line = `${name.padEnd(30)} 直接: ${directHits} 件 / 保護あり: ${protectedHits} 件（CSP が止めた ${blockedCount} 件） ok=${res.ok} blockedExternal=${res.blocked}${res.msg ? " " + res.msg.slice(0, 50) : ""}`;
    console.log("  " + line);
    if (res.ok && blockedCount > 0 && !res.blocked) fail(`外への読み込みが止められたのに blockedExternal が付かない: ${name}`);
    if (protectedHits > 0) fail(`外へのリクエストが起きた: ${name} ${[...leaked, ...requests].join(",")}`);
    if (variant === "none" && directHits === 0) console.log("   （注: 保護なしでもこの文は読み込みを起こさなかった）");
  }

  cspLogs.length = 0;
  for (const [name, src] of Object.entries(normals)) {
    leaked.length = 0; requests.length = 0;
    const res = await page.evaluate(async (s) => {
      const r = await window.R.renderMermaid(s, "light");
      return { ok: r.ok, blocked: !!r.blockedExternal, msg: r.ok ? "" : r.message };
    }, src);
    console.log(`  [通常] ${name.padEnd(24)} ok=${res.ok} blockedExternal=${res.blocked}${res.msg ? " " + res.msg.slice(0, 60) : ""}`);
    if (!res.ok) fail(`ふつうの図が描けない: ${name}`);
    if (res.blocked) fail(`ふつうの図で blockedExternal: ${name}`);
  }
  if (variant !== "none" && cspLogs.length) fail(`ふつうの図で CSP 違反ログ: ${cspLogs.join(" | ")}`);
  console.log(`  ふつうの図の間の CSP 違反ログ: ${cspLogs.length} 件`);
  await page.close();
}

// ── Tauri の CSP（frame-src 'none'）の下 ──
console.log("\n== ページの CSP: tauri ==");
{
  const page = await browser.newPage();
  const violations = [];
  page.on("console", (m) => { if (/Content Security Policy|Refused/.test(m.text())) violations.push(m.text().slice(0, 160)); });
  await page.goto(`http://127.0.0.1:${SITE_PORT}/page-tauri`);
  await page.waitForFunction(() => window.R, null, { timeout: 30000 });
  const res = await page.evaluate(async (s) => {
    const r = await window.R.renderMermaid(s, "light");
    const f = document.querySelector("iframe");
    return { ok: r.ok, blocked: !!r.blockedExternal, msg: r.ok ? "" : r.message, frame: !!f?.contentDocument, meta: !!f?.contentDocument?.querySelector('meta[http-equiv="Content-Security-Policy"]') };
  }, normals["ふつうの flowchart"]);
  console.log(`  ok=${res.ok} 枠の文書あり=${res.frame} 枠の CSP meta あり=${res.meta} 違反ログ=${violations.length}`);
  if (!res.ok || !res.frame || !res.meta) fail(`Tauri の CSP の下で枠が使えない ${res.msg}`);
  if (violations.length) fail(`CSP 違反ログ: ${violations.join(" | ")}`);
  await page.close();
}

// ── 枠の専用 bundle が読めないとき（オフラインなど）は、待たずにすぐ失敗する ──
console.log("\n== 枠の bundle が読めないとき ==");
{
  const page = await browser.newPage();
  await page.route("**/assets/mermaid-frame/**", (r) => r.abort());
  await page.goto(`http://127.0.0.1:${SITE_PORT}/page-none`);
  await page.waitForFunction(() => window.R, null, { timeout: 30000 });
  const r = await page.evaluate(async () => {
    const t = performance.now();
    const a = await window.R.renderMermaid("flowchart TD\n A-->B", "light");
    return { ok: a.ok, reason: a.reason, ms: Math.round(performance.now() - t) };
  });
  console.log(`  ok=${r.ok} reason=${r.reason} ${r.ms} ms`);
  if (r.ok || r.ms > 5000) fail(`読み込み失敗がすぐ返らない: ${JSON.stringify(r)}`);
  await page.unroute("**/assets/mermaid-frame/**");
  const again = await page.evaluate(async () => (await window.R.renderMermaid("flowchart TD\n A-->B", "light")).ok);
  console.log(`  読み込みが戻ったあとの描き直し ok=${again}`);
  if (!again) fail("読み込み失敗が覚えられていて、描き直せない");
  await page.close();
}

// ── 本物の dist の専用 bundle を、Web / Tauri の CSP の下で動かす ──
if (distEntry) {
  for (const v of ["web", "tauri", "tauriMac"]) {
    console.log(`\n== dist の枠（専用 bundle）: ページの CSP ${v} ==`);
    const page = await browser.newPage();
    const logs = [];
    page.on("console", (m) => { if (/Content Security Policy|Refused/.test(m.text())) logs.push(m.text().slice(0, 140)); });
    await page.goto(`http://127.0.0.1:${SITE_PORT}/dist-page-${v}`);
    await page.waitForFunction(() => window.__distResult, null, { timeout: 40000 }).catch(() => {});
    const r = await page.evaluate(() => window.__distResult ?? null);
    console.log(`  結果=${r?.type} svg=${r?.svg ? r.svg.length + " 字" : "-"} CSP 違反ログ=${logs.length} 件`);
    if (r?.type !== "result") fail(`dist の枠が描けない (${v}): ${JSON.stringify(r)?.slice(0, 120)}`);
    if (logs.length) fail(`dist の枠で CSP 違反ログ (${v}): ${logs.join(" | ")}`);
    await page.close();
  }
} else {
  console.log("\n（dist/assets/mermaid-frame が無いので、dist の枠の確認は省きました。pnpm build のあとに実行してください）");
}

await browser.close();
site.close();
outside.close();
fs.rmSync(work, { recursive: true, force: true });
console.log(failures === 0 ? "\n結果: OK（外へのリクエスト 0 件）" : `\n結果: NG ${failures} 件`);
process.exit(failures === 0 ? 0 : 1);
