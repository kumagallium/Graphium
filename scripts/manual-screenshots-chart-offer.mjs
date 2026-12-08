/**
 * マニュアル用スクリーンショット撮影（アシスタントにチャートを作ってもらう: MCP の propose_chart）
 *
 * - chat-chart-offer-view.png  : 会話の中に出るチャートの案の画面（MCP Apps）。本物の MCP サーバー（tsx）を
 *                                一時的な vault で動かし、最小のホスト（ext-apps の AppBridge）で画面を描いて撮る
 * - chat-chart-offer-inbox.png : Graphium の「取り込み」に並ぶ届いたチャートの案。Storybook のストーリーから撮る
 *
 * 使い方:
 *   pnpm exec storybook dev -p <sb> --ci --no-open           # inbox を撮るとき
 *   node scripts/manual-screenshots-chart-offer.mjs --sb <sb> [--only <file,...>]
 *
 * 出力先: manual/public/screenshots/
 * 撮るのは英語 UI・deviceScaleFactor 2・パン作りの見本（マニュアルの決まり）
 */
import { chromium } from "playwright";
import { build } from "esbuild";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const OUTPUT_DIR = resolve(repoRoot, "manual/public/screenshots");
mkdirSync(OUTPUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : def;
};
const sbPort = parseInt(opt("--sb", "6011"), 10);
const only = opt("--only", "") ? new Set(opt("--only", "").split(",")) : null;
const want = (file) => !only || only.has(file) || only.has(file.replace(/\.png$/, ""));

const browser = await chromium.launch({ headless: true });

async function shootBox(page, box, file, PAD = 12) {
  const out = resolve(OUTPUT_DIR, file);
  await page.screenshot({
    path: out,
    clip: { x: Math.max(0, box.x - PAD), y: Math.max(0, box.y - PAD), width: box.width + PAD * 2, height: box.height + PAD * 2 },
  });
  console.log(`saved ${out}`);
}

