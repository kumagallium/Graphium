/**
 * マニュアル用スクリーンショット撮影（工程の図のうち、ほかの台本に無いもの）
 *
 *   plan-flow-planned_en / graph-arrange_en / example-procedure / mcp-step-flow
 *
 * 使い方（API・vite は隔離データで、Storybook も起動しておく）:
 *   pnpm exec tsx scripts/manual-screenshots-flow-figures.mjs --port <vite> --storybook <port> --data <DATA_DIR> [--only a,b] [--out <dir>]
 *
 * - plan-flow-planned_en は Storybook の Manual (English, bread world)
 * - example-procedure は見本（?demo=examples-en）を開いて撮る
 * - graph-arrange_en は、3 ステップだけのノートを隔離データ（--data）に書き足して撮る
 * - mcp-step-flow は、AI アプリの会話に出る画面（MCP Apps）の HTML を、最小のホスト役のページに入れて撮る
 */
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (n, f) => (args.includes(n) ? args[args.indexOf(n) + 1] : f);
const APP = `http://127.0.0.1:${opt("--port", "5189")}/Graphium/app/`;
const SB = `http://localhost:${opt("--storybook", "6006")}/iframe.html`;
const OUT = resolve(opt("--out", join(root, "manual/public/screenshots")));
const only = opt("--only", "").split(",").filter(Boolean);
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
async function open(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, locale: "en-US", serviceWorkers: "block" });
  await ctx.addInitScript(() => {
    localStorage.setItem("graphium_locale", "en");
    localStorage.setItem("graphium-zoom-hint-dismissed", "1");
  });
  return ctx.newPage();
}
const save = (n) => join(OUT, `${n}.png`);

/** 見本のノートを開き、右のステップのパネルが出るまで待つ */
async function openExample(page, noteId) {
  await page.goto(`${APP}?demo=examples-en#note/${noteId}`, { waitUntil: "domcontentloaded" });
  await page.locator(".react-flow__node").first().waitFor({ state: "visible", timeout: 40000 });
  await page.waitForTimeout(2500);
}

const figures = {
  async "plan-flow-planned_en"() {
    const page = await open(900, 660);
    await page.goto(`${SB}?id=organisms-stepflow--plan-flow-manual&viewMode=story`, { waitUntil: "domcontentloaded" });
    await page.locator(".react-flow__node").first().waitFor({ state: "visible", timeout: 40000 });
    await page.waitForTimeout(1500);
    await page.locator(".react-flow").first().screenshot({ path: save("plan-flow-planned_en") });
  },
  async "example-procedure"() {
    const page = await open(1280, 800);
    await openExample(page, "472087fa-46bc-4231-8826-c2c70c6a9fb2");
    const card = page.locator('[data-content-type="step"]').nth(1);
    await card.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.mouse.move(700, 20);
    await page.waitForTimeout(800);
    await page.screenshot({ path: save("example-procedure"), clip: { x: 256, y: 44, width: 984, height: 720 } });
  },
  async "graph-arrange_en"() {
    const id = "a1000000-0000-4000-8000-0000000000a7";
    const steps = ["Mix", "Ferment", "Bake"].map((name, i) => ({
      id: `m1000000-0000-4000-8000-0000000000a${i + 1}`, type: "step", props: { textAlignment: "left", variant: "step" },
      content: [{ type: "text", text: name, styles: {} }],
      children: [{ id: `m1000000-0000-4000-8000-0000000000b${i + 1}`, type: "paragraph", props: {}, content: [], children: [] }],
    }));
    const link = (from, to, i) => ({ id: `lnk_arrange_${i}`, sourceBlockId: to.id, targetBlockId: from.id, type: "informed_by", layer: "prov", createdBy: "human" });
    const NOW = "2026-10-29T09:00:00.000Z";
    writeFileSync(join(opt("--data", ""), "notes", `${id}.json`), JSON.stringify({
      version: 6, title: "Bread dough trial #4", createdAt: NOW, modifiedAt: NOW,
      pages: [{ id: "main", title: "Bread dough trial #4", blocks: steps, labels: {}, provLinks: [link(steps[0], steps[1], 1), link(steps[1], steps[2], 2)], knowledgeLinks: [] }],
    }));
    const page = await open(1280, 900);
    await page.goto(`${APP}#note/${id}`, { waitUntil: "domcontentloaded" });
    const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
    await welcome.waitFor({ state: "visible", timeout: 6000 }).then(() => welcome.click(), () => {});
    const node = (name) => page.locator(".react-flow__node", { hasText: name }).first();
    await node("Bake").waitFor({ state: "visible", timeout: 30000 });
    await page.waitForTimeout(1500);
    // 範囲選択をすると下に表のパネルが開くので、先に図を上へ寄せておく
    const top = await node("Mix").boundingBox();
    await page.mouse.move(top.x - 50, top.y + 100);
    await page.mouse.down();
    await page.mouse.move(top.x - 50, top.y + 100 - (top.y - 170), { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(500);
    const [a, b] = [await node("Mix").boundingBox(), await node("Ferment").boundingBox()];
    await page.keyboard.down("Shift");
    await page.mouse.move(a.x - 14, a.y - 12);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width + 14, b.y + b.height + 10, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await page.waitForTimeout(600);
    const bake = await node("Bake").boundingBox();
    const pane = await page.locator(".react-flow").first().boundingBox();
    await page.screenshot({ path: save("graph-arrange_en"), clip: { x: pane.x, y: 44, width: pane.width, height: bake.y + bake.height + 24 - 44 } });
  },
  async "mcp-step-flow"() {
    const { buildGraphViewHtml } = await import("./build-mcp-app-html.mjs");
    const { buildFlowPayload } = await import("../src/mcp/graph-views.ts");
    const bundle = JSON.parse(readFileSync(join(root, "public/demo/bread-en.json"), "utf8"));
    const payload = buildFlowPayload(bundle.notes.find((n) => n.id === "65abd8cf-abb4-499e-885d-369bfdba7f9b").doc);
    const page = await open(760, 590);
    await page.setContent(`<style>body{margin:0}iframe{border:0;width:760px;height:590px;display:block}</style><iframe></iframe>`);
    await page.evaluate(({ html, payload }) => {
      const frame = document.querySelector("iframe");
      const send = (m) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...m }, "*");
      window.addEventListener("message", ({ data: m }) => {
        if (m?.method === "ui/initialize") {
          send({ id: m.id, result: {
            protocolVersion: m.params.protocolVersion,
            hostInfo: { name: "manual", version: "1" },
            hostCapabilities: {},
            hostContext: { locale: "en-US", displayMode: "inline", availableDisplayModes: ["inline", "pip", "fullscreen"] },
          } });
        } else if (m?.method === "ui/notifications/initialized") {
          send({ method: "ui/notifications/tool-result", params: { content: [], _meta: { "graphium/graph": payload } } });
        } else if (m?.method === "ui/notifications/size-changed") {
          if (m.params.height) frame.style.height = `${m.params.height}px`;
        } else if (m?.id !== undefined && m.method) send({ id: m.id, result: {} });
      });
      frame.srcdoc = html;
    }, { html: await buildGraphViewHtml(), payload });
    await page.frameLocator("iframe").getByText("Material", { exact: true }).waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    await page.frameLocator("iframe").getByRole("button", { name: "Fit" }).click();
    await page.waitForTimeout(2000);
    await page.locator("iframe").screenshot({ path: save("mcp-step-flow") });
  },
};

for (const [name, shoot] of Object.entries(figures)) {
  if (only.length && !only.includes(name)) continue;
  await shoot();
  console.log("saved", name);
}
await browser.close();
