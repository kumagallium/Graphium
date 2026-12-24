import { describe, expect, it } from "vitest";
import {
  splitSourceMentions,
  linkifySourceMentions,
  buildSourceMentionTargets,
  pruneAnswerLinks,
  type SourceMentionTarget,
} from "./source-mentions";
import { uniqueTitleRefs } from "./citation-normalize";

const page = (targetId: string, label: string): SourceMentionTarget => ({ targetId, label, kind: "knowledge" });
const titleMap = new Map<string, SourceMentionTarget>([
  ["実験ノートA", page("wiki-a", "実験ノートA")],
  ["実験ノートB", page("wiki-b", "実験ノートB")],
]);
const refA = { targetId: "wiki-a", kind: "knowledge" };
const refB = { targetId: "wiki-b", kind: "knowledge" };

const tBlock = (text: string, type = "paragraph", extra: Record<string, unknown> = {}) => ({
  type,
  content: [{ type: "text", text, styles: {} }],
  children: [] as any[],
  ...extra,
});

describe("splitSourceMentions", () => {
  it("解決できる [Source] を青い @title mention に変換する", () => {
    const { nodes, targets } = splitSourceMentions(`[Source: "実験ノートA"]`, {}, titleMap);
    expect(nodes).toEqual([{ type: "text", text: "@実験ノートA", styles: { textColor: "blue" } }]);
    expect(targets).toEqual([refA]);
  });

  it("前後のテキストを保持しつつ複数の [Source] を変換する", () => {
    const { nodes, targets } = splitSourceMentions(
      `参考: [Source: "実験ノートA"] と [Source: "実験ノートB"] を参照`,
      {},
      titleMap,
    );
    expect(nodes).toEqual([
      { type: "text", text: "参考: ", styles: {} },
      { type: "text", text: "@実験ノートA", styles: { textColor: "blue" } },
      { type: "text", text: " と ", styles: {} },
      { type: "text", text: "@実験ノートB", styles: { textColor: "blue" } },
      { type: "text", text: " を参照", styles: {} },
    ]);
    expect(targets).toEqual([refA, refB]);
  });

  it("解決できない title はそのままテキストとして残す", () => {
    const { nodes, targets } = splitSourceMentions(`[Source: "存在しないノート"]`, {}, titleMap);
    expect(nodes).toEqual([{ type: "text", text: `[Source: "存在しないノート"]`, styles: {} }]);
    expect(targets).toEqual([]);
  });

  it("[Source] を含まないテキストは無変換で返す", () => {
    const styles = { bold: true };
    const { nodes, targets } = splitSourceMentions("ただのテキスト", styles, titleMap);
    expect(nodes).toEqual([{ type: "text", text: "ただのテキスト", styles }]);
    expect(targets).toEqual([]);
  });

  it("titleMap が空なら無変換", () => {
    const { nodes, targets } = splitSourceMentions(`[Source: "実験ノートA"]`, {}, new Map());
    expect(nodes).toEqual([{ type: "text", text: `[Source: "実験ノートA"]`, styles: {} }]);
    expect(targets).toEqual([]);
  });

  it("このノート自身への引用は @ にするがリンクは記録しない", () => {
    const self = new Map<string, SourceMentionTarget>([["自分", { targetId: null, label: "自分", kind: "record" }]]);
    const { nodes, targets } = splitSourceMentions(`[Source: "自分"]`, {}, self);
    expect(nodes).toEqual([{ type: "text", text: "@自分", styles: { textColor: "blue" } }]);
    expect(targets).toEqual([]);
  });
});

