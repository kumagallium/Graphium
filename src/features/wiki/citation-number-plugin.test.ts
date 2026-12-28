// @vitest-environment jsdom
//
// ナレッジページの引用を番号で見せる decoration。番号は References の並び順で決まり、
// 本文の「@題」には番号の印、References の各行には頭の番号が付く。

import { describe, it, expect } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { buildCitationNumberDecorations } from "./citation-number-plugin";

const blue = (text: string) => ({ type: "text", text, styles: { textColor: "blue" } });
const plain = (text: string) => ({ type: "text", text, styles: {} });

function docOf(blocks: any[]) {
  const editor = BlockNoteEditor.create({ initialContent: blocks });
  return editor.prosemirrorState.doc;
}

/** 本文の印（inline）と References の頭の番号（widget）を読み出す */
function readDecorations(blocks: any[]) {
  const doc = docOf(blocks);
  const set = buildCitationNumberDecorations(doc);
  const found = set.find();
  const inline = found
    .filter((d: any) => (d as any).type?.attrs?.class)
    .map((d: any) => ({
      text: doc.textBetween(d.from, d.to),
      num: d.type.attrs["data-cite-num"],
      title: d.type.attrs.title,
    }));
  const widgets = found.filter((d: any) => d.from === d.to).length;
  return { inline, widgets };
}

const references = (titles: string[]) => [
  { type: "heading", props: { level: 2 }, content: "References" },
  ...titles.map((t) => ({ type: "bulletListItem", content: [blue(`@${t}`)] })),
];

describe("buildCitationNumberDecorations", () => {
  it("本文の @題 に References の順の番号を付ける", () => {
    const { inline, widgets } = readDecorations([
      { type: "paragraph", content: [plain("一つ目"), blue("@資料B"), plain("。二つ目"), blue("@資料A"), plain("。")] },
      ...references(["資料A", "資料B"]),
    ]);
    expect(inline).toEqual([
      { text: "@資料B", num: "2", title: "資料B" },
      { text: "@資料A", num: "1", title: "資料A" },
    ]);
    expect(widgets).toBe(2);
  });

  it("同じ資料が段落に何度出ても同じ番号", () => {
    const { inline } = readDecorations([
      { type: "paragraph", content: [plain("a"), blue("@長い質問文の題"), plain("b"), blue("@長い質問文の題")] },
      ...references(["長い質問文の題"]),
    ]);
    expect(inline.map((d) => d.num)).toEqual(["1", "1"]);
  });

  it("References に無い資料と見出しへの参照（@#）は番号にしない", () => {
    const { inline } = readDecorations([
      { type: "paragraph", content: [blue("@載っていない資料"), plain(" "), blue("@#見出し"), plain(" "), blue("@資料A")] },
      ...references(["資料A"]),
    ]);
    expect(inline).toEqual([{ text: "@資料A", num: "1", title: "資料A" }]);
  });

  it("References が無いページでは何もしない", () => {
    const { inline, widgets } = readDecorations([
      { type: "paragraph", content: [blue("@資料A")] },
    ]);
    expect(inline).toEqual([]);
    expect(widgets).toBe(0);
  });

  it("References の後ろの別の見出しの節は本文として扱う", () => {
    const { inline } = readDecorations([
      ...references(["資料A"]),
      { type: "heading", props: { level: 2 }, content: "メモ" },
      { type: "paragraph", content: [blue("@資料A")] },
    ]);
    expect(inline).toEqual([{ text: "@資料A", num: "1", title: "資料A" }]);
  });

  it("以前の形（種類の英語つき）でも、番号は 1 つだけ出す", () => {
    const doc = docOf([{ type: "paragraph", content: [blue("@🤖 Topic: 発酵")] }, ...references(["🤖 Topic: 発酵"])]);
    const found = (buildCitationNumberDecorations(doc).find() as any[]).filter((d) => d.type?.attrs?.["data-cite-num"]);
    expect(found.map((d) => [doc.textBetween(d.from, d.to), d.type.attrs.class, d.type.attrs.title])).toEqual([
      ["@🤖 Topic: ", "gm-cite-num gm-cite-num-part", "🤖 発酵"],
      ["発酵", "gm-cite-num", "🤖 発酵"],
    ]);
  });

  it("本文と References で新旧の形が混ざっても番号を付ける", () => {
    const nums = (body: string, refs: string[]) =>
      new Set(readDecorations([{ type: "paragraph", content: [blue(body)] }, ...references(refs)]).inline.map((d) => d.num));
    expect(nums("@🤖 発酵", ["資料A", "🤖 Topic: 発酵"])).toEqual(new Set(["2"]));
    expect(nums("@🤖 Concept: 発酵", ["資料A", "🤖 発酵"])).toEqual(new Set(["2"]));
    // どちらの行か決められないときは番号にしない
    expect(nums("@🤖 発酵", ["🤖 Topic: 発酵", "🤖 Concept: 発酵"])).toEqual(new Set());
  });

  it("本文だけに 🤖 が付いた引用にも番号を付ける", () => {
    const { inline } = readDecorations([
      { type: "paragraph", content: [plain("本文"), blue("@🤖 知見A"), plain("。")] },
      ...references(["知見A"]),
    ]);
    expect(inline.map((d) => d.num)).toEqual(["1"]);
  });
});

