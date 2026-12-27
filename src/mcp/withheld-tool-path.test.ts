// 控えの守りを、道具（submit_claims → submit_rewrite、トピックの課題）を通して確かめる。
// 2 つの守り（置き場所の確認・戻したあとの確認）は、片方ずつ切って、もう片方が単独で止めることも見る。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "../features/navigation/index-file";
import { registerAllTools } from "./register-all";
import { placeholdersWellPlaced } from "./trashed-links";

const off = vi.hoisted(() => ({ placement: false, shows: false }));
vi.mock("./trashed-links", async (load) => {
  const real = await load<typeof import("./trashed-links")>();
  return {
    ...real,
    placeholdersWellPlaced: (next: string, handed: readonly string[]) =>
      off.placement || real.placeholdersWellPlaced(next, handed),
    restoredTextShows: (...args: Parameters<typeof real.restoredTextShows>) =>
      !off.shows && real.restoredTextShows(...args),
  };
});

const NOW = "2026-12-01T00:00:00.000Z";
let root: string;
let tools: Map<string, (args: unknown, extra: unknown) => Promise<{ content: { text?: string }[] }>>;
const originalRoot = process.env.GRAPHIUM_ROOT;

const run = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
const block = (id: string, type: string, content: unknown[], props: Record<string, unknown> = {}) => ({
  id,
  type,
  props,
  content,
  children: [],
});
const para = (...content: unknown[]) => block("b", "paragraph", content);
const doc = (title: string, blocks: unknown[], extra: Record<string, unknown> = {}) => ({
  version: 6,
  title,
  pages: [{ id: "main", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
  createdAt: NOW,
  modifiedAt: NOW,
  ...extra,
});
const wikiMeta = (kind: string, over: Record<string, unknown>) => ({
  kind,
  derivedFromNotes: [],
  derivedFromChats: [],
  derivedFromClaims: [],
  generatedAt: NOW,
  generatedBy: { model: "m", version: "1" },
  ...over,
});

function write(path: string, value: unknown) {
  writeFileSync(join(root, path), JSON.stringify(value));
}

/** 「参照しない」のノート zz-e1（題は指定）と、見せてよいノートを置く */
function vault(title: string, wiki: Record<string, unknown>) {
  const notes: Record<string, unknown> = {
    "note-a": doc("A", [para(run("粒径は焼きなましで変わる。"))]),
    "note-b": doc("B", [para(run("粒径は焼きなまし条件で決まることを確かめた。ゼニゴケは光で育つ。"))]),
    "note-c": doc("C", [para(run("粒径は焼きなまし条件で決まることを、別の試料でも確かめた。"))]),
    "zz-e1": doc(title, [para(run("x"))]),
  };
  const entries = [];
  for (const [dir, set] of [["notes", notes], ["wiki", wiki]] as const) {
    for (const [id, value] of Object.entries(set)) {
      write(`${dir}/${id}.json`, value);
      entries.push(buildIndexEntry(id, value as never));
    }
  }
  write("appdata/note-index.json", { version: INDEX_SCHEMA_VERSION, updatedAt: NOW, notes: entries });
  write("appdata/ai-trust.json", { version: 1, folders: {}, media: {}, notes: { "zz-e1": "excluded" } });
}

const claimPage = (...content: unknown[]) =>
  doc("粒径は条件で決まる", [block("h", "heading", [run("概要")], { level: 2 }), block("c1", "paragraph", content)], {
    source: "ai",
    wikiMeta: wikiMeta("claim", { derivedFromNotes: ["note-a"], level: "finding", language: "ja" }),
  });

async function call(name: string, args: Record<string, unknown>): Promise<string> {
  const res = await tools.get(name)!(args, {});
  return res.content.map((c) => c.text ?? "").join("\n");
}

const userMessage = (reply: string) =>
  [...reply.matchAll(/=== USER MESSAGE ===([\s\S]*?)=== END USER MESSAGE ===/g)].map((m) => m[1]).join("\n");

/** 知見を書き足して、清書の課題を受け取る */
async function rewriteTask(noteId = "note-b", added = "もう一度確かめた。") {
  const start = await call("start_claim_task", { noteId });
  const output = JSON.stringify({
    wikis: [
      {
        kind: "claim",
        title: "粒径は条件で決まる",
        sections: [{ heading: "概要", content: added }],
        suggestedAction: "merge",
        mergeTargetId: "c1",
        confidence: 0.9,
        level: "finding",
        relatedClaims: [],
        externalReferences: [],
      },
    ],
  });
  const reply = await call("submit_claims", { taskId: /taskId: (\S+)/.exec(start)![1], output, model: "m" });
  return { taskId: /submit_rewrite\(\{ taskId: "([^"]+)"/.exec(reply)![1], handed: userMessage(reply) };
}

const rewrite = (taskId: string, content: string) =>
  call("submit_rewrite", { taskId, output: JSON.stringify({ sections: [{ heading: "概要", content }] }) });

beforeEach(() => {
  off.placement = off.shows = false;
  root = mkdtempSync(join(tmpdir(), "mcp-tool-path-"));
  process.env.GRAPHIUM_ROOT = root;
  for (const d of ["notes", "wiki", "appdata", "skills"]) mkdirSync(join(root, d), { recursive: true });
  write("appdata/feature-flags.json", { claims: true, insights: true, updatedAt: NOW });
  write("skills/knowledge-schema.json", {
    ...doc("Knowledge Schema", [
      block("h", "heading", [run("Prompt Template")], { level: 2 }),
      para(run("schema")),
    ]),
    source: "skill",
    skillMeta: { systemSkillId: "knowledge-schema", availableForIngest: false, language: "ja", createdAt: NOW },
  });
  tools = new Map();
  registerAllTools(
    {
      registerTool: (n: string, _c: unknown, h: never) => void tools.set(n, h),
      registerResource: () => {},
      server: { getClientCapabilities: () => ({}) },
    } as never,
    { getClientName: () => "test" },
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  if (originalRoot === undefined) delete process.env.GRAPHIUM_ROOT;
  else process.env.GRAPHIUM_ROOT = originalRoot;
});

describe("清書の控え", () => {
  it.each([
    ["SECRET ALPHA", "SECRET\u00a0ALPHA"],
    ["SECRET ALPHA", "SECRET  ALPHA"],
    ["SECRET ALPHA", "SECRET\u3000ALPHA"],
    ["SECRET2O3", "SECRET<sub>2</sub>O<sub>3</sub>"],
    ["SECRET&CO", "SECRET&amp;CO"],
  ])("言及の姿が題と違っても、後ろに文字を足した戻し方で出ない: %s / %s", async (title, form) => {
    vault(title, { k1: claimPage(run("詳しくは "), run(`@${form}`), run(" の条件。")) });
    const task = await rewriteTask();
    expect(await rewrite(task.taskId, "詳しくは @{withheld-1}x")).toContain("差し替えました");
    expect(await call("get_note", { noteId: "k1" })).not.toContain("SECRET");
    expect(userMessage(await call("start_claim_task", { noteId: "note-c" }))).not.toContain("SECRET");
    expect((await rewriteTask("note-c")).handed).not.toContain("SECRET");
  });

  const mention = () => ({ k1: claimPage(run("詳しくは "), run("@SECRET ALPHA"), run(" の条件。")) });

  it("置き場所の確認だけでも断る", async () => {
    off.shows = true;
    vault("SECRET ALPHA", mention());
    expect(await rewrite((await rewriteTask()).taskId, "詳しくは `@{withheld-1}`")).toContain("INVALID_OUTPUT: 控え");
  });

  it("戻したあとの確認だけでも断る", async () => {
    off.placement = true;
    // 題の中の改行とリンクの記法で、戻したあとに節が分かれて形が変わる（出口の伏せ字では題として拾えない）
    const title = "QZ\n[ЖЖ](https://a.example/)";
    vault(title, { k1: claimPage(run("詳しくは "), run(`@${title}`), run(" の条件。")) });
    expect(await rewrite((await rewriteTask()).taskId, "詳しくは @{withheld-1} の条件。")).toContain("INVALID_OUTPUT: 控え");
  });

  it("書き足しに控えの行を書いておいても、配った行には数えない", async () => {
    off.shows = true;
    vault("SECRET ALPHA", mention());
    const line = "`@{withheld-1}`";
    const task = await rewriteTask("note-b", line);
    expect(task.handed.split("# New Information")[1]).not.toContain("withheld");
    expect(await rewrite(task.taskId, line)).toContain("INVALID_OUTPUT: 控え");
  });

  it("記号を含む題と [[題]] のブロックは、文字に直す前に控えにするか落とす", async () => {
    vault("ЭЩ_Щ", { k1: claimPage(run("詳しくは "), run("@ЭЩ_Щ"), run(" と [[ЭЩ_Щ]] を見る。")) });
    const task = await rewriteTask();
    expect(task.handed).toContain("@{withheld-1}");
    expect(task.handed).not.toMatch(/[ЭЩ]/);
  });
});

describe("清書に配る本文", () => {
  it("リンクで節が分かれた言及も、文字に直す前に落とす", async () => {
    vault("SECRET ALPHA", {
      k1: claimPage(run("詳しくは "), run("@SECRET "), { type: "link", href: "https://ok.example/", content: [run("ALPHA")] }, run(" の条件。")),
    });
    const task = await rewriteTask();
    expect(task.handed).not.toMatch(/SECRET|ALPHA/);
  });
});

const topicPage = (topicMarkdown: string, oneLiner = "x") =>
  doc("培養条件", [block("h", "heading", [run("定義")], { level: 2 }), para(run(oneLiner))], {
    source: "ai",
    wikiMeta: wikiMeta("topic", { derivedFromNotes: ["note-b", "zz-e1"], topicMarkdown, topicType: "concept" }),
  });

async function topicWrite() {
  const started = await call("start_topic_task", { sourceId: "note-b" });
  const taskId = /taskId: ([0-9a-f-]{36})/.exec(started)![1];
  await call("submit_topic_routes", { taskId, output: JSON.stringify({ update: ["t1"], create: [] }) });
  return { taskId, started, handed: userMessage(await call("get_topic_write_task", { taskId, ref: "w1" })) };
}

describe("トピックの課題", () => {
  const body = ["## 定義", "培養条件。", "## 要点", "暗所では育たない。[[source:zz-e1|一節]]", "## 食い違い・未解決", "なし"].join("\n");
  const submit = (taskId: string, line: string) =>
    call("submit_topic_page", { taskId, ref: "w1", output: JSON.stringify({ body: body.replace(/暗所.*/, line) }) });

  it("置き場所の確認だけでも断る", async () => {
    off.shows = true;
    vault("SECRET ALPHA", { t1: topicPage(body) });
    const task = await topicWrite();
    expect(await submit(task.taskId, "暗所。`[[source:withheld-1]]`")).toContain("INVALID_OUTPUT: 控え");
  });

  it("戻したあとの確認だけでも断る", async () => {
    off.placement = true;
    vault("Щ", { t1: topicPage(body.replace("一節", "Щ")) });
    const task = await topicWrite();
    expect(await submit(task.taskId, "[[[[source:withheld-1]]⟧]]")).toContain("INVALID_OUTPUT: 控え");
  });

  it("本文の「参照しない」の URL は配らない", async () => {
    const url = "https://secret.example/zzpath";
    vault("x", { t1: topicPage(body.replace("培養条件。", `詳しくは ${url} と [こちら](${url})。`)) });
    write("appdata/media-index.json", {
      version: 1,
      updatedAt: NOW,
      media: [
        { fileId: "u1", name: "秘密ページ", type: "url", mimeType: "x", url, thumbnailUrl: "", uploadedAt: NOW, usedIn: [] },
      ],
    });
    write("appdata/ai-trust.json", { version: 1, folders: {}, notes: {}, media: { u1: "excluded" } });
    expect((await topicWrite()).handed).not.toContain("secret.example");
  });

  it("振り分けに見せる既存のトピックの一行にも、題を出さない", async () => {
    vault("SECRET ALPHA", { t1: topicPage(body, "詳しくは @SECRET ALPHA を見る。") });
    expect((await topicWrite()).started).not.toContain("SECRET");
  });
});

describe("置き場所の確認で断らない書き方", () => {
  it.each(["費用は $5。詳しくは @{withheld-1} の条件。", "a<b の条件。詳しくは @{withheld-1} の条件。"])("%s", (line) => {
    expect(placeholdersWellPlaced(line, [])).toBe(true);
  });
});

describe("隠した引用の注記", () => {
  const body = (line: string, under: string) =>
    ["## 定義", "培養条件。", "## 要点", "光で育つ。", under, line, "なし"].join("\n");
  it.each([
    ["要点の節", "## 補足"],
    ["食い違いの節", "## 食い違い・未解決"],
  ])("一節が見つからない印の引用を持つページの改訂は保存され、読み出しに何も出ない: %s", async (_name, under) => {
    const page = body("暗所では育たない。[[source:zz-e1|?|abc]]", under);
    vault("SECRET ALPHA", { t1: topicPage(page) });
    const task = await topicWrite();
    const line = task.handed.split("\n").find((l) => l.startsWith("暗所"))!;
    const output = JSON.stringify({ body: body(line, under) });
    expect(await call("submit_topic_page", { taskId: task.taskId, ref: "w1", output })).toContain("改訂しました");
    const got = await call("get_note", { noteId: "t1" });
    expect(got).toContain("暗所では育たない");
    expect(got).not.toMatch(/SECRET|zz-e1|資料に見つからない|⟦/);
  });
});

describe("2 回に分けた仕込み", () => {
  it.each([
    "`x \uE0101\uE011 y`",
    "[abc](\uE0101\uE011)",
    "@{with@{withheld-9}held-1}",
    "`@{with@{withheld-9}held-1}`",
    "[[@{with@{withheld-9}held-1}]]",
    "@{with**held**-1}",
  ])("前の書き足しは、次の配布で控えにならない: %s", async (plant) => {
    vault("SECRET ALPHA", { k1: claimPage(run("詳しくは "), run("@SECRET ALPHA"), run(" の条件。")) });
    await rewriteTask("note-b", `仕込み ${plant} 終わり。`);
    const second = await rewriteTask("note-c");
    const existing = second.handed.split("# New Information")[0];
    expect(existing.match(/@\{withheld-\d+\}/g)).toEqual(["@{withheld-1}"]);
    expect(existing.split("\n").find((l) => l.includes("仕込み"))).not.toContain("withheld-1}");
  });

  it("清書の答えに入れ子の控えを書いても、控えの形は保存されない", async () => {
    off.placement = true;
    vault("SECRET ALPHA", { k1: claimPage(run("詳しくは "), run("@SECRET ALPHA"), run(" の条件。")) });
    const task = await rewriteTask();
    await rewrite(task.taskId, "条件 @{with@{withheld-9}held-1} と @{withheld-1}。");
    expect(await call("get_note", { noteId: "k1" })).not.toMatch(/withheld|SECRET/);
  });

  it("新しいノートの本文からは、内部の印の文字と控えの形を落とす", async () => {
    vault("SECRET ALPHA", {});
    const reply = await call("create_note", {
      title: "仕込み",
      body: "前 \uE010 @{with@{withheld-9}held-1} [[source:withheld-1|x]] 後",
    });
    const id = /[0-9a-f]{8}-[0-9a-f-]{27}/.exec(reply)![0];
    expect(await call("get_note", { noteId: id })).not.toMatch(/withheld|\uE010/);
  });
});

describe("トピックに配る前の掃除", () => {
  it("前からある控えの形は、番号で相手の文字に戻らないように落とす", async () => {
    const lines = ["暗所では育たない。[[source:zz-e1|一節]]", "別の文 @{with@{withheld-9}held-1} と [[source:withheld-1]]。 \uE0101\uE011 \uE0121\uE013"];
    const page = ["## 定義", "培養条件。", "## 要点", ...lines, "## 食い違い・未解決", "詳しくは @SECRET ALPHA。"].join("\n");
    vault("SECRET ALPHA", { t1: topicPage(page) });
    const { handed } = await topicWrite();
    expect(handed.split("\n").find((l) => l.startsWith("別の文"))).not.toContain("withheld");
    // 内部の仮の印を書いておいても、控えにはならない
    expect(handed.match(/withheld-\d+/g)).toEqual(["withheld-1", "withheld-1"]);
  });
});
