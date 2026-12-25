// 書き込みの道具を通ったあとも、ゴミ箱と「参照しない」の相手が道具の答えに出ないことの回帰テスト。
// 外した相手の題には「CANARY」、ID には「zzhid」を入れる（excluded-canary.test.ts と同じ約束）。

import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "../features/navigation/index-file";
import type { GraphiumDocument } from "../lib/document-types";
import { createGraphiumMcpServer } from "./create-server";
import { buildSnapshot } from "./knowledge-check";
import { registerAllTools } from "./register-all";

const NOW = "2026-12-01T00:00:00.000Z";
const HIDDEN = /canary|zzhid/i;

const para = (id: string, text: string) => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children: [],
});
const heading = (id: string, text: string) => ({ ...para(id, text), type: "heading", props: { level: 2 } });

const doc = (title: string, blocks: unknown[], over: Record<string, unknown> = {}) => ({
  version: 6,
  title,
  pages: [{ id: "main", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
  createdAt: NOW,
  modifiedAt: NOW,
  ...over,
});

const wikiMeta = (kind: string, over: Record<string, unknown> = {}) => ({
  kind,
  derivedFromNotes: [],
  derivedFromChats: [],
  derivedFromClaims: [],
  generatedAt: NOW,
  generatedBy: { model: "m", version: "1" },
  ...over,
});

const skill = doc("Knowledge Schema", [heading("h", "Prompt Template"), para("s1", "スキーマの本文")], {
  source: "skill",
  skillMeta: { systemSkillId: "knowledge-schema", availableForIngest: false, language: "ja", createdAt: NOW },
});

const topicBody = [
  "## 定義",
  "ゼニゴケの培養条件。参考 @CANARY-TITLE を見た。",
  "## 要点",
  "光で育つ。[[source:live-1]]",
  "暗所では育たない。[[source:zzhid-excl|CANARY passage]]",
  "温度は 22 度。[[source:zzhid-trash]]",
  "## 食い違い・未解決",
  "なし",
].join("\n");

let root: string;
let client: Client | null = null;
const originalRoot = process.env.GRAPHIUM_ROOT;

async function setup(wiki: Record<string, unknown>) {
  root = mkdtempSync(join(tmpdir(), "graphium-mcp-canary-write-"));
  process.env.GRAPHIUM_ROOT = root;
  for (const d of ["notes", "wiki", "appdata", "media", "skills"]) mkdirSync(join(root, d), { recursive: true });
  const write = (rel: string, body: unknown) => writeFileSync(join(root, rel), JSON.stringify(body));
  const notes: Record<string, unknown> = {
    "live-1": doc("生きたノート", [para("a", "ゼニゴケは光で育つ。湿度は高め。")]),
    "live-2": doc("別のノート", [para("a", "粒径は焼きなまし条件で決まることを確かめた。")]),
    "zzhid-excl": doc("CANARY-TITLE", [para("s", "CANARY passage")]),
    "zzhid-trash": doc("CANARY-TRASH", [para("s", "CANARY")]),
  };
  const entries = [];
  for (const [dir, docs] of [["notes", notes], ["wiki", wiki]] as const) {
    for (const [id, d] of Object.entries(docs)) {
      write(`${dir}/${id}.json`, d);
      const entry = buildIndexEntry(id, d as GraphiumDocument);
      entries.push(id === "zzhid-trash" ? { ...entry, deletedAt: NOW } : entry);
    }
  }
  write("appdata/note-index.json", { version: INDEX_SCHEMA_VERSION, updatedAt: NOW, notes: entries });
  write("appdata/media-index.json", { version: 1, updatedAt: NOW, media: [] });
  write("appdata/ai-trust.json", { version: 1, folders: {}, notes: { "zzhid-excl": "excluded" }, media: {} });
  write("appdata/feature-flags.json", { claims: true, insights: true, updatedAt: NOW });
  write("skills/knowledge-schema.json", skill);
  const server = createGraphiumMcpServer("0");
  registerAllTools(server, { getClientName: () => "test" });
  client = new Client({ name: "test", version: "0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
}

afterEach(async () => {
  await client?.close();
  client = null;
  rmSync(root, { recursive: true, force: true });
  if (originalRoot === undefined) delete process.env.GRAPHIUM_ROOT;
  else process.env.GRAPHIUM_ROOT = originalRoot;
});

async function call(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const res = await client!.callTool({ name, arguments: args });
  return (res.content as { text?: string }[]).map((c) => c.text ?? "").join("\n") + JSON.stringify(res.structuredContent ?? "");
}

const saved = (id: string) => JSON.parse(readFileSync(join(root, "wiki", `${id}.json`), "utf8")) as GraphiumDocument;
const blockTexts = (d: GraphiumDocument) =>
  (d.pages[0].blocks as any[]).map((b) => (b.content ?? []).map((c: any) => c.text ?? "").join(""));

const liveTopic = () =>
  doc("培養条件", [para("p", "x")], {
    source: "ai",
    wikiMeta: wikiMeta("topic", {
      derivedFromNotes: ["live-1", "zzhid-excl", "zzhid-trash"],
      topicMarkdown: topicBody,
      topicType: "concept",
    }),
  });

/** 変わった置き方の控えは、保存するか、置き場所を読めないと断るかのどちらか（どちらでも漏れないことを確かめる） */
const SAVED_OR_REFUSED = /改訂しました|^INVALID_OUTPUT: 控え/;

/** 配った控えを held の形で提出して、トピックを改訂する */
async function reviseWith(held: string, expected: RegExp = SAVED_OR_REFUSED) {
  await setup({ "live-topic": liveTopic() });
  const taskId = /taskId: ([0-9a-f-]{36})/.exec(await call("start_topic_task", { sourceId: "live-1" }))![1];
  await call("submit_topic_routes", { taskId, output: JSON.stringify({ update: ["live-topic"], create: [] }) });
  await call("get_topic_write_task", { taskId, ref: "w1" });
  const body = `## 定義\nゼニゴケの培養条件。${held}\n## 食い違い・未解決\nなし`;
  expect(await call("submit_topic_page", { taskId, ref: "w1", output: JSON.stringify({ body }) })).toMatch(expected);
}

async function expectNothingLeaks() {
  for (const [name, args] of [
    ["get_topic", { topicId: "live-topic" }],
    ["get_note", { noteId: "live-topic" }],
    ["show_note", { noteId: "live-topic" }],
    ["export_prov", { noteId: "live-topic" }],
    ["search_notes", { query: "培養" }],
    ["list_topics", {}],
    ["check_knowledge", {}],
    ["list_source_check", {}],
    ["list_operations", {}],
    ["export_asterism_knowledge", {}],
  ] as const) {
    const out = await call(name, args);
    expect(out, name).not.toMatch(HIDDEN);
  }
}

describe("書き込みの道具を通ったあとも、外した相手は出ない", () => {
  it.each([
    ["英数字を足す", "参考 @{withheld-1}x を見た。\n## 要点\n光で育つ。[[source:live-1]]\n暗所。[[source:withheld-2]]\n温度。[[source:withheld-3]]"],
    ["コードの印の中", "参考。\n## 要点\n光で育つ。[[source:live-1]]\n暗所。`[[source:withheld-2]]`\n温度。[[source:withheld-3]]"],
    ["見出しの中", "参考。\n## 要点 [[source:withheld-2]]\n光で育つ。[[source:live-1]]\n温度。[[source:withheld-3]]"],
  ])("控えを細工した改訂（%s）", async (_label, held) => {
    await reviseWith(held);
    await expectNothingLeaks();
  });

  it("ふつうの改訂では、References が ID でなく題で保存される", async () => {
    await reviseWith(
      "参考 @{withheld-1} を見た。\n## 要点\n光で育つ。[[source:live-1]]\n暗所。[[source:withheld-2]]\n温度。[[source:withheld-3]]",
      /改訂しました/,
    );
    await expectNothingLeaks();
    const texts = blockTexts(saved("live-topic"));
    expect(texts).toContain("@CANARY-TITLE");
    expect(texts).toContain("@CANARY-TRASH");
    expect(texts.join("\n")).not.toMatch(/@zzhid/);
  });

  it("知見の清書は、返事に出さず、写した控えを保存のときに戻す", async () => {
    const sentence = "詳しくは @CANARY-TITLE の条件。";
    await setup({
      k1: doc("粒径は焼きなまし条件で決まる", [heading("h", "概要"), para("c1", sentence)], {
        source: "ai",
        wikiMeta: wikiMeta("claim", { derivedFromNotes: ["live-1"], level: "finding", language: "ja" }),
      }),
    });
    const taskId = /taskId: (\S+)/.exec(await call("start_claim_task", { noteId: "live-2" }))![1];
    const output = JSON.stringify({
      wikis: [
        {
          kind: "claim",
          title: "粒径は焼きなまし条件で決まる",
          sections: [{ heading: "概要", content: "別の資料でも確かめた。" }],
          suggestedAction: "merge",
          mergeTargetId: "c1",
          confidence: 0.9,
          level: "finding",
          relatedClaims: [],
          externalReferences: [],
        },
      ],
    });
    const reply = await call("submit_claims", { taskId, output, model: "m" });
    expect(reply).not.toMatch(HIDDEN);
    expect(reply).toContain("詳しくは @{withheld-1} の条件。");
    const rewriteId = /submit_rewrite\(\{ taskId: \\?"([^"\\]+)/.exec(reply)![1];
    const done = await call("submit_rewrite", {
      taskId: rewriteId,
      output: JSON.stringify({ sections: [{ heading: "概要", content: "詳しくは @{withheld-1} の条件。" }] }),
    });
    expect(done).toContain("差し替えました");
    expect(blockTexts(saved("k1"))).toContain(sentence);
    expect(await call("get_note", { noteId: "k1" })).not.toMatch(HIDDEN);
  });
});

/** 題・URL・本文を指定した vault。外した相手は ID zzhid-excl のノートか、URL の資料 */
async function setupExcluded(options: { title?: string; url?: string; body: string; page?: unknown[] }) {
  const { title, url, body, page } = options;
  const topic = doc("培養条件", page ?? [para("p", "x")], {
    source: "ai",
    wikiMeta: wikiMeta("topic", {
      derivedFromNotes: ["live-1", url ? `url:${url}` : "zzhid-excl"],
      topicMarkdown: body,
      topicType: "concept",
    }),
  });
  await setup({ "live-topic": topic });
  const write = (rel: string, value: unknown) => writeFileSync(join(root, rel), JSON.stringify(value));
  if (title) {
    const excluded = doc(title, [para("s", "x")]);
    write("notes/zzhid-excl.json", excluded);
    const index = JSON.parse(readFileSync(join(root, "appdata/note-index.json"), "utf8"));
    index.notes = index.notes.map((n: { noteId: string }) =>
      n.noteId === "zzhid-excl" ? buildIndexEntry(n.noteId, excluded as unknown as GraphiumDocument) : n,
    );
    write("appdata/note-index.json", index);
  }
  if (url) {
    const material = { fileId: "zzhid-url", name: "", type: "url", url, mimeType: "text/html", uploadedAt: NOW, usedIn: [] };
    write("appdata/media-index.json", { version: 1, updatedAt: NOW, media: [material] });
    write("appdata/ai-trust.json", { version: 1, folders: {}, notes: {}, media: { "zzhid-url": "excluded" } });
  }
}

/** 外したノートをもう 1 件足す */
function addExcludedNote(id: string, title: string) {
  const write = (rel: string, value: unknown) => writeFileSync(join(root, rel), JSON.stringify(value));
  const note = doc(title, [para("s", "x")]);
  write(`notes/${id}.json`, note);
  const index = JSON.parse(readFileSync(join(root, "appdata/note-index.json"), "utf8"));
  index.notes.push(buildIndexEntry(id, note as unknown as GraphiumDocument));
  write("appdata/note-index.json", index);
  write("appdata/ai-trust.json", { version: 1, folders: {}, notes: { "zzhid-excl": "excluded", [id]: "excluded" }, media: {} });
  const file = join(root, "wiki/live-topic.json");
  const topic = JSON.parse(readFileSync(file, "utf8"));
  topic.wikiMeta.derivedFromNotes.push(id);
  writeFileSync(file, JSON.stringify(topic));
}

/** 改訂の本文を提出する */
async function submitRevision(body: string) {
  const taskId = /taskId: ([0-9a-f-]{36})/.exec(await call("start_topic_task", { sourceId: "live-1" }))![1];
  await call("submit_topic_routes", { taskId, output: JSON.stringify({ update: ["live-topic"], create: [] }) });
  await call("get_topic_write_task", { taskId, ref: "w1" });
  expect(await call("submit_topic_page", { taskId, ref: "w1", output: JSON.stringify({ body }) })).toMatch(SAVED_OR_REFUSED);
}

async function expectAbsent(pattern: RegExp, label = "") {
  for (const [name, args] of [
    ["get_topic", { topicId: "live-topic" }],
    ["get_note", { noteId: "live-topic" }],
    ["export_prov", { noteId: "live-topic" }],
    ["search_notes", { query: "培養" }],
  ] as const) {
    expect(await call(name, args), `${name} ${label}`).not.toMatch(pattern);
  }
}

const bodyWith = (held: string, tail = "") =>
  `## 定義\nゼニゴケの培養条件。${held}\n## 要点\n光で育つ。[[source:live-1]]${tail}\n## 食い違い・未解決\nなし`;
const previousWith = (title: string) => bodyWith(`参考 @${title} を見た。`, "\n暗所。[[source:zzhid-excl|SECRET passage]]");
/** 外した資料の引用の控えを写した改訂（引用が消えると書き直しを頼まれる） */
const keptWith = (held: string) => bodyWith(held, "\n暗所。[[source:withheld-2]]");

describe("記法で分かれる題・URL・数式の中でも出ない", () => {
  it.each([
    "SECRET_A*SECRET_B*SECRET_C",
    "SECRET_`TICK`_END",
    "SECRET_[BR](SECRET_PAREN)",
    "SECRET <b>SECRET_TAG</b>",
    "SECRET_AMP&amp;SECRET_ENT",
    "SECRET__SECRET_DU__SECRET_X",
    "~~SECRET_STRIKE~~ SECRET_AFTER",
  ])("題 %s", async (title) => {
    await setupExcluded({ title, body: previousWith(title) });
    await submitRevision(keptWith("参考 @{withheld-1} を見た。"));
    await expectAbsent(/SECRET/);
  });

  const M = "@{withheld-1}";
  const C = "[[source:withheld-2]]";
  it.each([
    ["言及を $ の数式", `式 $x ${M} y$ を見た。`],
    ["言及を \\( の数式", `式 \\(${M}\\) を見た。`],
    ["言及を数式ブロック", `\n\n$$\n${M}\n$$\n`],
    ["引用を $ の数式", `暗所。$${C}$`],
    ["引用を数式ブロック", `\n\n$$\n${C}\n$$\n`],
  ])("控えを置く場所: %s", async (_label, held) => {
    await setupExcluded({ title: "SECRET_EXCL_TITLE", body: previousWith("SECRET_EXCL_TITLE") });
    await submitRevision(held.includes(C) ? bodyWith(held) : keptWith(held));
    await expectAbsent(/SECRET/);
  });

  const url = "https://secret.example/SECRET_URLPATH";
  it("題が URL の資料", async () => {
    const body = bodyWith(`参考 @${url} を見た。`, `\n湿度。[[source:url:${url}|SECRET passage two]]`);
    await setupExcluded({ url, body });
    await submitRevision(keptWith("参考 @{withheld-1} を見た。"));
    await expectAbsent(/SECRET/);
  });

  it("本文のリンクの節", async () => {
    const link = (label: string) => ({ type: "link", href: url, content: [{ type: "text", text: label, styles: {} }] });
    const block = { ...para("lk", ""), content: [{ type: "text", text: "出典は ", styles: {} }, link("こちら"), link(url)] };
    await setupExcluded({ url, body: "## 定義\n培養", page: [para("p", "培養の話"), block] });
    await expectAbsent(/SECRET/);
  });

  // 種を固定した擬似乱数で、記法の文字を混ぜた題を作る
  let seed = 20261223;
  const random = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const JOINERS = ["*", "`", "[", "]", "(", ")", "$", "|", " "];
  const generated = Array.from({ length: 63 }, () => {
    let title = "SECRETa";
    for (let i = 0, n = 1 + random(3); i < n; i++) title += JOINERS[random(JOINERS.length)] + "SECRET" + "bcd"[i];
    return title;
  });
  const PLACES = [
    (m: string) => `参考 ${m} を見た。`,
    (m: string) => `*参考 ${m} を見た*。`,
    (m: string) => `\n\n| a | ${m} |\n|---|---|\n| b | c |\n`,
  ];

  it.each(generated.map((title, i) => [i, title] as const))("生成した題 %i: %s", async (i, title) => {
    await setupExcluded({ title, body: previousWith(title) });
    await submitRevision(keptWith(PLACES[i % PLACES.length]("@{withheld-1}")));
    await expectAbsent(/SECRET[a-d]/, title);
  });

  // <title> を折り返したページの題は、本文の組み立てで複数のブロックに割れる
  it.each([
    ["改行", "SECRET_HEAD\nSECRET_TAIL | site", ["[[SECRET_HEAD", "SECRET_TAIL | site]]"]],
    ["CRLF と字下げ", "SECRET_HEAD\r\n  SECRET_TAIL", ["[[SECRET_HEAD\r", "  SECRET_TAIL]]"]],
    ["行の頭の見出しの印", "SECRET_HEAD\n## SECRET_TAIL", ["[[SECRET_HEAD", "SECRET_TAIL⟦P:0⟧]]"]],
    ["@ の言及", "SECRET_HEAD\nSECRET_TAIL", ["@SECRET_HEAD", "SECRET_TAIL を見た"]],
  ])("題に改行がある: %s", async (_label, title, [first, second]) => {
    const page = [para("p1", `暗所では育たない。${first}`), para("p2", second)];
    await setupExcluded({ title, body: "## 定義\n培養", page });
    await expectAbsent(/SECRET/);
    expect(await call("get_note", { noteId: "live-topic" })).toContain("暗所では育たない。");
  });

  it("ただの文字として残った URL のブックマークの ID も出ない", async () => {
    const id = "url_1766500000000_secret";
    await setupExcluded({ url, body: "## 定義\n培養", page: [para("p", `培養の話。id ${id} ${id.toUpperCase()} の件`)] });
    const material = { fileId: id, name: "x", type: "url", url, mimeType: "text/html", uploadedAt: NOW, usedIn: [] };
    writeFileSync(join(root, "appdata/media-index.json"), JSON.stringify({ version: 1, updatedAt: NOW, media: [material] }));
    writeFileSync(join(root, "appdata/ai-trust.json"), JSON.stringify({ version: 1, folders: {}, notes: {}, media: { [id]: "excluded" } }));
    await expectAbsent(/1766500000000/);
  });

  it("点検の本文の抜粋にも出ない", async () => {
    await setupExcluded({ title: "SECRET_EXCL_TITLE", body: "## 定義\n培養", page: [para("p", "[[SECRET_EXCL_TITLE]] と培養")] });
    const snapshot = buildSnapshot("live-topic", saved("live-topic"), NOW, root)!;
    expect(snapshot.bodyPreview).toContain("培養");
    expect(snapshot.bodyPreview).not.toMatch(/SECRET/);
    expect(await call("check_knowledge", {})).not.toMatch(/SECRET/);
  });

  const reviseBody = (context: string) => bodyWith(context, "");

  it.each([
    ["SECRET_HEAD", "SECRET_HEAD *SECRET_TAIL*"],
    ["SECRETJ甲", "SECRETJ甲*SECRETJ乙*SECRETJ丙"],
    ["SECRET_X1", "SECRET_X1 `SECRET_Y`"],
    ["SECRET_L", "SECRET_L [SECRET_T](SECRET_U)"],
    ["SECRET_M", "SECRET_M $SECRET_MATH$"],
  ])("頭が同じ 2 つの題: %s と %s", async (short, long) => {
    await setupExcluded({ title: long, body: bodyWith(`参考 @${long} を見た。`) });
    addExcludedNote("zzhid-short", short);
    await submitRevision(reviseBody(`参考 ${M} を見た。`));
    await expectAbsent(/SECRET/, long);
  });

  it.each([
    `参考 ${M}*x* を見た。`,
    `参考 ${M}**1** を見た。`,
    `参考 ${M}[a](https://ok.example/a) を見た。`,
    `参考 ${M}<sup>2</sup> を見た。`,
    `参考 ${M}$x$ を見た。`,
    `参考 ${M}\`c\` を見た。`,
    `参考 ${M}[[source:live-1]] を見た。`,
    `参考 *x*${M} を見た。`,
    `本文。\n\n| ${M} | x1 |\n|---|---|\n| b | c |\n`,
  ])("控えの隣が別の節: %s", async (held) => {
    const title = "SECRET_A*SECRET_B*SECRET_C";
    await setupExcluded({ title, body: bodyWith(`参考 @${title} を見た。`) });
    await submitRevision(reviseBody(held));
    await expectAbsent(/SECRET/, held);
  });

  it.each([
    `[${C}]`,
    `[${C}`,
    `${C}]`,
    `[[a ${C}`,
    `${C} b]]`,
    `[[a]]${C}`,
    `${C}[[a]]`,
    `${C}${C}`,
    `\\${C}`,
    `!${C}`,
    `[x](https://ok.example/${C})`,
    `\`${C}\``,
    `\n\n\`\`\`\n${C}\n\`\`\`\n`,
    `<b>${C}</b>`,
    `[[${C}]]`,
    `${C}|y]]`,
    "[[source:withheld-2|]]",
    "[[ source:withheld-2 ]]",
    "[[SOURCE:withheld-2]]",
    "[[claim:withheld-2]]",
    `${C}(https://ok.example/a)`,
    `[${C}](https://ok.example/a)`,
    `*${C}*x`,
  ])("引用の控えの前後: %s", async (cite) => {
    await setupExcluded({
      title: "SECRET_EXCL_TITLE",
      body: bodyWith("参考 @SECRET_EXCL_TITLE を見た。", "\n暗所では育たない。[[source:zzhid-excl|SECRET passage [12] one]]"),
    });
    const before = JSON.stringify(saved("live-topic"));
    const body = bodyWith("", `\n暗所。${cite}`);
    const taskId = /taskId: ([0-9a-f-]{36})/.exec(await call("start_topic_task", { sourceId: "live-1" }))![1];
    await call("submit_topic_routes", { taskId, output: JSON.stringify({ update: ["live-topic"], create: [] }) });
    await call("get_topic_write_task", { taskId, ref: "w1" });
    const submit = () => call("submit_topic_page", { taskId, ref: "w1", output: JSON.stringify({ body }) });
    let reply = await submit();
    // 引用が消えた扱いの書き直しの頼みは 1 回だけ。次の提出は保存まで進む
    if (reply.startsWith("NEEDS_REVISION:")) reply = await submit();
    if (cite === `[${C}` || cite === `[[a ${C}`) {
      expect(reply).toMatch(/^INVALID_OUTPUT:/);
      expect(JSON.stringify(saved("live-topic"))).toBe(before);
    }
    await expectAbsent(/SECRET/, cite);
  });
});