describe("資料に見つからなかった一節の注記", () => {
  const gray = (text: string) => ({ type: "text", text, styles: { textColor: "gray" } });
  const NOTE = "（AI が写した一節が資料に見つからない）";

  function read(blocks: any[]) {
    const doc = docOf(blocks);
    const found = buildCitationNumberDecorations(doc).find() as any[];
    return {
      nums: found.filter((d) => d.type?.attrs?.["data-cite-num"]).map((d) => d.type.attrs["data-cite-num"]),
      hidden: found.filter((d) => d.type?.attrs?.class === "gm-cite-note").map((d) => doc.textBetween(d.from, d.to)),
      footnotes: found.filter((d) => d.spec?.key?.startsWith("cite-footnote")).map((d) => d.spec.key),
    };
  }

  it("引用の直後の注記を隠し、番号に * を付け、References の下に注釈を 1 つ置く", () => {
    const r = read([
      { type: "paragraph", content: [plain("一つ目"), blue("@資料A"), gray(NOTE), plain("。二つ目"), blue("@資料A"), plain("。")] },
      { type: "paragraph", content: [plain("三つ目"), blue("@資料A"), gray(NOTE), blue("@資料A"), gray(NOTE), plain("。")] },
      ...references(["資料A"]),
    ]);
    expect(r.nums).toEqual(["1*", "1", "1*", "1*"]);
    expect(r.hidden).toEqual([NOTE, NOTE, NOTE]);
    expect(r.footnotes).toEqual(["cite-footnote-ja"]);
  });

  it("番号にしない引用（References に無い資料）の注記はそのまま見せる", () => {
    const r = read([
      { type: "paragraph", content: [blue("@載っていない資料"), gray(NOTE), plain(" "), blue("@資料A")] },
      ...references(["資料A"]),
    ]);
    expect(r.hidden).toEqual([]);
    expect(r.footnotes).toEqual([]);
    expect(r.nums).toEqual(["1"]);
  });

  it("引用から離れた灰色の文字は注記として扱わない", () => {
    const r = read([
      { type: "paragraph", content: [blue("@資料A"), plain("。別の文"), gray(NOTE)] },
      ...references(["資料A"]),
    ]);
    expect(r.hidden).toEqual([]);
    expect(r.nums).toEqual(["1"]);
  });
});

describe("大量の引用と注記", () => {
  const NOTE = "（AI が写した一節が資料に見つからない）";
  const gray = { type: "text", text: NOTE, styles: { textColor: "gray" } };

  it("注記の付かない引用の後ろに注記が並んでもすぐ組み立てる", () => {
    const n = 800;
    const content = [
      ...Array.from({ length: n }, () => [blue("@資料A"), plain("。")]).flat(),
      // 末尾の引用だけが注記を持つ
      blue("@資料A"),
      ...Array.from({ length: n }, () => [gray, plain("。")]).flat(),
    ];
    const doc = docOf([{ type: "paragraph", content }, ...references(["資料A"])]);
    const t = performance.now();
    const found = buildCitationNumberDecorations(doc).find() as any[];
    expect(performance.now() - t).toBeLessThan(3_000);
    const nums = found.map((d) => d.type?.attrs?.["data-cite-num"]).filter(Boolean);
    expect(nums).toHaveLength(n + 1);
    expect(nums.filter((x) => x === "1*")).toEqual(["1*"]);
    expect(found.filter((d) => d.type?.attrs?.class === "gm-cite-note")).toHaveLength(1);
  });
});
