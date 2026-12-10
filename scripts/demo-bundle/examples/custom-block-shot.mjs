/**
 * 見本集の「分野に特有の表示（カスタムブロック）」の図を撮る。
 *
 * 見本集の束には入れない（見本集を開く GitHub Pages には、カスタムブロックの枠を描く隔離ページ
 * /mcp-app-sandbox が無いため）。代わりに、API サーバーと dev サーバーを立てた手元で、
 * 見本の保存領域（IndexedDB）にこのノートと HTML の素材を書き込んで開き、ブロックを撮る。
 *
 * 使い方（API サーバーは隔離した DATA_DIR で。隔離ページを配るのに要る）:
 *   DATA_DIR=<空のフォルダ> PORT=<API> pnpm exec tsx --env-file .env src/server/index.ts
 *   PORT=<API> pnpm exec vite --port <dev> --strictPort
 *   node scripts/demo-bundle/examples/custom-block-shot.mjs --port <dev>
 *
 * 出力: manual/public/screenshots/example-custom-block.png（英語の画面）
 */
import { chromium } from "playwright";
import { createHash } from "crypto";
import { mkdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { crystalBlockName, crystalHtml, crystalResult } from "./custom-block-html.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const port = args.includes("--port") ? args[args.indexOf("--port") + 1] : "5189";
const BASE = `http://localhost:${port}/Graphium/app/`;
const OUT = resolve(__dirname, "../../../manual/public/screenshots");
mkdirSync(OUT, { recursive: true });

const lang = "en";
const NOTE_ID = "1b330411-0dcd-44bc-85e8-228529c4e577";
const MEDIA_ID = "example-custom-block-crystal";
const html = crystalHtml(lang);
const input = { a: 6.349, x: 0.02 };
const at = "2026-04-19T09:00:00.000Z";

/** BlockNote の段落・見出し */
const BLOCK_PROPS = { backgroundColor: "default", textColor: "default", textAlignment: "left" };
const text = (t) => [{ type: "text", text: t, styles: {} }];
const doc = {
  version: 7,
  title: "Crystal structure and theoretical density: MS-3 (sample)",
  pages: [
    {
      id: "page-custom-block",
      title: "Crystal structure and theoretical density: MS-3 (sample)",
      blocks: [
        { id: "cb-1", type: "heading", props: { ...BLOCK_PROPS, level: 2, isToggleable: false }, content: text("Look at the structure, get the density"), children: [] },
        {
          id: "cb-2",
          type: "paragraph",
          props: { ...BLOCK_PROPS },
          content: text("The block below is a custom block made from a single HTML file. Drag to turn the antifluorite unit cell. The lattice constant a is the value found from the XRD peaks in the analysis note (sample)."),
          children: [],
        },
        {
          id: "cb-3",
          type: "mcpApp",
          props: {
            source: "html",
            htmlFileId: MEDIA_ID,
            htmlSha256: createHash("sha256").update(html, "utf8").digest("hex"),
            tool: crystalBlockName(lang),
            server: "",
            resourceUri: "",
            input: JSON.stringify(input),
            result: JSON.stringify({ content: [], structuredContent: crystalResult(lang, input.a, input.x) }),
            resultOmitted: false,
            snapshotFileId: "",
            aiFill: "",
            htmlTables: "",
          },
          children: [],
        },
        { id: "cb-4", type: "paragraph", props: { ...BLOCK_PROPS }, content: text("The theoretical density is the denominator for the relative density of the sintered disk."), children: [] },
      ],
      labels: {},
      provLinks: [],
      knowledgeLinks: [],
    },
  ],
  createdAt: at,
  modifiedAt: at,
  source: "human",
  kind: "note",
};

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
});
const page = await ctx.newPage();

// 1. 見本を一度開いて保存領域を作り、ノートと素材を書き込む
// 束の 1 本目のノートを開いて、束の読み込み（保存領域の作成）が終わるのを待つ
await page.goto(`${BASE}?demo=examples-en#note/776fb5ce-a415-45c0-adf5-470adf652280`, { waitUntil: "networkidle" });
await page.waitForSelector(".bn-editor", { timeout: 60000 });
await page.waitForTimeout(3000);
await page.evaluate(
  async ({ doc, html, noteId, mediaId, at }) => {
    const db = await new Promise((res, rej) => {
      const q = indexedDB.open("graphium-demo-examples-en");
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    const put = (store, value) =>
      new Promise((res, rej) => {
        const t = db.transaction(store, "readwrite");
        t.objectStore(store).put(value);
        t.oncomplete = () => res();
        t.onerror = () => rej(t.error);
      });
    await put("media", { id: mediaId, name: "crystal-structure.html", mimeType: "text/html", blob: new Blob([html], { type: "text/html" }), createdTime: at });
    await put("files", { id: noteId, name: `${doc.title}.graphium.json`, content: doc, modifiedTime: at, createdTime: at });
  },
  { doc, html, noteId: NOTE_ID, mediaId: MEDIA_ID, at },
);

// 2. 開き直す。1 回目で素材の索引が作り直され、2 回目でブロックが HTML を読む
for (let i = 0; i < 2; i++) {
  await page.goto(`${BASE}?demo=examples-en#note/${NOTE_ID}`, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(3000);
}
const block = page.locator('[data-test="customBlockHtml"]').first();
await block.waitFor({ timeout: 30000 });
await block.locator("iframe").first().waitFor({ timeout: 30000 });
await page.waitForTimeout(3000);

// 3. 見出しの少し上から、本文の列で切り取る（thumbnails.mjs と同じ切り方）
await block.evaluate((el) => el.scrollIntoView({ block: "center" }));
await page.mouse.move(5, 890);
await page.waitForTimeout(800);
const clip = await block.evaluate((el) => {
  const box = el.getBoundingClientRect();
  const editor = document.querySelector(".bn-editor").getBoundingClientRect();
  const left = Math.max(0, editor.left - 40);
  const right = Math.min(window.innerWidth - 56, editor.right + 40);
  // ブロックの名前の行から枠の下端まで（前後の段落は写さない）
  const top = Math.max(0, box.top - 2);
  return { x: left, y: top, width: right - left, height: Math.min(box.height + 14, window.innerHeight - top) };
});
const out = resolve(OUT, "example-custom-block.png");
await page.screenshot({ path: out, clip });
console.log(`  ✓ ${out}`);
await browser.close();
