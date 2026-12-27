// 共有フォルダに置いてよい範囲だけを残す決まり。共有の口を通した試験は share-orphan-annotations.test.ts・share-note.test.ts
import { describe, expect, it } from "vitest";

import type { GraphiumDocument } from "../../lib/document-types";
import { stringifyPythonOutput } from "../python-block/python";
import { buildSourceBackedWikiDocument } from "../wiki/wiki-service";
import { sharedScopeOf, stripLocalRecords, stripPrivateHistory, type SharedScope } from "./shared-scope";

const text = (t: string) => ({ type: "text", text: t, styles: {} });
const at = (label: string) => ({ type: "text", text: `@${label}`, styles: { textColor: "blue" } });
const p = (id: string, ...content: unknown[]) => ({ id, type: "paragraph", props: {}, content, children: [] });
const image = (id: string, url: string) => ({ id, type: "image", props: { url }, children: [] });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  props: {},
  content: {
    type: "tableContent",
    rows: rows.map((cells) => ({ cells: cells.map((t) => ({ type: "tableCell", props: {}, content: [text(t)] })) })),
  },
  children: [],
});
/** name という表を読んだ Python のブロック */
const python = (name: string) => {
  const inputs = { sha256: "1".repeat(64), tables: [name], skip: [[name, "名前"]] as [string, string][] };
  const result = { v: 1, ranAt: "2026-01-01T00:00:00Z", codeSha256: "0".repeat(64), runtime: "pyodide 1", packages: [], stdout: "", stderr: "", repr: "1", error: "", images: [], inputs } as const;
  return { id: "py", type: "python", props: { code: "1", output: stringifyPythonOutput(result as any) }, children: [] };
};
const link = (sourceBlockId: string, targetNoteId: string) => ({
  id: `${sourceBlockId}>${targetNoteId}`,
  sourceBlockId,
  targetBlockId: "",
  targetNoteId,
  type: "reference",
  layer: "knowledge",
  createdBy: "human",
});

/** 渡したものが書き換えられたら投げるように、中まで凍らせる */
function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

function docWith(blocks: unknown[], page: object = {}, more: object = {}): GraphiumDocument {
  return frozen({
    version: 6,
    title: "ノート",
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
    pages: [{ id: "p1", title: "ノート", blocks, labels: {}, provLinks: [], knowledgeLinks: [], ...page }],
    ...more,
  }) as unknown as GraphiumDocument;
}

const keep: SharedScope = { hideSourceIds: "keep" };
const pageOf = (doc: GraphiumDocument, scope: SharedScope = keep) => sharedScopeOf(doc, scope).pages[0];

