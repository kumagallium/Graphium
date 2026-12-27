import { describe, expect, it } from "vitest";
import {
  splitSourceMentions,
  linkifySourceMentions,
  buildSourceMentionTargets,
  pruneAnswerLinks,
  applyAnswerSession,
  citedNotesFromLinks,
  createAnswerSession,
  type SourceMentionTarget,
} from "./source-mentions";
import { uniqueTitleRefs } from "./citation-normalize";
import type { BlockLink } from "../../lib/block-link-types";

const page = (targetId: string, label: string): SourceMentionTarget => ({ targetId, label, kind: "knowledge" });
const titleMap = new Map<string, SourceMentionTarget>([
  ["実験ノートA", page("wiki-a", "実験ノートA")],
  ["実験ノートB", page("wiki-b", "実験ノートB")],
]);
const refA = { targetId: "wiki-a", label: "実験ノートA", kind: "knowledge" };
const refB = { targetId: "wiki-b", label: "実験ノートB", kind: "knowledge" };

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

const ref = (
  id: string,
  sourceBlockId: string,
  targetNoteId: string,
  fromAnswer?: "knowledge" | "record",
): BlockLink => ({
  id,
  sourceBlockId,
  targetBlockId: "",
  targetNoteId,
  type: "reference",
  layer: "knowledge",
  createdBy: "ai",
  ...(fromAnswer ? { fromAnswer } : {}),
});
const at = (id: string, ...labels: string[]) => ({
  id,
  type: "paragraph",
  content: labels.flatMap((label) => [
    { type: "text", text: `@${label}`, styles: { textColor: "blue" } },
    { type: "text", text: " と ", styles: {} },
  ]),
  children: [] as any[],
});

for (const [kind, target, label] of [
  ["record", "note-1", "焼成条件"],
  ["knowledge", "wiki-1", "粒成長"],
] as const) {
  describe(`pruneAnswerLinks（${kind}）`, () => {
    const link = ref("l1", "b1", target, kind);
    const session = () => {
      const s = createAnswerSession();
      s.added.push({ link, label });
      return s;
    };

    it("分割・結合・移動で元のブロックから離れても、@ が残っていれば付け直す", () => {
      // 分割: 元のブロックは残り、@ は新しいブロックへ
      expect(pruneAnswerLinks([link], [at("b1"), at("b2", label)], session())).toEqual([
        { ...link, sourceBlockId: "b2" },
      ]);
      // 結合: 元のブロックが消え、linkStore のリンクも外れた
      expect(pruneAnswerLinks([], [at("b0", label)], session())).toEqual([{ ...link, sourceBlockId: "b0" }]);
      // 子ブロックへの移動
      const parent = { ...at("p"), children: [at("c", label)] };
      expect(pruneAnswerLinks([link], [parent], session())).toEqual([{ ...link, sourceBlockId: "c" }]);
    });

    it("相手を指す @ が本文から消えたら、そのブロックに別の @ が残っていても外す", () => {
      const other = ref("l0", "b1", "note-other");
      const labelsOf = (id: string) => (id === "note-other" ? ["別のノート"] : []);
      expect(pruneAnswerLinks([other, link], [at("b1", "別のノート")], session(), labelsOf)).toEqual([other]);
    });

    it("続けて打った文字が青くなっても残し、長い別の名前は取り違えない", () => {
      expect(pruneAnswerLinks([link], [at("b1", `${label}の件`)], session())).toEqual([link]);
      const longer = ref("l0", "b1", "note-long");
      const labelsOf = (id: string) => (id === "note-long" ? [`${label}（改）`] : []);
      expect(pruneAnswerLinks([longer, link], [at("b1", `${label}（改）`)], session(), labelsOf)).toEqual([longer]);
    });

    it("改名した後の名前の @ でも残す", () => {
      expect(pruneAnswerLinks([link], [at("b1", "新しい名前")], session(), () => ["新しい名前"])).toEqual([link]);
    });
  });
}

describe("pruneAnswerLinks が触らないもの", () => {
  it("開いた時点で持っていたリンク・印の無いリンクは、@ が無くても残す", () => {
    const old = ref("old", "b9", "note-1", "record");
    const manual = ref("manual", "b9", "note-1");
    const added = ref("new", "b1", "note-1", "record");
    const session = createAnswerSession([old]);
    session.added.push({ link: added, label: "焼成条件" });
    expect(pruneAnswerLinks([old, manual, added], [at("b1")], session)).toEqual([old, manual]);
    // 同じブロックに前からのリンクがあれば、反映の分は重ねない
    expect(pruneAnswerLinks([old, added], [at("b9", "焼成条件")], session)).toEqual([old]);
  });

  it("反映していなければ受け取ったまま返す", () => {
    const links = [ref("l", "消えた", "note-1", "record")];
    expect(pruneAnswerLinks(links, [], createAnswerSession())).toBe(links);
  });
});

describe("applyAnswerSession", () => {
  const link = ref("l1", "b1", "pdf:f1", "record");
  const session = createAnswerSession();
  session.added.push({ link, label: "XRD.pdf" });
  session.assetIds.add("f1");

  it("@ がどこかに残っていれば引用素材を残し、元に戻したら外す（前からの素材は残す）", () => {
    expect(applyAnswerSession(session, [], [at("b2", "XRD.pdf")], ["old", "f1"])).toEqual({
      links: [{ ...link, sourceBlockId: "b2" }],
      citedAssetFileIds: ["old", "f1"],
    });
    expect(applyAnswerSession(session, [link], [at("b1")], ["old", "f1"])).toEqual({
      links: [],
      citedAssetFileIds: ["old"],
    });
  });
});

describe("citedNotesFromLinks", () => {
  it("回答の反映で入ったノート・素材への参照は数えない。ナレッジは 1 件にまとめて数える", () => {
    const links = [
      ref("1", "b1", "note-1", "record"),
      ref("2", "b1", "pdf:f1", "record"),
      ref("3", "b1", "wiki-1", "knowledge"),
      ref("4", "b2", "wiki-1"),
      ref("5", "b2", "note-2"),
    ];
    const notes = [{ noteId: "wiki-1", title: "粒成長", source: "ai" }];
    expect(citedNotesFromLinks(links, notes)).toEqual([
      { id: "wiki-1", title: "粒成長", isWiki: true },
      { id: "note-2", title: "note-2", isWiki: false },
    ]);
  });

  it("普通のノートでは、別のノートに @ でふれただけの参照は数えない。知見と AI が張った参照は数える", () => {
    const human = (l: BlockLink): BlockLink => ({ ...l, createdBy: "human" });
    const links = [
      human(ref("1", "b1", "note-1")),
      { ...ref("2", "b1", "note-2"), createdBy: "system" as const },
      human(ref("3", "b2", "wiki-1")),
      // 人の @ と AI の参照が同じ相手を指すときは数える
      human(ref("4", "b2", "note-3")),
      ref("5", "b3", "note-3"),
    ];
    const notes = [{ noteId: "wiki-1", title: "粒成長", source: "ai" }];
    expect(citedNotesFromLinks(links, notes, { knowledgeOnlyMentions: true }).map((n) => n.id)).toEqual([
      "wiki-1",
      "note-3",
    ]);
    // ナレッジのページ（指定なし）は今までどおりすべて数える
    expect(citedNotesFromLinks(links, notes).map((n) => n.id)).toEqual(["note-1", "note-2", "wiki-1", "note-3"]);
  });
});
