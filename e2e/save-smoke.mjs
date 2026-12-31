#!/usr/bin/env node
/**
 * 保存経路の E2E スモークテスト（自己完結・決定論的）
 *
 * シナリオ:
 *   ノート A 作成 → 本文入力 → 明示保存（Ctrl+S）
 *   → ノート B 作成 → 本文入力 → 明示保存
 *   → ノート一覧から A を SidePeek で開閉
 *   → リロード → A / B の内容がディスク・画面ともに混線なく一致
 *   → B のファイルに「この版が知らない欄」と 2 ページ目を足す（新しい版のアプリが書いた形）
 *   → B を開く（書き換わらない）→ 編集して保存（足した欄と 2 ページ目が残る）
 *   → ナレッジのトピックを開く → 本文を編集して保存 → バナーで種類を変える（保存した本文が残る）
 *
 * 守っている不変条件（過去のデータ破壊バグ）:
 *   - 保存で複製が生まれない（activeFileId set なら saveFile。PR #454）
 *   - SidePeek の開閉が別ノートの内容を壊さない / タイトルを巻き戻さない
 *     （PR #502: SidePeek のノート切替でデータ破壊、PR #514: stale docCache）
 *   - メインエディタが、この版が知らない欄と 2 ページ目以降を消さない。メインエディタは保存の
 *     たびにノートを組み立て直すので、持ち越さないと、開いただけで「保存された形と違う」と
 *     判定され、約 3 秒後の自動保存がそれらを消して書き込む（lib/document-unknown-fields.ts）
 *   - ナレッジのバナーで種類を変えても、開いたあとに保存した本文が戻らない。開いている文書の写し
 *     （activeDoc）は、ナレッジでは wikiMeta しか保存に追従しない。それを土台に種類を書くと、
 *     本文が開いた時点のものへ戻る（features/wiki/topic-type-change.ts）
 *
 * 実行: pnpm test:e2e （または node e2e/save-smoke.mjs）
 *   - vite: ポート 5177 / server: ポート 3004（環境変数で変更可）
 *   - DATA_DIR は実行ごとに空にする（デフォルトは OS 一時ディレクトリ配下）
 *   - オートセーブ（3 秒デバウンス）待ちの flaky を避けるため保存は Ctrl+S 明示
 *   - confirm ダイアログは自動 accept
 */
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VITE_PORT = Number(process.env.E2E_VITE_PORT ?? 5177);
const SERVER_PORT = Number(process.env.E2E_SERVER_PORT ?? 3004);
const DATA_DIR = process.env.E2E_DATA_DIR ?? join(tmpdir(), "graphium-save-smoke-data");
const NOTES_DIR = join(DATA_DIR, "notes");
const APP_URL = `http://127.0.0.1:${VITE_PORT}/Graphium/app/`;
const HEADLESS = process.env.E2E_HEADED !== "1";

// 落ちたときの記録の置き場（CI はここを成果物として上げる）
const ARTIFACTS_DIR = process.env.E2E_ARTIFACTS_DIR ?? join(ROOT, "e2e-artifacts", "save-smoke");

const log = (msg) => {
  console.log(`[e2e] ${msg}`);
  diag("step", msg);
};

// ── 落ちたときの記録 ─────────────────────────────────────────────
// 1 回だけ落ちて流し直すと通る失敗は、ログの 1 行だけでは原因を決められない
// （2026-12 の「the note edit was not saved」）。ブラウザのログ・/api のやり取りを
// 時刻つきで溜めておき、落ちたときに画面写真・トレース・テスト用のノートと一緒に書き出す
const DIAG_MAX_LINES = 2_000;
const diagLines = [];
const t0 = Date.now();
function diag(kind, text) {
  diagLines.push(`${String(Date.now() - t0).padStart(7)}ms [${kind}] ${text}`);
  if (diagLines.length > DIAG_MAX_LINES) diagLines.shift();
}

/** ページの出来事を diag に流す（console・ページの例外・/api の要求と応答） */
function recordPageEvents(page) {
  page.on("console", (m) => diag(`console.${m.type()}`, m.text()));
  page.on("pageerror", (e) => diag("pageerror", e.stack ?? String(e)));
  const isApi = (url) => url.includes("/api/");
  page.on("request", (r) => {
    if (isApi(r.url())) diag("request", `${r.method()} ${r.url()}`);
  });
  page.on("requestfailed", (r) => {
    if (isApi(r.url())) diag("requestfailed", `${r.method()} ${r.url()} ${r.failure()?.errorText ?? ""}`);
  });
  page.on("response", (r) => {
    if (isApi(r.url())) diag("response", `${r.status()} ${r.request().method()} ${r.url()}`);
  });
}