// ── 会話の中の画面 ─────────────────────────────────────────
if (want("chat-chart-offer-view.png")) {
  const vault = mkdtempSync(join(tmpdir(), "chart-offer-shot-"));
  mkdirSync(join(vault, "notes"), { recursive: true });
  mkdirSync(join(vault, "appdata"), { recursive: true });
  // 索引の版（TS を読み込まずに、定義の行から取る）
  const INDEX_SCHEMA_VERSION = Number(
    readFileSync(join(repoRoot, "src/features/navigation/index-file.ts"), "utf8").match(/export const INDEX_SCHEMA_VERSION = (\d+)/)?.[1] ?? 0,
  );
  const cell = (t) => ({ type: "tableCell", props: {}, content: [{ type: "text", text: t, styles: {} }] });
  const rows = [
    ["Time (min)", "Height (mm)", "Oven (°C)"],
    ["0", "42", "250"],
    ["5", "55", "246"],
    ["10", "71", "238"],
    ["15", "83", "231"],
    ["20", "88", "226"],
    ["25", "89", "223"],
    ["30", "89", "221"],
  ];
  const doc = {
    version: 2,
    title: "Whole wheat loaf, second bake",
    source: "human",
    createdAt: "2026-12-08T00:00:00.000Z",
    modifiedAt: "2026-12-08T00:00:00.000Z",
    pages: [
      {
        id: "main",
        title: "Whole wheat loaf, second bake",
        blocks: [{ id: "tbl1", type: "table", props: {}, content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) }, children: [] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  };
  writeFileSync(join(vault, "notes", "note-bake.json"), JSON.stringify(doc));
  writeFileSync(
    join(vault, "appdata", "note-index.json"),
    JSON.stringify({ version: INDEX_SCHEMA_VERSION, updatedAt: doc.modifiedAt, notes: [{ noteId: "note-bake", title: doc.title, modifiedAt: doc.modifiedAt, createdAt: doc.createdAt }] }),
  );

  // 本物の MCP サーバー（dev の形。画面の HTML はその場で組まれる）
  const child = spawn(join(repoRoot, "node_modules/.bin/tsx"), ["src/mcp/index.ts"], { cwd: repoRoot, env: { ...process.env, GRAPHIUM_ROOT: vault } });
  let buf = "";
  const waiters = new Map();
  let id = 0;
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const m = JSON.parse(line);
        waiters.get(m.id)?.(m);
      } catch {
        // ログの行は読み飛ばす
      }
    }
  });
  child.stderr.on("data", () => {});
  const rpc = (method, params) =>
    new Promise((res) => {
      const n = ++id;
      waiters.set(n, res);
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
    });
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-ai", version: "0" } });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

  // 最小のホスト（画面の道具の呼び出しを、本物のサーバーへ回す）
  const hostSrc = `
    import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
    const call = async (name, args) => (await fetch("/call", { method: "POST", body: JSON.stringify({ name, arguments: args }) })).json();
    (async () => {
      const args = { noteId: "note-bake", chartType: "line", series: [{ table: 1, xColumn: "Time (min)", yColumn: "Height (mm)" }] };
      const proposed = await call("propose_chart", args);
      const iframe = document.createElement("iframe");
      iframe.id = "app";
      iframe.style.cssText = "width:440px;height:505px;border:1px solid #e5e2da;border-radius:12px;background:#fff";
      document.body.append(iframe);
      const bridge = new AppBridge(null, { name: "Host", version: "1.0.0" }, { serverTools: {} }, { hostContext: { locale: "en-US", displayMode: "inline" } });
      bridge.oncalltool = async (p) => call(p.name, p.arguments ?? {});
      bridge.oninitialized = () => { void bridge.sendToolInput({ arguments: args }); void bridge.sendToolResult(proposed); };
      await bridge.connect(new PostMessageTransport(iframe.contentWindow, iframe.contentWindow));
      iframe.src = "/chart.html";
    })();`;
  const hostJs = (
    await build({
      stdin: { contents: hostSrc, resolveDir: repoRoot, loader: "js" },
      bundle: true,
      format: "iife",
      platform: "browser",
      write: false,
      logLevel: "silent",
      alias: { "@modelcontextprotocol/ext-apps/app-bridge": join(repoRoot, "node_modules/@modelcontextprotocol/ext-apps/dist/src/app-bridge.js") },
    })
  ).outputFiles[0].text;
  const server = http.createServer(async (req, res) => {
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<!doctype html><meta charset=utf-8><body style="margin:24px;background:#f7f6f2"><script>${hostJs}</script>`);
    }
    if (req.url === "/chart.html") {
      const r = await rpc("resources/read", { uri: "ui://graphium/chart.html" });
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(r.result?.contents?.[0]?.text ?? "");
    }
    if (req.url === "/call") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", async () => {
        const { name, arguments: a } = JSON.parse(body);
        const r = await rpc("tools/call", { name, arguments: a });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(r.result));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  const ctx = await browser.newContext({ viewport: { width: 900, height: 760 }, deviceScaleFactor: 2, locale: "en-US" });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  const frame = page.frameLocator("#app");
  await frame.getByText("Send to Graphium").waitFor({ timeout: 120000 });
  await page.waitForTimeout(1500);
  const box = await page.locator("#app").boundingBox();
  if (!box) throw new Error("view not found");
  await shootBox(page, box, "chat-chart-offer-view.png");
  await ctx.close();
  server.close();
  child.kill();
  rmSync(vault, { recursive: true, force: true });
}

// ── 取り込みの届いたチャートの案 ─────────────────────────────
if (want("chat-chart-offer-inbox.png")) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: "en-US" });
  await ctx.addInitScript(() => localStorage.setItem("graphium_locale", "en"));
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${sbPort}/iframe.html?id=features-chartoffersection--one-offer&viewMode=story`);
  await page.waitForSelector('[data-testid="chart-preview"] [data-chart-plot] svg', { timeout: 60000 });
  await page.waitForTimeout(1200);
  const box = await page.locator('[data-testid="chart-offer-section"]').boundingBox();
  if (!box) throw new Error("section not found");
  await shootBox(page, box, "chat-chart-offer-inbox.png");
  await ctx.close();
}

await browser.close();
