/**
 * マニュアル用スクリーンショット撮影（Web クリップ）
 *
 * 次の図を実アプリと実際の拡張機能から撮る（パン作りの世界観・英語 UI）:
 *   web-clip-memos      「Web clips」フォルダの URL 素材を横のパネルで開き、メモの小窓（クリップ 3 件）
 *   web-clip-settings   設定 → Storage → Send from your phone or browser の「Web clip」節（コードは伏せた状態）
 *   web-clip-pair       拡張機能からの接続の申し込みを許可するか尋ねるダイアログ
 *   web-clip-extension  拡張機能の設定画面（Connect to Graphium を押して番号が出たところ）
 *
 * クリップは拡張機能と同じ口（POST /api/clip ＋ 合言葉）へ送り、アプリが受け取るのを待つ。
 *
 * 使い方（空の隔離データで起動しておく）:
 *   DATA_DIR=<scratch> PORT=<api> node_modules/.bin/tsx --env-file .env src/server/index.ts  # 別ターミナル
 *   PORT=<api> node_modules/.bin/vite --port <port> --strictPort                              # 別ターミナル
 *   node scripts/manual-screenshots-web-clip.mjs --port <port> --api <api> [--only <name>]
 *
 * 罠:
 * - ウェルカムモーダル（Open Graphium）は waitFor してから閉じる
 * - Service Worker は block（PWA の自動リロードが入力と競合する）
 * - 拡張機能は headless でも読み込める（launchPersistentContext + --load-extension）。
 *   ただしショートカット・右クリックメニューはブラウザの UI なので Playwright からは押せない
 */
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, readFileSync } from "fs";
import { resolve, dirname, join } from "path";
import { fileURLToPath } from "url";
import { tmpdir } from "os";

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : fallback;
};
const port = parseInt(opt("--port", "5189"), 10);
const api = parseInt(opt("--api", "3001"), 10);
const only = opt("--only", "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const OUT = resolve(opt("--out", resolve(__dirname, "../manual/public/screenshots")));
const EXT = resolve(__dirname, "../extensions/chrome");
const BASE = `http://localhost:${port}/Graphium/app/`;
const API = `http://127.0.0.1:${api}/api`;
mkdirSync(OUT, { recursive: true });
const want = (name) => only.length === 0 || only.includes(name);

// ── クリップを送る（拡張機能と同じ口）。メモの図を撮るときだけ（撮り直しでメモが増えないように） ──
const { code } = await (await fetch(`${API}/clip/pairing`)).json();
const token = code.slice(code.indexOf(".") + 1);
const clips = !want("web-clip-memos") ? [] : [
  ["Gluten develops as flour hydrates; kneading only speeds it up.", "2026-11-03T09:00:00Z"],
  ["An autolyse of 20–30 minutes makes the dough easier to shape.", "2026-11-03T09:02:00Z"],
  ["Stop kneading when the dough passes the windowpane test.", "2026-11-03T09:05:00Z"],
];
for (const [text, clippedAt] of clips) {
  const res = await fetch(`${API}/clip`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Graphium-Clip-Token": token },
    body: JSON.stringify({
      url: "https://bread.example/guides/kneading?utm_source=newsletter",
      title: "How kneading builds gluten",
      text,
      clippedAt,
    }),
  });
  if (res.status !== 201) throw new Error(`clip failed: ${res.status}`);
}

// ── アプリ ──
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  locale: "en-US",
  serviceWorkers: "block",
});
await ctx.addInitScript(() => {
  localStorage.setItem("graphium_locale", "en");
  localStorage.setItem("graphium-zoom-hint-dismissed", "1");
});
const page = await ctx.newPage();
await page.goto(BASE, { waitUntil: "domcontentloaded" });
const welcome = page.getByRole("button", { name: "Open Graphium", exact: true });
await welcome.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
if (await welcome.count()) {
  await welcome.click();
  await page.waitForTimeout(1200);
}

// アプリが受け取り待ちを空にするまで待つ
for (let i = 0; i < 30; i++) {
  const { clips: pending } = await (await fetch(`${API}/clip/inbox`)).json();
  if (pending.length === 0) break;
  await page.waitForTimeout(1000);
}