/** 落ちたときの記録を ARTIFACTS_DIR に書き出す。記録の失敗で本来のエラーを隠さない */
async function saveFailureArtifacts(page, context, err) {
  try {
    rmSync(ARTIFACTS_DIR, { recursive: true, force: true });
    mkdirSync(ARTIFACTS_DIR, { recursive: true });
    diag("fail", err?.stack ?? String(err));
    await page?.screenshot({ path: join(ARTIFACTS_DIR, "failure.png"), fullPage: true }).catch(() => {});
    await context?.tracing.stop({ path: join(ARTIFACTS_DIR, "trace.zip") }).catch(() => {});
    writeFileSync(join(ARTIFACTS_DIR, "browser-and-api.log"), diagLines.join("\n") + "\n");
    // テスト用に空から作ったデータ（利用者のデータではない）
    if (existsSync(NOTES_DIR)) cpSync(NOTES_DIR, join(ARTIFACTS_DIR, "notes"), { recursive: true });
    // ジョブのログだけでも当たりが付くよう、直前の出来事を少し出す
    console.error("[e2e] last browser/api events:\n" + diagLines.slice(-40).join("\n"));
    console.error(`[e2e] failure artifacts written to ${ARTIFACTS_DIR}`);
  } catch (e) {
    console.error("[e2e] could not write failure artifacts:", e);
  }
}

// ── 子プロセス管理 ─────────────────────────────────────────────
const children = [];

function spawnChild(name, cmd, args, extraEnv) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, ...extraEnv },
    // プロセスグループごと kill できるよう detach する
    // （tsx / vite は子プロセスを持つため、単体 kill では port が残る）
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => {
    if (process.env.E2E_VERBOSE) process.stdout.write(`[${name}] ${d}`);
  });
  child.stderr.on("data", (d) => process.stderr.write(`[${name}:err] ${d}`));
  child.on("exit", (code, signal) => {
    if (!child.__expectedExit) {
      console.error(`[e2e] ${name} exited unexpectedly (code=${code}, signal=${signal})`);
    }
  });
  children.push({ name, child });
  return child;
}

function killChildren() {
  for (const { name, child } of children) {
    child.__expectedExit = true;
    if (child.pid && child.exitCode === null) {
      try {
        process.kill(-child.pid, "SIGTERM"); // グループごと kill
        log(`killed ${name} (pgid ${child.pid})`);
      } catch {
        try { child.kill("SIGTERM"); } catch { /* already gone */ }
      }
    }
  }
}

process.on("SIGINT", () => { killChildren(); process.exit(130); });
process.on("SIGTERM", () => { killChildren(); process.exit(143); });

// ── 待機ヘルパー ─────────────────────────────────────────────
async function waitForHttp(url, timeoutMs = 90_000) {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* まだ起動していない */ }
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** ディスク上のノート JSON を読む（server-fs は <DATA_DIR>/notes/<id>.json に保存する） */
function readNotesOnDisk() {
  if (!existsSync(NOTES_DIR)) return [];
  const notes = [];
  for (const f of readdirSync(NOTES_DIR)) {
    if (!f.endsWith(".json")) continue;
    try {
      notes.push({ file: f, doc: JSON.parse(readFileSync(join(NOTES_DIR, f), "utf-8")) });
    } catch {
      // 書き込み途中の可能性 → 呼び出し側の poll で再試行される
      notes.push({ file: f, doc: null });
    }
  }
  return notes;
}

