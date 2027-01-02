// @vitest-environment jsdom
// 書き出したまとめを「手で直した」と見なすかの判定（実物の BlockNote エディタで確かめる）
import { describe, expect, it } from "vitest";
import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { inlineLabelStyleSpecs } from "../../features/inline-label/styles";
import type { SummaryDoc } from "../../features/meeting-recorder/artifacts";
import { writeOutSummary } from "./artifact-actions";
import { hashTexts, isSummaryEdited, parseIdList, type SummaryLabels } from "./summary";

const L: SummaryLabels = {
  summaryHeading: "まとめ",
  aiNote: "AI がまとめました",
  decisions: "決定事項",
  todos: "TODO",
  issues: "論点",
  overview: "概要",
  topics: "話したこと",
  transcriptHeading: "文字起こし",
  owner: "担当",
  due: "期限",
};

const DOC: SummaryDoc = {
  version: 1,
  createdAt: "2027-01-01T00:00:00.000Z",
  model: "m",
  basedOn: "transcript",
  overview: "全体の話。詳しくは https://example.com を見る",
  topics: [{ title: "話題 A", points: [{ text: "要点　全角", sources: [{ track: null, startMs: 1000 }] }] }],
  decisions: [{ text: "長い決定".repeat(200), sources: [] }],
  todos: [{ text: "資料を送る", owner: "担当者", sources: [] }],
  issues: [],
};

const schema = BlockNoteSchema.create({
  blockSpecs: defaultBlockSpecs,
  styleSpecs: { ...defaultStyleSpecs, ...inlineLabelStyleSpecs } as any,
});

function mount(initialContent: any[]) {
  const editor = BlockNoteEditor.create({ schema, initialContent }) as any;
  editor.mount(document.createElement("div"));
  return editor;
}

/** 書き出して、ブロックに残る props を返す。音声ノートのブロックは段落で代用する */
function written() {
  const editor = mount([{ id: "m", type: "paragraph" }]);
  let props: any = {};
  const proxy = {
    get document() { return editor.document; },
    getBlock: (id: any) => {
      const b = editor.getBlock(id);
      return b && b.id === "m" ? { ...b, props } : b;
    },
    getParentBlock: (id: any) => editor.getParentBlock(id),
    getNextBlock: (b: any) => editor.getNextBlock(b),
    insertBlocks: (...a: any[]) => editor.insertBlocks(...a),
    removeBlocks: (ids: any) => editor.removeBlocks(ids),
    updateBlock: (_b: any, u: any) => { props = { ...props, ...u.props }; },
  };
  writeOutSummary(proxy, null, { id: "m" }, DOC, L);
  const ids = parseIdList(props.summaryBlockIds);
  const find = (type: string, text: string) =>
    ids
      .map((id) => editor.getBlock(id))
      .find((b: any) => b.type === type && b.content.some((c: any) => c.text?.startsWith(text)))!;
  return { editor, props, ids, find };
}

/** 形を控えていない、前の版で書き出したノート */
const old = (props: any) => ({ summaryBlockIds: props.summaryBlockIds, summaryHash: props.summaryHash });

const runs = (b: any, styles: any) => b.content.map((c: any) => ({ ...c, styles }));

const EDITS: Array<[string, (w: ReturnType<typeof written>) => void]> = [
  ["項目の下に行を書き足す", ({ editor, find }) => {
    editor.updateBlock(find("bulletListItem", "資料"), { children: [{ type: "paragraph", content: "書き足し" }] });
  }],
  ["チェックの項目にして付ける", ({ editor, find }) => {
    editor.updateBlock(find("bulletListItem", "資料"), { type: "checkListItem", props: { checked: true } });
  }],
  ["番号の項目に変える", ({ editor, find }) => {
    editor.updateBlock(find("bulletListItem", "資料"), { type: "numberedListItem" });
  }],
  ["太字にする", ({ editor, find }) => {
    const b = find("bulletListItem", "資料");
    editor.updateBlock(b, { content: runs(b, { bold: true }) });
  }],
  ["材料の印を付ける", ({ editor, find }) => {
    const b = find("bulletListItem", "資料");
    editor.updateBlock(b, { content: runs(b, { inlineMaterial: "e1" }) });
  }],
  ["リンクにする", ({ editor, find }) => {
    const b = find("bulletListItem", "資料");
    editor.updateBlock(b, { content: [{ type: "link", href: "https://example.org", content: b.content }] });
  }],
  ["文字色を付ける", ({ editor, find }) => {
    editor.updateBlock(find("bulletListItem", "資料"), { props: { textColor: "red" } });
  }],
];

describe("isSummaryEdited", () => {
  it("書き出した直後と、保存して開き直したあとは、直していない", () => {
    const { editor, props } = written();
    expect(isSummaryEdited(editor, props)).toBe(false);
    expect(isSummaryEdited(editor, old(props))).toBe(false);
    const reopened = mount(JSON.parse(JSON.stringify(editor.document)));
    expect(isSummaryEdited(reopened, props)).toBe(false);
    expect(isSummaryEdited(reopened, old(props))).toBe(false);
  });

  it.each(EDITS)("%s と、直したと見なす", (_name, edit) => {
    const w = written();
    edit(w);
    expect(isSummaryEdited(w.editor, w.props)).toBe(true);
  });

  it.each(EDITS)("前の版で書き出したノートでも、%s と直したと見なす", (_name, edit) => {
    const w = written();
    edit(w);
    expect(isSummaryEdited(w.editor, old(w.props))).toBe(true);
  });

  it("チェックの項目に変えて付けていなくても、直したと見なす", () => {
    const w = written();
    w.editor.updateBlock(w.find("bulletListItem", "資料"), { type: "checkListItem" });
    expect(isSummaryEdited(w.editor, w.props)).toBe(true);
  });

  it("まとめの後ろ（同じ段）に書き足した行は、差し替えで消えないので数えない", () => {
    const w = written();
    w.editor.insertBlocks([{ type: "paragraph", content: "後ろの行" }], w.ids[w.ids.length - 1], "after");
    expect(isSummaryEdited(w.editor, w.props)).toBe(false);
    expect(isSummaryEdited(w.editor, old(w.props))).toBe(false);
  });

  it("控えが無ければ直していない。文字が違えば直している", () => {
    const { editor, props } = written();
    expect(isSummaryEdited(editor, { summaryBlockIds: props.summaryBlockIds, summaryHash: "" })).toBe(false);
    expect(isSummaryEdited(editor, { ...old(props), summaryHash: hashTexts(["別"]) })).toBe(true);
  });
});