describe("sharedScopeOf", () => {
  it("落とすものが無ければ、同じ参照を返す", () => {
    const doc = docWith([p("b1", text("本文")), table("t", [["名前"], ["行1"]]), python("表")], {
      tableMeta: { t: { caption: "表", columns: { 名前: ["note-link"] }, noteLinks: { 行1: "note-a" } } },
    });
    expect(sharedScopeOf(doc, keep)).toBe(doc);
  });

  it("画面に出ないものを、どの欄からもまとめて落とす", () => {
    const secret = "SECRET";
    const targets = JSON.stringify({ old: { tableBlockId: "gone", column: secret } });
    const config = JSON.stringify({ series: [], yRightAxisName: secret, panelAxes: [{ xAxisName: secret }] });
    const doc = docWith(
      [
        p("b1", text("残す本文")),
        { id: "c", type: "calc", props: { source: "d = 1", targets }, children: [] },
        { id: "g", type: "chart", props: { config }, children: [] },
        python(secret),
      ],
      {
        title: secret,
        labels: { gone: secret },
        mediaOcr: { gone: { text: secret, extractedAt: "2026-01-01T00:00:00Z" } },
        knowledgeLinks: [{ ...link("gone", secret), targetQuote: secret }],
      },
      {
        noteLinks: [{ targetNoteId: secret, sourceBlockId: "gone", type: "derived_from" }],
        citedAssetFileIds: [secret],
        chats: [{ id: secret }],
        documentProvenance: { revisions: [], activities: [], agents: [{ id: secret }] },
        generatedBy: { agent: "a", sessionId: "s", skills: [secret] },
        importSource: { path: secret, contentHash: "sha256:0", importedAt: "2026-01-01T00:00:00Z" },
        sourceTitle: secret,
        futureField: secret,
      },
    );
    const known = { noteId: "me", noteIndex: { version: 99, notes: [{ noteId: secret, title: "消した相手" }] } as any, mediaIndex: [] };
    const shared = sharedScopeOf(doc, { ...keep, known });
    expect(JSON.stringify(shared)).not.toContain(secret);
    expect(JSON.stringify(shared)).toContain("残す本文");
  });

  it("AI チャットと編集来歴は、選んだときだけ載せる（手元だけで使う控えは、載せるときも落とす）", () => {
    const doc = docWith([p("b1", text("本文"))], {}, { chats: [{ id: "c" }], generatedBy: { agent: "a", sessionId: "s", skills: ["研究室の書き方"] } });
    expect("chats" in sharedScopeOf(doc, keep)).toBe(false);
    const withHistory = sharedScopeOf(doc, { ...keep, includePrivateHistory: true });
    expect(withHistory.chats).toBe(doc.chats);
    expect(withHistory.generatedBy).toEqual({ agent: "a", sessionId: "s" });
  });

  it("「外して共有」を選んだ資料と、本文から消した相手の両方を落とす。残っている相手は残す", () => {
    const links = [link("b1", "hidden"), link("b2", "note-a"), link("b3", "gone")];
    const doc = docWith([p("b1", at("外す資料")), p("b2", at("ノートA")), p("b3", text("消した"))], { knowledgeLinks: links });
    const notes = [["hidden", "外す資料"], ["note-a", "ノートA"], ["gone", "消した相手"]].map(([noteId, title]) => ({ noteId, title }));
    const scope = { hideSourceIds: new Set(["hidden"]), known: { noteId: "me", noteIndex: { version: 99, notes } as any, mediaIndex: [] } };
    const page = pageOf(doc, scope);
    expect(page.knowledgeLinks).toEqual([links[1]]);
    expect(JSON.stringify(page.blocks)).not.toContain("外す資料");
    expect(JSON.stringify(page.blocks)).toContain("@ノートA");
  });

  it("消した相手は、資料を外す前の本文で見つける（外したあとの `@…` は、だれを指すか分からない）", () => {
    const links = [link("b1", "hidden"), link("b1", "gone")];
    const doc = docWith([p("b1", at("外す資料"))], { knowledgeLinks: links });
    const notes = [{ noteId: "hidden", title: "外す資料" }, { noteId: "gone", title: "消した相手" }];
    const known = { noteId: "me", noteIndex: { version: 99, notes } as any, mediaIndex: [] };
    expect(pageOf(doc, { hideSourceIds: new Set(["hidden"]), known }).knowledgeLinks).toEqual([]);
  });

  it("名前の変わった相手への線も、元のブロックが無ければ落とす。残っていれば、いまの題で渡す", () => {
    const uses = (sourceBlockId: string) => ({ ...link(sourceBlockId, "note-a"), type: "informed_by", targetNoteTitle: "前の題" });
    const doc = docWith([p("b1", text("使う"))], { provLinks: [uses("b1"), uses("gone")] });
    const known = { noteId: "me", noteIndex: { version: 99, notes: [{ noteId: "note-a", title: "いまの題" }] } as any, mediaIndex: [] };
    expect(pageOf(doc, { ...keep, known }).provLinks).toEqual([{ ...uses("b1"), targetNoteTitle: "いまの題" }]);
  });
});