/** ノート数が expected 件になり、全件 JSON として読めるまで poll */
async function waitForNotesOnDisk(expected, timeoutMs = 30_000) {
  const start = Date.now();
  for (;;) {
    const notes = readNotesOnDisk();
    if (notes.length === expected && notes.every((n) => n.doc !== null)) return notes;
    if (Date.now() - start > timeoutMs) {
      throw new Error(
        `timeout: expected ${expected} notes on disk, found ${notes.length} (${notes.map((n) => n.file).join(", ")})`
      );
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** ファイルの中身が before から変わり、JSON として読めるまで poll して、その JSON を返す */
async function waitForFileChange(path, before, timeoutMs = 30_000) {
  const start = Date.now();
  for (;;) {
    const raw = readFileSync(path, "utf-8");
    if (raw !== before) {
      try {
        return JSON.parse(raw);
      } catch {
        // 書き込み途中の可能性 → 再試行
      }
    }
    if (Date.now() - start > timeoutMs) throw new Error(`timeout: ${path} was not rewritten`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** 条件が成り立つまで poll する（成り立たなければ msg で落とす） */
async function waitForCondition(check, msg, timeoutMs = 30_000) {
  const start = Date.now();
  for (;;) {
    if (check()) return;
    if (Date.now() - start > timeoutMs) throw new Error(`timeout: ${msg}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`assertion failed: ${msg}`);
}

/**
 * 段落の末尾に文字を足す。クリックの直後に End を送ると、エディタがクリックの位置を取り込む前に
 * キーが届き、文の途中へ入ることがある。キャレットが末尾で落ち着いたのを見てから打つ
 */
async function typeAtEnd(page, paragraph, text) {
  await paragraph.click();
  const atEnd = () =>
    paragraph.evaluate((el) => {
      const sel = window.getSelection();
      if (!sel?.isCollapsed || !sel.anchorNode || !el.contains(sel.anchorNode)) return false;
      const rest = document.createRange();
      rest.selectNodeContents(el);
      rest.setStart(sel.anchorNode, sel.anchorOffset);
      return rest.toString() === "";
    });
  const deadline = Date.now() + 10_000;
  for (let settled = 0; settled < 3; ) {
    assert(Date.now() < deadline, `the caret did not settle at the end of the paragraph before typing "${text}"`);
    if (await atEnd()) {
      settled++;
    } else {
      settled = 0;
      await page.keyboard.press("End");
    }
    await page.waitForTimeout(50);
  }
  await page.keyboard.type(text);
}

// ── シナリオ本体 ─────────────────────────────────────────────
async function createNoteViaUi(page, title, body) {
  // 「+ Note」で必ず空エディタから始める（初期表示のビューに依存しない）
  await page.getByRole("button", { name: "+ Note" }).click();
  const titleBox = page.getByRole("textbox", { name: "Note title" });
  await titleBox.waitFor({ timeout: 15_000 });
  // エディタのリセットを確認してから入力（新規ノートの題の欄は空で、既定名 "New note" は placeholder。
  // 前ノートのタイトルが残ったまま入力すると、別ノートへの上書き事故を検出できない）
  await page.waitForFunction(
    () => {
      const el = document.querySelector('textarea[aria-label="Note title"]');
      return el && el.value === "" && el.placeholder === "New note";
    },
    { timeout: 15_000 }
  );
  await titleBox.fill(title);
  const editor = page.locator(".bn-editor").first();
  await editor.click();
  await page.keyboard.type(body);
  // オートセーブ（3 秒）を待たず明示保存（flaky 回避）。
  // useAutoSave の Ctrl/Cmd+S ハンドラは window キャプチャ登録なのでフォーカス位置に依らない。
  await page.keyboard.press("Control+s");
}

async function openNoteListFromSidebar(page) {
  // サイドバーの「All Notes」ナビ（テキスト + 件数バッジ）。「+ Note」とは一致しない。
  await page.getByRole("button", { name: /^All Notes\b/ }).first().click();
  await page.locator("table tbody tr").first().waitFor({ timeout: 15_000 });
}

/** 一覧行のタイトルテキスト。行の中央クリックは「＋ Folder」ボタン等に
 *  当たってしまうため、必ずタイトル文字列そのものをクリックする */
function noteListTitle(page, title) {
  return page
    .locator("table tbody tr", { hasText: title })
    .first()
    .getByText(title, { exact: true });
}

async function run() {
  // 1. DATA_DIR を毎回空にする（決定論性）
  rmSync(DATA_DIR, { recursive: true, force: true });
  mkdirSync(DATA_DIR, { recursive: true });
  log(`DATA_DIR: ${DATA_DIR}`);

  // 2. server（Hono, ポート SERVER_PORT）と vite（ポート VITE_PORT）を起動
  //    - vite の /api プロキシは PORT 環境変数を参照するため両方に渡す
  //    - .env はあれば読む（node の --env-file は spawn env を上書きしない）
  const env = { PORT: String(SERVER_PORT), DATA_DIR };
  const tsxBin = join(ROOT, "node_modules", ".bin", "tsx");
  const viteBin = join(ROOT, "node_modules", ".bin", "vite");
  const serverArgs = existsSync(join(ROOT, ".env"))
    ? ["--env-file", ".env", "src/server/index.ts"]
    : ["src/server/index.ts"];
  spawnChild("server", tsxBin, serverArgs, env);
  // --host 127.0.0.1: vite の localhost バインドは IPv6 (::1) のみになる環境があり、
  // 127.0.0.1 への接続が refused になるため明示する
  spawnChild("vite", viteBin, ["--port", String(VITE_PORT), "--strictPort", "--host", "127.0.0.1"], env);

  log("waiting for server & vite ...");
  await waitForHttp(`http://127.0.0.1:${SERVER_PORT}/api/storage/capabilities`);
  await waitForHttp(APP_URL);
  log("servers are up");

  // 3. ブラウザシナリオ
  const browser = await chromium.launch({ headless: HEADLESS });
  let context = null;
  let page = null;
  try {
    context = await browser.newContext({
      viewport: { width: 1400, height: 900 },
      locale: "en-US", // UI ラベルを英語に固定（セレクタの決定論性）
    });
    // 落ちたときだけ trace.zip に書き出す（通ったら捨てる）
    await context.tracing.start({ screenshots: true, snapshots: true });
    // 要求の差し止めを、終わりまで有効にしておく（何にも当たらない相手を 1 つ置く）。
    // 下の段は page.route / unroute で保存を遅らせる。差し止めが 1 つも無くなると仕組みごと止まり、
    // その瞬間に飛んでいた要求が消えて、アプリに応答が返らないままになる（たまに「the note edit
    // was not saved」で落ちていた原因。付け外しを繰り返すだけの小さな台本で再現する）
    await context.route("**/__e2e-keep-interception-on__", (route) => route.continue());
    page = await context.newPage();
    recordPageEvents(page);
    // confirm / alert は自動 accept（保存失敗 alert 等で固まらないように）
    page.on("dialog", (d) => d.accept().catch(() => {}));

    await page.goto(APP_URL, { waitUntil: "load" });

    // ウェルカムダイアログ（初回のみ表示）を閉じる
    await page.getByRole("button", { name: "Open Graphium" }).click({ timeout: 30_000 });
    log("welcome dismissed");

    // ── ノート A / B を作成して明示保存 ──
    await createNoteViaUi(page, "Note A", "Alpha content 111");
    await waitForNotesOnDisk(1);
    log("Note A saved to disk");

    await createNoteViaUi(page, "Note B", "Bravo content 222");
    await waitForNotesOnDisk(2);
    log("Note B saved to disk");

    // ── ノート一覧から A を SidePeek で開閉（#502 / #514 の混線経路） ──
    await openNoteListFromSidebar(page);
    await noteListTitle(page, "Note A").click();
    const peek = page.locator("[data-side-peek]");
    await peek.waitFor({ timeout: 15_000 });
    await peek.getByText("Alpha content 111").waitFor({ timeout: 15_000 });
    log("SidePeek shows Note A content");

    // 一覧の上に重ねて出すピーク（z-index 100）でも、ブロックの ＋ ⠿ がピークの手前に見える。
    // ⠿ は body 直下へ出るので、重ね順の基準を上げないとピークの裏に回る（app.css の
    // .gph-editor-overlaid）。DOM にあるだけでは見えているか分からないので、重なりの一番上を読む
    const peekLine = await peek.getByText("Alpha content 111").boundingBox();
    await page.mouse.move(peekLine.x + 20, peekLine.y + peekLine.height / 2, { steps: 5 });
    await page.locator(".bn-side-menu").waitFor({ timeout: 15_000 });
    const handleOnTop = await page.evaluate(() => {
      const menu = document.querySelector(".bn-side-menu");
      const r = menu.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!top && menu.contains(top);
    });
    assert(handleOnTop, "SidePeek over the note list: block handle is hidden behind the peek");
    log("SidePeek shows the block handle above the overlay");
    await page.locator('[aria-label="Close side panel"]').click();
    await peek.waitFor({ state: "hidden", timeout: 15_000 });
    log("SidePeek closed");

    // ── リロード → 一覧の URL なので一覧のまま。最後に開いていたノート B は裏で復元される ──
    await page.reload({ waitUntil: "load" });
    await page.locator("table tbody tr").first().waitFor({ timeout: 30_000 });
    // 復元が遅れて終わっても、一覧を閉じない
    await page.waitForTimeout(2_000);
    assert(await noteListTitle(page, "Note B").isVisible(), "reload on the note list must stay on the note list");
    log("note list stays open after reload");
    await page.getByRole("button").filter({ hasText: /Back\s*$/ }).first().click();
    const titleBox = page.getByRole("textbox", { name: "Note title" });
    await titleBox.waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      () => document.querySelector('textarea[aria-label="Note title"]')?.value === "Note B",
      { timeout: 30_000 }
    );
    const bodyB = await page.locator(".bn-editor").first().innerText();
    assert(bodyB.includes("Bravo content 222"), `Note B body after reload: ${JSON.stringify(bodyB)}`);
    assert(!bodyB.includes("Alpha content 111"), "Note B must not contain Note A content (cross-contamination)");
    log("Note B intact after reload");

    // ── ノート A をフルで開いて内容確認（ダブルクリック = フルオープン） ──
    await openNoteListFromSidebar(page);
    await noteListTitle(page, "Note A").dblclick();
    await page.waitForFunction(
      () => document.querySelector('textarea[aria-label="Note title"]')?.value === "Note A",
      { timeout: 30_000 }
    );
    const bodyA = await page.locator(".bn-editor").first().innerText();
    assert(bodyA.includes("Alpha content 111"), `Note A body after reload: ${JSON.stringify(bodyA)}`);
    assert(!bodyA.includes("Bravo content 222"), "Note A must not contain Note B content (cross-contamination)");
    log("Note A intact after reload");

    // ── ディスクレベルの最終検証（複製なし・内容の混線なし） ──
    const notes = readNotesOnDisk();
    assert(notes.length === 2, `expected exactly 2 notes on disk (no duplicates), found ${notes.length}`);
    const noteA = notes.find((n) => n.doc?.title === "Note A");
    const noteB = notes.find((n) => n.doc?.title === "Note B");
    assert(noteA, "Note A missing on disk");
    assert(noteB, "Note B missing on disk");
    const rawA = JSON.stringify(noteA.doc);
    const rawB = JSON.stringify(noteB.doc);
    assert(rawA.includes("Alpha content 111"), "Note A content missing on disk");
    assert(!rawA.includes("Bravo content 222"), "Note A on disk contaminated with Note B content");
    assert(rawB.includes("Bravo content 222"), "Note B content missing on disk");
    assert(!rawB.includes("Alpha content 111"), "Note B on disk contaminated with Note A content");
    log("disk-level verification passed");

    // ── この版が知らない欄と 2 ページ目を持つノート（新しい版のアプリが書いた形） ──
    const fileB = join(NOTES_DIR, noteB.file);
    const newer = JSON.parse(readFileSync(fileB, "utf-8"));
    newer.relations = [{ type: "derivedFrom", to: { note: "note-from-a-newer-build" } }];
    newer.pages[0].rowNotes = { row_1: "note-from-a-newer-build" };
    newer.pages.push({
      id: "page-2",
      title: "Second page",
      blocks: [{ id: "p2-1", type: "paragraph", props: {}, content: [{ type: "text", text: "Delta content 444", styles: {} }], children: [] }],
      labels: {},
      provLinks: [],
      knowledgeLinks: [],
    });
    writeFileSync(fileB, JSON.stringify(newer));
    const injected = readFileSync(fileB, "utf-8");
    // アプリはファイルの外からの書き換えを検知しない。メモリ上の控えを捨てるため、ページごと
    // 読み直す（開き直されるのは、最後に開いていた A）
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(
      () => document.querySelector('textarea[aria-label="Note title"]')?.value === "Note A",
      { timeout: 30_000 }
    );
    await openNoteListFromSidebar(page);
    await noteListTitle(page, "Note B").dblclick();
    await page.waitForFunction(
      () => document.querySelector('textarea[aria-label="Note title"]')?.value === "Note B",
      { timeout: 30_000 }
    );
    const paragraphB = page.locator(".bn-editor .bn-inline-content", { hasText: "Bravo content 222" }).first();
    await paragraphB.waitFor({ timeout: 15_000 });
    // 開いただけでは書かない（自動保存は 3 秒後。余裕を見て待つ）
    await page.waitForTimeout(6_000);
    assert(
      readFileSync(fileB, "utf-8") === injected,
      "opening a note that holds fields this build does not know must not rewrite it"
    );
    log("note with unknown fields: not rewritten on open");

    // 編集して保存しても、足した欄と 2 ページ目は残る
    await typeAtEnd(page, paragraphB, " Charlie 333");
    await page.keyboard.press("Control+s");
    const savedB = await waitForFileChange(fileB, injected);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    assert(JSON.stringify(savedB.pages[0]).includes("Charlie 333"), "the edit is missing on disk");
    assert(same(savedB.relations, newer.relations), "unknown top-level field was lost on save");
    assert(same(savedB.pages[0].rowNotes, newer.pages[0].rowNotes), "unknown first-page field was lost on save");
    assert(savedB.pages.length === 2, `pages after the first were lost on save (pages: ${savedB.pages.length})`);
    assert(same(savedB.pages[1], newer.pages[1]), "the second page was changed on save");
    log("note with unknown fields: kept across an edit");

    // ── ナレッジのトピック: 本文を編集して保存したあとにバナーで種類を変えても、本文が戻らない ──
    // 開いている文書の写し（activeDoc）は、ナレッジでは wikiMeta しか保存に追従しない。バナーが
    // それを土台に種類を書いていたので、開いたあとに保存した本文が、開いた時点のものへ戻っていた
    // （画面には編集後の本文が出たままなので、そのあと編集せずに閉じると編集が失われる）
    const WIKI_DIR = join(DATA_DIR, "wiki");
    const topicId = "33333333-3333-4333-8333-333333333333";
    const topicFile = join(WIKI_DIR, `${topicId}.json`);
    const seededAt = "2026-12-01T00:00:00.000Z";
    mkdirSync(WIKI_DIR, { recursive: true });
    writeFileSync(
      topicFile,
      JSON.stringify({
        version: 2,
        title: "Topic T",
        pages: [
          {
            id: "main",
            title: "Topic T",
            blocks: [{ id: "t-1", type: "paragraph", props: {}, content: [{ type: "text", text: "Echo content 555", styles: {} }], children: [] }],
            labels: {},
            provLinks: [],
            knowledgeLinks: [],
          },
        ],
        source: "ai",
        wikiMeta: {
          kind: "topic",
          derivedFromNotes: [],
          derivedFromChats: [],
          derivedFromClaims: [],
          topicMarkdown: "Echo content 555",
          generatedAt: seededAt,
          generatedBy: { model: "e2e", version: "1.0.0" },
          lastIngestedAt: seededAt,
        },
        generatedBy: { agent: "ai", sessionId: "e2e-topic", model: "e2e" },
        createdAt: seededAt,
        modifiedAt: seededAt,
      })
    );
    const topicOnDisk = () => {
      try {
        return JSON.parse(readFileSync(topicFile, "utf-8"));
      } catch {
        return null; // 書き込み途中の可能性 → poll で再試行される
      }
    };
    // ファイルは外から置いたので、ページごと読み直して一覧に載せる（開き直されるのは、最後に
    // 開いていた B）。そのあと、読み込み済みのアプリの中で URL の行き先を変えてトピックを開く
    // （行き先つきの URL で読み込むと、前回のノートの復元が後から勝つ）
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(
      () => document.querySelector('textarea[aria-label="Note title"]')?.value === "Note B",
      { timeout: 30_000 }
    );
    await page.evaluate((id) => {
      window.location.hash = `#note/wiki:${id}`;
    }, topicId);
    const paragraphT = page.locator(".bn-editor .bn-inline-content", { hasText: "Echo content 555" }).first();
    await paragraphT.waitFor({ timeout: 30_000 });
    await typeAtEnd(page, paragraphT, " Foxtrot 666");
    await page.keyboard.press("Control+s");
    await waitForCondition(
      () => JSON.stringify(topicOnDisk()?.pages?.[0] ?? null).includes("Foxtrot 666"),
      "the topic edit was not saved"
    );
    log("topic edit saved to disk");

    /** 種類を選び、ファイルに入るのを待って、そのときのファイルの中身を返す */
    const changeTopicTypeAndRead = async (type) => {
      await page.locator('[data-testid="wiki-topic-type"]').selectOption(type);
      let saved = null;
      await waitForCondition(() => {
        const doc = topicOnDisk();
        if (doc?.wikiMeta?.topicType !== type) return false;
        saved = doc;
        return true;
      }, `the topic type "${type}" was not saved`);
      return saved;
    };

    // (1) 保存の直後に種類を変える。エディタの保存がまだ終わっていなくても、待ってやり直して書く
    //     （以前は、ほかの保存の最中だと種類の変更を黙って捨てていた）
    const topicAfterFirst = await changeTopicTypeAndRead("method");
    assert(
      JSON.stringify(topicAfterFirst.pages[0]).includes("Foxtrot 666"),
      "changing the topic type right after a save rolled the saved body back"
    );
    log("topic type change right after a save: written, saved edit kept");

    // (2) もう一度編集して保存し、保存が落ち着いてから種類を変える。古い写しを土台にしていると、
    //     ここで本文が、開いた時点のもの（"Echo content 555" だけ）へ戻る
    await typeAtEnd(page, paragraphT, " Golf 777");
    await page.keyboard.press("Control+s");
    let topicAfterEdit = null;
    await waitForCondition(() => {
      const doc = topicOnDisk();
      if (!JSON.stringify(doc?.pages?.[0] ?? null).includes("Golf 777")) return false;
      topicAfterEdit = doc;
      return true;
    }, "the second topic edit was not saved");
    // エディタの保存が、直前に書いた種類を巻き戻さない（エディタは wikiMeta を、開いている文書の写しから書く）
    assert(
      topicAfterEdit.wikiMeta?.topicType === "method",
      `the editor's save rolled the topic type back (topicType: ${topicAfterEdit.wikiMeta?.topicType})`
    );
    await page.waitForTimeout(1_500);
    const topicAfterSecond = await changeTopicTypeAndRead("material");
    const topicBody = JSON.stringify(topicAfterSecond.pages[0]);
    assert(
      topicBody.includes("Foxtrot 666") && topicBody.includes("Golf 777"),
      "changing the topic type rolled the saved body back to what it was when the page was opened"
    );
    log("topic type change after the save settled: saved edits kept");

    // (3) 保存先が遅いとき。種類の保存の応答が戻る前に、編集して保存する。
    //     以前は、ほかの保存の最中に届いたエディタの保存を書かずに捨て、やり直しも無かった
    //     （編集は、次に打つかページを離れるまでファイルに入らない）。いまは先の保存が終わるのを
    //     待ってから書く。待つ前に組み立てた文書で、直前に書いた種類を巻き戻さない。
    //     応答だけを遅らせる（サーバーは先にファイルへ書く）ので、遅い実行環境に頼らず必ずこの順になる
    const SLOW_RESPONSE_MS = 2_500;
    let slowPuts = 0;
    const topicPutPattern = `**/api/storage/wiki/${topicId}`;
    const delayTopicPut = async (route) => {
      if (route.request().method() !== "PUT" || slowPuts > 0) return route.continue();
      slowPuts++;
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, SLOW_RESPONSE_MS));
      await route.fulfill({ response });
    };
    await page.route(topicPutPattern, delayTopicPut);
    await page.waitForTimeout(1_500);
    // ファイルに種類が入った時点で戻る（応答はまだブラウザに返っていない）
    await changeTopicTypeAndRead("concept");
    assert(slowPuts === 1, "the delayed topic save was not the type change");
    await typeAtEnd(page, paragraphT, " Hotel 888");
    await page.keyboard.press("Control+s");
    let topicAfterSlow = null;
    await waitForCondition(() => {
      const doc = topicOnDisk();
      if (!JSON.stringify(doc?.pages?.[0] ?? null).includes("Hotel 888")) return false;
      topicAfterSlow = doc;
      return true;
    }, "an edit saved while another knowledge-page save was in flight was not written");
    await page.unroute(topicPutPattern, delayTopicPut);
    const slowBody = JSON.stringify(topicAfterSlow.pages[0]);
    assert(
      slowBody.includes("Foxtrot 666") && slowBody.includes("Golf 777"),
      "the save that waited for another save lost earlier edits"
    );
    assert(
      topicAfterSlow.wikiMeta?.topicType === "concept",
      `the save that waited for another save rolled the topic type back (topicType: ${topicAfterSlow.wikiMeta?.topicType})`
    );
    log("edit saved while another knowledge-page save was in flight: written after it, topic type kept");

    // (4) 通常のノートも同じ。ナレッジのページの保存（エディタの外の保存）が続いているあいだに
    //     ノートを保存すると、以前は書かずに捨て、やり直しも無かった。いまは先の保存が終わったら書く。
    //     種類の保存の応答を長く遅らせ、そのあいだにノート B へ移って編集し、保存する
    const SLOW_OUTER_MS = 15_000;
    let slowOuterPuts = 0;
    let outerReleasedAt = 0;
    const delayOuterPut = async (route) => {
      if (route.request().method() !== "PUT" || slowOuterPuts > 0) return route.continue();
      slowOuterPuts++;
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, SLOW_OUTER_MS));
      outerReleasedAt = Date.now();
      await route.fulfill({ response });
    };
    await page.route(topicPutPattern, delayOuterPut);
    const revisionsBeforeOuter = JSON.parse(readFileSync(fileB, "utf-8")).documentProvenance?.revisions?.length ?? 0;
    await page.waitForTimeout(1_500);
    await changeTopicTypeAndRead("method");
    assert(slowOuterPuts === 1, "the delayed topic save was not the type change");
    await page.evaluate((id) => {
      window.location.hash = `#note/${id}`;
    }, noteB.file.replace(/\.json$/, ""));
    await page.waitForFunction(
      () => document.querySelector('textarea[aria-label="Note title"]')?.value === "Note B",
      { timeout: 30_000 }
    );
    const paragraphB4 = page.locator(".bn-editor .bn-inline-content", { hasText: "Bravo content 222" }).first();
    await paragraphB4.waitFor({ timeout: 15_000 });
    await typeAtEnd(page, paragraphB4, " India 999");
    await page.keyboard.press("Control+s");
    assert(outerReleasedAt === 0, "the knowledge-page save finished before the note was saved (the stage did not run in order)");
    await waitForCondition(
      () => readFileSync(fileB, "utf-8").includes("India 999"),
      "a note saved while a knowledge-page save was in flight was not written"
    );
    assert(outerReleasedAt > 0, "the note was written before the knowledge-page save finished");
    await page.unroute(topicPutPattern, delayOuterPut);
    const noteAfterOuter = JSON.parse(readFileSync(fileB, "utf-8"));
    assert(
      JSON.stringify(noteAfterOuter).includes("Delta content 444") && noteAfterOuter.relations?.length === 1,
      "the retried note save lost fields the note already had"
    );
    // 書かずに戻した保存のあとのやり直しも、版の記録を刻む（以前は「変わっていない」と見て刻まなかった）
    const revisionsAfterOuter = noteAfterOuter.documentProvenance?.revisions?.length ?? 0;
    assert(
      revisionsAfterOuter === revisionsBeforeOuter + 1,
      `the retried note save did not record exactly one revision (${revisionsBeforeOuter} -> ${revisionsAfterOuter})`
    );
    assert(
      topicOnDisk()?.wikiMeta?.topicType === "method",
      "the knowledge-page save that was in flight was lost"
    );
    log("note saved while a knowledge-page save was in flight: written after it");

    // (5) 保存の応答が戻る前にノートを離れる。保存は書けているので、離れるときの書き出しは
    //     何も書かない（取り置いた古い文書で書き直すと、いま刻んだ版の記録を消す）
    const SLOW_NOTE_MS = 8_000;
    let slowNotePuts = 0;
    let noteReleasedAt = 0;
    const notePutPattern = `**/api/storage/notes/${noteB.file.replace(/\.json$/, "")}`;
    const delayNotePut = async (route) => {
      if (route.request().method() !== "PUT" || slowNotePuts > 0) return route.continue();
      slowNotePuts++;
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, SLOW_NOTE_MS));
      noteReleasedAt = Date.now();
      await route.fulfill({ response });
    };
    let notePutsSeen = 0;
    const countNotePut = (request) => {
      if (request.method() === "PUT" && request.url().includes(`/api/storage/notes/${noteB.file.replace(/\.json$/, "")}`)) notePutsSeen++;
    };
    await page.waitForTimeout(1_500);
    await page.route(notePutPattern, delayNotePut);
    page.on("request", countNotePut);
    await typeAtEnd(page, paragraphB4, " Juliet 000");
    await page.keyboard.press("Control+s");
    let noteWhileSaving = null;
    await waitForCondition(() => {
      const raw = readFileSync(fileB, "utf-8");
      if (!raw.includes("Juliet 000")) return false;
      noteWhileSaving = raw;
      return true;
    }, "the note edit was not saved");
    // 応答はまだ戻っていない。ここでノート A へ移る
    await page.evaluate((id) => {
      window.location.hash = `#note/${id}`;
    }, noteA.file.replace(/\.json$/, ""));
    await page.waitForFunction(
      () => document.querySelector('textarea[aria-label="Note title"]')?.value === "Note A",
      { timeout: 30_000 }
    );
    assert(noteReleasedAt === 0, "the note save finished before the note was left (the stage did not run in order)");
    await page.waitForTimeout(SLOW_NOTE_MS + 4_000);
    page.off("request", countNotePut);
    await page.unroute(notePutPattern, delayNotePut);
    assert(slowNotePuts === 1, "the delayed note save did not happen");
    assert(notePutsSeen === 1, `leaving a note while its save was in flight wrote it again (${notePutsSeen} writes)`);
    assert(
      readFileSync(fileB, "utf-8") === noteWhileSaving,
      "leaving a note while its save was in flight rewrote the note"
    );
    log("leaving a note while its save was in flight: not written again, revision kept");

    await context.tracing.stop();
    await context.close();
  } catch (err) {
    await saveFailureArtifacts(page, context, err);
    throw err;
  } finally {
    await browser.close().catch(() => {});
  }
}

let failed = false;
try {
  await run();
  log("PASS: save-path smoke test");
} catch (err) {
  failed = true;
  console.error("[e2e] FAIL:", err);
} finally {
  killChildren();
  // プロセスグループの終了を少し待ってから抜ける（port の解放）
  await new Promise((r) => setTimeout(r, 500));
}
process.exit(failed ? 1 : 0);