if (want("web-clip-memos")) {
  // 見本の URL（bread.example）は実在しないので、Reader の取得は見本の記事で返す
  await page.route("**/api/url/reader", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        url: "https://bread.example/guides/kneading",
        title: "How kneading builds gluten",
        byline: null,
        siteName: "bread.example",
        lang: "en",
        content:
          "<p>Flour and water start forming gluten the moment they meet. Kneading lines the strands up so the dough can hold gas.</p>" +
          "<p>Rest the dough for 20–30 minutes before kneading, and stop when a thin piece stretches without tearing.</p>",
        textContent:
          "Flour and water start forming gluten the moment they meet. Kneading lines the strands up so the dough can hold gas. " +
          "Rest the dough for 20–30 minutes before kneading, and stop when a thin piece stretches without tearing.",
        excerpt: "",
        leadImage: null,
        fetchedAt: "2026-11-03T09:00:00Z",
      }),
    }),
  );
  await page.goto(`${BASE}#assets/url`, { waitUntil: "domcontentloaded" });
  // 一覧に切り替わってから押す（切り替わる前だと、別の画面の同じ題を押してしまう）
  await page.getByRole("button", { name: "Add URL" }).waitFor({ state: "visible", timeout: 20000 });
  await page.waitForTimeout(1000);
  await page.getByText("How kneading builds gluten", { exact: true }).first().click();
  // 横のパネルのヘッダーの下にある「Memos 3」のボタン
  const chip = page.locator("[data-side-peek]").getByRole("button", { name: /^Memos/ }).first();
  await chip.waitFor({ state: "visible", timeout: 20000 });
  await page.waitForTimeout(1500);
  await chip.click();
  const input = page.getByPlaceholder(/Write a memo/).last();
  await input.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(600);
  const peek = await chip.evaluateHandle((el) => {
    let n = el;
    while (n && n.parentElement && n.getBoundingClientRect().width < 360) n = n.parentElement;
    return n;
  });
  const pbox = await peek.asElement().boundingBox();
  const pop = await input.evaluateHandle((el) => {
    let n = el;
    while (n && n.parentElement && getComputedStyle(n).position !== "fixed" && getComputedStyle(n).position !== "absolute") n = n.parentElement;
    return n;
  });
  const qbox = await pop.asElement().boundingBox();
  const x = Math.max(0, Math.min(pbox.x, qbox.x) - 8);
  const right = Math.min(1280, Math.max(pbox.x + pbox.width, qbox.x + qbox.width) + 8);
  await page.screenshot({
    path: join(OUT, "web-clip-memos.png"),
    clip: { x, y: 0, width: right - x, height: qbox.y + qbox.height + 1 },
  });
  console.log("saved web-clip-memos.png");
}

if (want("web-clip-settings")) {
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.getByRole("button", { name: "Storage", exact: true }).click();
  await page.waitForTimeout(600);
  const group = page.locator("button[aria-expanded]").filter({ hasText: "Send from your phone or browser" });
  if ((await group.getAttribute("aria-expanded")) === "false") await group.click();
  const codeEl = page.getByTestId("web-clip-pairing-code");
  await codeEl.waitFor({ state: "visible", timeout: 10000 });
  // SettingSection の外枠（h3 → 見出しの列 → 見出しの行 → 外枠）
  const section = page.locator("h3", { hasText: "Web clip" }).locator("xpath=ancestor::div[3]");
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await section.screenshot({ path: join(OUT, "web-clip-settings.png") });
  console.log("saved web-clip-settings.png");
}

if (want("web-clip-pair")) {
  // 拡張機能と同じ口で申し込む（Origin は拡張機能のもの。Node の fetch は Origin を付けられる）
  await page.keyboard.press("Escape");
  const res = await fetch(`${API}/clip/pair`, {
    method: "POST",
    headers: { Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" },
  });
  if (res.status !== 201) throw new Error(`pair request failed: ${res.status}`);
  const number = page.getByTestId("web-clip-pair-number");
  await number.waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(400);
  const dialog = page.locator("[data-modal-portal] > div.relative");
  await dialog.screenshot({ path: join(OUT, "web-clip-pair.png") });
  console.log("saved web-clip-pair.png");
  await page.getByRole("button", { name: "Don't allow", exact: true }).click();
}
await browser.close();

// ── 拡張機能の設定画面 ──
if (want("web-clip-extension")) {
  const extCtx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "clip-ext-")), {
    channel: "chromium",
    headless: true,
    locale: "en-US",
    deviceScaleFactor: 2,
    viewport: { width: 720, height: 560 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  let [sw] = extCtx.serviceWorkers();
  if (!sw) sw = await extCtx.waitForEvent("serviceworker");
  const extId = new URL(sw.url()).host;
  const opt = await extCtx.newPage();
  await opt.goto(`chrome-extension://${extId}/options.html`);
  // ポートは「詳しい設定」の中（閉じたまま値だけ入れる）
  await opt.evaluate((p) => { document.getElementById("port").value = String(p); }, api);
  await opt.click("#connect");
  await opt.locator("#pairNumber").waitFor({ state: "visible", timeout: 10000 });
  await opt.waitForTimeout(300);
  // chrome.i18n は OS の表示言語に従い、headless では --lang が効かない（macOS が日本語だと日本語で出る）。
  // 図は英語 UI で揃えるので、表示中の文言だけ _locales/en の同じキーで差し替える（配置・状態は実物のまま）
  const en = JSON.parse(readFileSync(join(EXT, "_locales/en/messages.json"), "utf8"));
  await opt.evaluate((m) => {
    const set = (id, key, n) => {
      const el = document.getElementById(id);
      if (el && m[key]) el.textContent = m[key].message.replace("$COUNT$", n ?? "");
    };
    document.title = m.optTitle.message;
    set("title", "optTitle");
    set("connState", "optNotConnected");
    set("connectHelp", "optConnectHelp");
    set("connect", "optConnect");
    set("pairStatus", "optPairWaiting");
    set("advancedLabel", "optAdvanced");
    set("sendNow", "optSendNow");
    set("queueCount", "optQueue", "0");
  }, en);
  await opt.screenshot({ path: join(OUT, "web-clip-extension.png"), fullPage: true });
  console.log("saved web-clip-extension.png");
  await extCtx.close();
}