describe("ナレッジの正本（AI が次に書き直すときの前の本文）", () => {
  const markdown = [
    "- 低温で長く発酵させる[[source:memo:m1|冷蔵庫で一晩（下書き）]]。",
    "- 粉は**強力粉**[[source:pub|強力粉を使った]]。",
    "- 配合は未公開[[source:priv|比率は 7 対 3]]。",
    "- あとで消す文[[source:pub|消した一節]]。",
  ];
  const sources = [
    { id: "memo:m1", title: "冷蔵庫で一晩寝かせる" },
    { id: "pub", title: "公開した記録" },
    { id: "priv", title: "未公開の仮説" },
  ];
  const hide: SharedScope = { hideSourceIds: new Set(["priv"]) };
  const page = buildSourceBackedWikiDocument("topic", "パン", markdown.join("\n"), sources, "m", [], "ja");
  /** 人が画面で消したページ（正本は変わらない） */
  const without = (...words: string[]) => {
    const doc = structuredClone(page);
    doc.pages[0].blocks = doc.pages[0].blocks.filter((block) => !words.some((word) => JSON.stringify(block.content).includes(word)));
    return frozen(doc);
  };
  const linesOf = (doc: GraphiumDocument, scope: SharedScope) => sharedScopeOf(doc, scope).wikiMeta!.topicMarkdown!.split("\n");

  it("手を入れていないページでは、メモと外した資料の引用だけを外す", () => {
    expect(linesOf(frozen(page), hide)).toEqual([
      "- 低温で長く発酵させる。",
      "- 粉は**強力粉**[[source:pub|強力粉を使った]]。",
      "- 配合は未公開。",
      "- あとで消す文[[source:pub|消した一節]]。",
    ]);
  });

  it.each([false, true])("手で消した文と、その引用の一節を残さない（履歴を含める: %s）", (includePrivateHistory) => {
    const shared = sharedScopeOf(without("あとで消す文"), { ...hide, includePrivateHistory });
    expect(shared.wikiMeta!.topicMarkdown!.split("\n")).toEqual([
      "- 低温で長く発酵させる。",
      "- 粉は**強力粉**[[source:pub|強力粉を使った]]。",
      "- 配合は未公開。",
    ]);
    expect(JSON.stringify(shared)).not.toContain("消した一節");
  });

  it("文を残して引用だけを消したときも、その引用の一節を残さない", () => {
    const doc = structuredClone(page) as any;
    doc.pages[0].blocks[3].content = doc.pages[0].blocks[3].content.filter((c: any) => !c.text.startsWith("@"));
    const shared = sharedScopeOf(frozen(doc), hide);
    expect(shared.wikiMeta!.topicMarkdown!.split("\n")[3]).toBe("- あとで消す文。");
    expect(JSON.stringify(shared)).not.toContain("消した一節");
  });

  it("参考文献も消したページで、外した相手の題を正本に残さない（直した行でも）", () => {
    const blocks = page.pages[0].blocks.slice(0, 3);
    const doc = frozen({ ...page, pages: [{ ...page.pages[0], blocks }] });
    expect(linesOf(doc, hide)).toEqual(["- 低温で長く発酵させる。", "- 粉は**強力粉**[[source:pub|強力粉を使った]]。", "- 配合は未公開。"]);

    const fixed = structuredClone(doc) as any;
    for (const block of fixed.pages[0].blocks) block.content.push({ type: "text", text: "（済）", styles: {} });
    const { wikiMeta } = sharedScopeOf(frozen(fixed), hide);
    expect(wikiMeta!.topicMarkdown).toContain("粉は強力粉");
    expect(wikiMeta!.topicMarkdown).not.toMatch(/冷蔵庫で一晩|未公開の仮説|7 対 3/);
  });

  it("横のパネルで題だけを直したページでも、手を入れていない行はそのまま残す（書いたときの題で照らし合わせる）", () => {
    const summary = buildSourceBackedWikiDocument("topic", "公開した記録", markdown[1], sources, "m", [], "ja");
    const blocks = summary.pages[0].blocks.slice(0, 1);
    const shared = sharedScopeOf(frozen({ ...summary, title: "直した題", pages: [{ ...summary.pages[0], blocks }] }), keep);
    expect(shared.wikiMeta!.topicMarkdown).toBe(markdown[1]);
    expect(shared.pages[0].title).toBe("直した題");
  });
});