describe("buildSourceMentionTargets", () => {
  const notes = [
    { noteId: "n1", title: "焼成条件" },
    { noteId: "n2", title: "同じ題" },
    { noteId: "n3", title: "同じ題" },
    { noteId: "w1", title: "粒成長", wikiKind: "claim", source: "ai" },
    { noteId: "me", title: "このノート" },
  ];
  const media = [
    { fileId: "f1", name: "XRD.pdf", type: "pdf", url: "", thumbnailUrl: "", uploadedAt: "", mimeType: "application/pdf" },
  ] as any[];

  it("ノート・素材・ナレッジを @ の行き先にし、同じ題が複数あるものは入れない", () => {
    const session = new Map([["XRD.pdf", "asset:f1"]]);
    const targets = buildSourceMentionTargets(uniqueTitleRefs(session, notes, { media }), notes, media, "me");
    expect(targets.get("焼成条件")).toEqual({ targetId: "n1", label: "焼成条件", kind: "record" });
    expect(targets.get("粒成長")).toEqual({ targetId: "w1", label: "粒成長", kind: "knowledge" });
    expect(targets.get("XRD.pdf")).toEqual({ targetId: "pdf:f1", label: "XRD.pdf", kind: "record" });
    expect(targets.has("同じ題")).toBe(false);
    expect(targets.get("このノート")?.targetId).toBeNull();
  });
});

describe("linkifySourceMentions", () => {
  it("各ブロックの [Source] を変換し path 付きで refs を集める", () => {
    const blocks = [
      tBlock("本文です"),
      tBlock(`[Source: "実験ノートA"]`, "bulletListItem"),
    ];
    const { blocks: out, refs } = linkifySourceMentions(blocks, titleMap);
    // ブロック数は変わらない
    expect(out).toHaveLength(2);
    // 1 つ目はそのまま
    expect(out[0].content).toEqual([{ type: "text", text: "本文です", styles: {} }]);
    // 2 つ目は青 mention 化
    expect(out[1].content).toEqual([{ type: "text", text: "@実験ノートA", styles: { textColor: "blue" } }]);
    // refs は path [1] に wiki-a
    expect(refs).toEqual([{ path: [1], targets: [refA] }]);
  });

  it("children 内の [Source] も path をネストして拾う", () => {
    const blocks = [
      {
        ...tBlock("親"),
        children: [tBlock(`子 [Source: "実験ノートB"]`)],
      },
    ];
    const { blocks: out, refs } = linkifySourceMentions(blocks, titleMap);
    expect(out[0].children[0].content).toEqual([
      { type: "text", text: "子 ", styles: {} },
      { type: "text", text: "@実験ノートB", styles: { textColor: "blue" } },
    ]);
    expect(refs).toEqual([{ path: [0, 0], targets: [refB] }]);
  });

  it("表のセルの [Source] も変換し、コードブロックは触らない", () => {
    const table = {
      type: "table",
      content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: `[Source: "実験ノートA"]`, styles: {} }]] }] },
      children: [],
    };
    const code = tBlock(`[Source: "実験ノートB"]`, "codeBlock");
    const { blocks: out, refs } = linkifySourceMentions([table, code], titleMap);
    expect(out[0].content.rows[0].cells[0][0].text).toBe("@実験ノートA");
    expect(out[1].content[0].text).toBe(`[Source: "実験ノートB"]`);
    expect(refs).toEqual([{ path: [0], targets: [refA] }]);
  });

  it("解決できる Source が無ければ refs は空", () => {
    const blocks = [tBlock("ただの本文"), tBlock(`[Source: "未知"]`)];
    const { refs } = linkifySourceMentions(blocks, titleMap);
    expect(refs).toEqual([]);
  });
});

describe("pruneAnswerLinks", () => {
  const mention = {
    id: "b1",
    type: "paragraph",
    content: [{ type: "text", text: "@焼成条件", styles: { textColor: "blue" } }],
    children: [],
  };
  const plain = { id: "b2", type: "paragraph", content: [{ type: "text", text: "本文", styles: {} }], children: [] };

  it("この画面で反映したリンクは、@ が残っていなければ外す。印の無いリンク・前からのリンクは残す", () => {
    const links = [
      { sourceBlockId: "b1", fromAnswer: "record" },
      { sourceBlockId: "b2", fromAnswer: "record" },
      { sourceBlockId: "消えたブロック", fromAnswer: "knowledge" },
      { sourceBlockId: "消えたブロック" },
      { sourceBlockId: "前からのブロック", fromAnswer: "record" },
    ];
    const inserted = new Set(["b1", "b2", "消えたブロック"]);
    expect(pruneAnswerLinks(links, [mention, plain], inserted)).toEqual([links[0], links[3], links[4]]);
  });
});