describe("古い形の表の記録（開かずに共有するノート）", () => {
  const rows = [["名前"], ["行1"]];

  it("いまの形に直し、消した表と消した行の分は落とす", () => {
    const page = pageOf(
      docWith([table("t", rows)], {
        indexTables: { t: { 行1: "note-a", 消した行: "GONE_row" }, gone: { 行1: "GONE_table" } },
        logTables: { t: { name: "温度の記録" }, gone: { name: "GONE_name" } },
      }),
    );
    expect("indexTables" in page || "logTables" in page).toBe(false);
    expect(page.tableMeta).toEqual({
      t: { caption: "温度の記録", columns: { 名前: ["datetime-auto", "note-link"] }, noteLinks: { 行1: "note-a" } },
    });
  });

  it("いまの形もあるノートでは、残っていた古い欄だけを無くす（混ぜない）", () => {
    const tableMeta = { t: { columns: { 名前: ["note-link"] }, noteLinks: { 行1: "note-a" } } };
    const page = pageOf(docWith([table("t", rows)], { tableMeta, indexTables: { t: { 行1: "GONE_old" } } }));
    expect("indexTables" in page).toBe(false);
    expect(page.tableMeta).toEqual(tableMeta);
  });

  it("古い形の行の紐付けも「残っている相手」に数える", () => {
    const links = [link("t", "note-a"), link("t", "gone")];
    const page = pageOf(docWith([table("t", rows)], { indexTables: { t: { 行1: "note-a" } }, knowledgeLinks: links }));
    expect(page.knowledgeLinks).toEqual([links[0]]);
  });
});

describe("差し替える前の画像の文字", () => {
  const reading = (extractedAt: string) => ({ text: "読んだ文字", confidence: 90, lang: "jpn", extractedAt });
  const known = {
    mediaIndex: [
      { fileId: "old", type: "image", name: "a.png", url: "media-server://old", uploadedAt: "2026-01-01T00:00:00Z" },
      { fileId: "new", type: "image", name: "b.png", url: "media-server://new", uploadedAt: "2026-03-01T00:00:00Z" },
    ] as any,
  };
  const mediaOcr = { kept: reading("2026-01-01T00:00:05Z"), replaced: reading("2026-01-01T00:00:05Z") };
  const blocks = [image("kept", "media-server://old"), image("replaced", "media-server://new")];

  it("いまの画像が入るより前に読んだ分だけを落とす", () => {
    expect(pageOf(docWith(blocks, { mediaOcr }), { ...keep, known }).mediaOcr).toEqual({ kept: mediaOcr.kept });
    const doc = docWith([blocks[0]], { mediaOcr: { kept: mediaOcr.kept } });
    expect(sharedScopeOf(doc, { ...keep, known })).toBe(doc);
  });

  it("共有ノートを写したノートでは落とさない（画像は写したときに素材へ入るので、読んだほうが古い）", () => {
    const doc = docWith(blocks, { mediaOcr }, { forkedFrom: { sharedId: "s" } });
    expect(pageOf(doc, { ...keep, known }).mediaOcr).toBe(doc.pages[0].mediaOcr);
  });

  it("外部の画像に付いた文字は、写したノート・複製したノートでも落とす", () => {
    const remote = [blocks[0], image("replaced", "https://example.com/b.png")];
    for (const more of [{}, { forkedFrom: { sharedId: "s" } }, { derivedFromNoteId: "source", createdAt: "2026-04-01T00:00:00Z" }]) {
      expect(pageOf(docWith(remote, { mediaOcr }, more), { ...keep, known }).mediaOcr).toEqual({ kept: mediaOcr.kept });
    }
  });

  it("複製したノートでは、複製したあとに入った画像だけを見る（写しの複製の画像も、読んだほうが古い）", () => {
    const copied = (createdAt: string) => docWith(blocks, { mediaOcr }, { derivedFromNoteId: "source", createdAt });
    const after = copied("2026-04-01T00:00:00Z");
    expect(pageOf(after, { ...keep, known }).mediaOcr).toBe(after.pages[0].mediaOcr);
    expect(pageOf(copied("2026-02-01T00:00:00Z"), { ...keep, known }).mediaOcr).toEqual({ kept: mediaOcr.kept });
  });
});

describe("stripLocalRecords", () => {
  const strip = (more: object) => stripLocalRecords(docWith([], {}, more));

  it("使ったスキルの題（ノート・ナレッジ）だけを落とし、ほかの欄は残す", () => {
    const next = strip({
      generatedBy: { agent: "prov-ingester", sessionId: "url:x", model: "m", skills: ["研究室の書き方"] },
      wikiMeta: { kind: "topic", language: "ja", skillsUsed: ["研究室の書き方"] },
    });
    expect(next.generatedBy).toEqual({ agent: "prov-ingester", sessionId: "url:x", model: "m" });
    expect(next.wikiMeta).toEqual({ kind: "topic", language: "ja" });
  });

  it("引用した一節の、すぐ前と後ろの文を落とす", () => {
    const passageContexts = [{ sourceId: "n", passage: "引用した文", before: "引用していない文", after: "次の文" }];
    expect(strip({ wikiMeta: { kind: "topic", passageContexts } }).wikiMeta).toEqual({ kind: "topic" });
  });

  it("取り込み元のパスを空にする（同じファイルかを見分ける指紋は残す）", () => {
    const importSource = { path: "2026/共同研究/配合表.md", contentHash: "sha256:0", importedAt: "2026-01-01T00:00:00Z" };
    expect(strip({ importSource }).importSource).toEqual({ ...importSource, path: "" });
  });

  it("自分用のひな形の題を落とす（共有・公式のひな形は残す）", () => {
    const from = (more: object) => ({ templateFrom: { title: "ひな形", usedAt: "2026-01-01T00:00:00Z", ...more } });
    expect("templateFrom" in strip(from({ userTemplateId: "u" }))).toBe(false);
    expect("templateFrom" in strip(from({}))).toBe(false);
    for (const more of [{ sharedId: "s", hash: "h" }, { officialTemplateId: "plan" }]) {
      const doc = docWith([], {}, from(more));
      expect(stripLocalRecords(doc)).toBe(doc);
    }
  });

  it("落とすものが無ければ同じ参照を返す", () => {
    const doc = docWith([], {}, {
      generatedBy: { agent: "a", sessionId: "s" },
      wikiMeta: { kind: "topic" },
      importSource: { path: "", contentHash: "sha256:0", importedAt: "2026-01-01T00:00:00Z" },
    });
    expect(stripLocalRecords(doc)).toBe(doc);
  });
});

describe("stripPrivateHistory", () => {
  it("AI チャットと編集来歴だけを落とし、ほかは同じ参照で残す", () => {
    const doc = docWith([], {}, {
      chats: [],
      documentProvenance: { revisions: [], activities: [], agents: [] },
      noteContexts: ["卒論"],
      sharedRef: { id: "x", type: "note", sharedAt: "2026-05-04T00:00:00Z", hash: "sha256:0" },
    });
    const { chats: _chats, documentProvenance: _provenance, ...rest } = doc;
    const stripped = stripPrivateHistory(doc);
    expect(stripped).toEqual(rest);
    expect("chats" in stripped || "documentProvenance" in stripped).toBe(false);
    expect(stripped.pages).toBe(doc.pages);
    expect(stripped.noteContexts).toBe(doc.noteContexts);
    expect(stripped.sharedRef).toBe(doc.sharedRef);
  });

  it("どちらも持たないノートは、そのまま返す", () => {
    const doc = docWith([]);
    expect(stripPrivateHistory(doc)).toBe(doc);
  });
});
