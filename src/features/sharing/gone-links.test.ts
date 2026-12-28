// 本文から `@…` を消した相手の記録を見つけて落とす決まり。共有の口を通した試験は shared-scope.test.ts
import { describe, expect, it } from "vitest";

import type { GraphiumDocument } from "../../lib/document-types";
import { findGoneLinks, withoutGoneLinks, type KnownTargets } from "./gone-links";

const text = (t: string) => ({ type: "text", text: t, styles: {} });
const at = (label: string) => ({ type: "text", text: `@${label}`, styles: { textColor: "blue" } });
const p = (id: string, ...content: unknown[]) => ({ id, type: "paragraph", props: {}, content, children: [] });
const link = (sourceBlockId: string, targetNoteId: string, more: object = {}) => ({
  id: `${sourceBlockId}>${targetNoteId}`,
  sourceBlockId,
  targetBlockId: "",
  targetNoteId,
  type: "reference",
  layer: "knowledge",
  createdBy: "human",
  ...more,
});
const line = (targetNoteId: string) => ({ targetNoteId, sourceBlockId: "b1", type: "derived_from" });

const known: KnownTargets = {
  noteId: "me",
  noteIndex: {
    version: 99,
    notes: [
      { noteId: "note-a", title: "ノートA" },
      { noteId: "note-b", title: "ノートB" },
      { noteId: "wiki", title: "発酵", source: "ai", wikiKind: "topic" },
      { noteId: "child", title: "派生したノート", derivedFromNoteId: "me" },
    ],
  } as any,
  mediaIndex: [
    { fileId: "file-1", type: "pdf", name: "手順書.pdf", url: "media-server://file-1" },
    { fileId: "file-2", type: "url", name: "家庭で焼くパン", url: "https://example.com/a" },
  ] as any,
};

function noteOf(blocks: unknown[], knowledgeLinks: unknown[], more: object = {}, page: object = {}): GraphiumDocument {
  return {
    version: 6,
    title: "ノート",
    pages: [{ id: "p1", title: "ノート", blocks, labels: {}, provLinks: [], knowledgeLinks, ...page }],
    ...more,
  } as unknown as GraphiumDocument;
}
const without = (doc: GraphiumDocument, targets: KnownTargets | undefined = known) =>
  withoutGoneLinks(doc, findGoneLinks(doc, targets));
/** 残った記録の相手 */
const left = (doc: GraphiumDocument, targets?: KnownTargets) =>
  (without(doc, targets).pages[0].knowledgeLinks ?? []).map((l) => l.targetNoteId);

describe("消した @ の記録", () => {
  it("リンク・ノートどうしの線・引用素材のどれからも落とし、@ が残っている相手の分は残す", () => {
    const doc = noteOf(
      [p("b1", at("ノートA")), p("b2", text("ノートBの話だった")), p("b3", at("手順書.pdf")), p("b4", text("記事の話だった"))],
      [link("b1", "note-a"), link("b2", "note-b"), link("b3", "pdf:file-1"), link("b4", "url:https://example.com/a")],
      { noteLinks: [line("note-a"), line("note-b")], citedAssetFileIds: ["file-1", "url:https://example.com/a"] },
    );
    const before = structuredClone(doc);
    const next = without(doc);
    expect(next.pages[0].knowledgeLinks.map((l) => l.targetNoteId)).toEqual(["note-a", "pdf:file-1"]);
    expect(next.noteLinks).toEqual([line("note-a")]);
    expect(next.citedAssetFileIds).toEqual(["file-1"]);
    expect(doc).toEqual(before);
  });

  it.each(["🤖 Topic: 発酵", "🤖 発酵"])("Knowledge への @（%s）が残っていれば残し、消したほうだけ落とす", (label) => {
    expect(left(noteOf([p("b1", at(label))], [link("b1", "wiki"), link("b1", "note-a")]))).toEqual(["wiki"]);
  });

  it("空になったノートどうしの線と引用素材は、欄ごと無くす", () => {
    const next = without(noteOf([p("b1", text("消した"))], [], { noteLinks: [line("note-b")], citedAssetFileIds: ["file-1"] }));
    expect("noteLinks" in next || "citedAssetFileIds" in next).toBe(false);
  });

  it("落とすものが無ければ同じ参照を返す", () => {
    const doc = noteOf([p("b1", at("ノートA"))], [link("b1", "note-a")], { noteLinks: [line("note-a")] });
    expect(without(doc)).toBe(doc);
    const plain = noteOf([p("b1", text("本文"))], []);
    expect(without(plain)).toBe(plain);
  });

  it("ブロックごと消えた分も落とす（入れ子の中と表のセルは、残っているブロックに数える）", () => {
    const nested = { ...p("outer", text("外")), children: [p("inner", at("ノートA"))] };
    const table = {
      id: "t",
      type: "table",
      content: { type: "tableContent", rows: [{ cells: [{ type: "tableCell", content: [at("ノートB")] }] }] },
      children: [],
    };
    const doc = noteOf([nested, table], [link("inner", "note-a"), link("t", "note-b"), link("gone", "url:https://example.com/a")]);
    expect(left(doc)).toEqual(["note-a", "note-b"]);
  });

  it("バージョン 1 のリンクの欄も同じ決まりで見る", () => {
    const links = [link("b1", "note-a"), link("b2", "note-b"), { id: "own", sourceBlockId: "b1", targetBlockId: "b2" }];
    const next = without(noteOf([p("b1", at("ノートA")), p("b2", text("消した"))], [], {}, { links }));
    expect(next.pages[0].links).toEqual([links[0], links[2]]);
  });
});

describe("消えたと言い切れないものは残す", () => {
  it("同じブロックに、だれを指すか分からない @ がある（名前を変えた相手の、古い名前など）", () => {
    expect(left(noteOf([p("b1", at("前の名前"))], [link("b1", "note-a")]))).toEqual(["note-a"]);
    // 相手の名前を引く一覧が無い（1 つのブロックに 2 つ入れて、片方を消した）
    const two = noteOf([p("b1", at("ノートA"))], [link("b1", "note-a"), link("b1", "note-b")]);
    expect(left(two, {})).toEqual(["note-a", "note-b"]);
    // 一覧があれば、消した側だけを落とせる
    expect(left(two)).toEqual(["note-a"]);
  });

  it("@ が、記録と離れて別のブロックへ運ばれている", () => {
    expect(left(noteOf([p("b1", text("移した")), p("b2", at("ノートA"))], [link("b1", "note-a"), link("b1", "note-b")]))).toEqual(["note-a"]);
  });

  it("表の行に紐付いている（セルの文字を変えても、行から開ける）", () => {
    const tableMeta = { t: { columns: {}, noteLinks: { 行1: "note-a" } } };
    expect(left(noteOf([p("b1", text("消した"))], [link("b1", "note-a"), link("b1", "note-b")], {}, { tableMeta }))).toEqual(["note-a"]);
  });

  it("はじめから @ の無いもの: 題の一致で張ったリンク・会話や共有への記録・派生の線", () => {
    const links = [link("b1", "note-a", { via: "title-mention" }), link("b1", "chat:c1"), link("b1", "shared:s1"), link("b1", "memo:m1")];
    const doc = noteOf([p("b1", text("本文"))], links, { noteLinks: [line("child")] });
    expect(without(doc)).toBe(doc);
  });

  it("ノートどうしの線は、一覧で相手を確かめられるときだけ落とす", () => {
    const doc = noteOf([p("b1", text("消した"))], [], { noteLinks: [line("note-b"), line("unknown")] });
    expect(without(doc).noteLinks).toEqual([line("unknown")]);
    expect(without(doc, { ...known, noteId: undefined })).toBe(doc);
    expect(without(doc, { ...known, noteIndex: null })).toBe(doc);
  });
});

describe("表の行から作ったノート（1 列目が青い `@行名` で、リンクの記録は無い）", () => {
  const cell = (...content: unknown[]) => ({ type: "tableCell", content });
  const table = {
    id: "t",
    type: "table",
    content: { type: "tableContent", rows: [{ cells: [cell(text("名前")), cell(text("メモ"))] }, { cells: [cell(at("Mix")), cell(text("消した"))] }] },
    children: [],
  };
  const doc = (noteLinks: object, more: object = {}) =>
    noteOf([table], [link("t", "note-b"), link("t", "pdf:file-1")], { noteLinks: [line("note-b")], citedAssetFileIds: ["file-1"], ...more }, { tableMeta: { t: { noteLinks } } });

  it("同じ表から消した @ の記録を、行名のせいで残さない（ノートどうしの線と引用素材も）", () => {
    const next = without(doc({ Mix: "row", "@Mix": "row" }));
    expect(next.pages[0].knowledgeLinks).toEqual([]);
    expect("noteLinks" in next || "citedAssetFileIds" in next).toBe(false);
  });

  it("その表に紐付いていない名前の @ があれば、残す", () => {
    expect(left(doc({ 別の行: "row" }))).toEqual(["note-b", "pdf:file-1"]);
    expect(left(noteOf([table, p("b1")], [link("t", "note-b")], {}, { tableMeta: { b1: { noteLinks: { Mix: "row" } } } }))).toEqual(["note-b"]);
  });
});

describe("`#` で始まる名前", () => {
  const hash: KnownTargets = {
    ...known,
    noteIndex: { version: 99, notes: [{ noteId: "n1", title: "#1 試し焼き" }, { noteId: "n2", title: "# 覚え書き" }, { noteId: "note-b", title: "ノートB" }] } as any,
    mediaIndex: [{ fileId: "file-3", type: "pdf", name: "#3 手順.pdf", url: "media-server://file-3" }] as any,
  };

  it("題や名前が `#` で始まる相手も、@ が見えていれば残す", () => {
    const links = [link("b1", "n1"), link("b2", "n2"), link("b3", "pdf:file-3")];
    const doc = noteOf([p("b1", at("#1 試し焼き")), p("b2", at("# 覚え書き")), p("b3", at("#3 手順.pdf"))], links, {
      noteLinks: [line("n1"), line("n2")],
      citedAssetFileIds: ["file-3"],
    });
    expect(without(doc, hash)).toBe(doc);
    // 記録と離れて運ばれた @ と、名前を変えた相手の古い名前
    expect(left(noteOf([p("b1", text("移した")), p("b2", at("# 覚え書き"))], [link("b1", "n2")]), hash)).toEqual(["n2"]);
    expect(left(noteOf([p("b1", at("#0 前の題"))], [link("b1", "n1")]), hash)).toEqual(["n1"]);
  });

  it("このノートの見出しへの @ があっても、消した相手の分は落とす", () => {
    const doc = noteOf([p("b1", at("## 条件"))], [link("b1", "n1"), link("b1", "note-b")], { noteLinks: [line("note-b")], citedAssetFileIds: ["file-3"] });
    const next = without(doc, hash);
    expect(next.pages[0].knowledgeLinks).toEqual([]);
    expect("noteLinks" in next || "citedAssetFileIds" in next).toBe(false);
  });
});

describe("ほかのノートの出力を使う線", () => {
  it("元のブロックが本文に無いものだけを落とす", () => {
    const uses = (sourceBlockId: string) => link(sourceBlockId, "note-a", { type: "informed_by", layer: "prov", targetNoteTitle: "ノートA" });
    const inside = { id: "own", sourceBlockId: "gone", targetBlockId: "b1", type: "used" };
    const provLinks = [uses("b1"), uses("gone"), inside];
    const next = without(noteOf([p("b1", text("使う"))], [], {}, { provLinks }));
    expect(next.pages[0].provLinks).toEqual([provLinks[0], inside]);
  });
});

describe("引用素材（citedAssetFileIds）", () => {
  const cited = (blocks: unknown[], links: unknown[] = [], ids = ["file-1"]) =>
    without(noteOf(blocks, links, { citedAssetFileIds: ids })).citedAssetFileIds;

  it("リンクの記録が無くても、名前が見えていれば残す（記録を持たなかったころの @）", () => {
    expect(cited([p("b1", at("手順書.pdf"))])).toEqual(["file-1"]);
    expect(cited([p("b1", at("家庭で焼くパン"))], [], ["url:https://example.com/a", "file-1"])).toEqual(["url:https://example.com/a"]);
  });

  it("だれを指すか分からない @ が 1 つでも余っていれば、どれも落とさない", () => {
    expect(cited([p("b1", at("前の名前.pdf"))])).toEqual(["file-1"]);
    expect(cited([p("b1", at("前の名前.pdf")), p("b2", at("ノートA"))], [link("b2", "note-a")])).toEqual(["file-1"]);
  });

  it("残したリンクが同じ素材を指していれば残す（指し方の違いはそろえる）", () => {
    expect(cited([p("b1", at("前の名前.pdf"))], [link("b1", "pdf:file-1")])).toEqual(["file-1"]);
    const url = [link("b1", "url:https://example.com/a")];
    expect(cited([p("b1", at("前の題"))], url, ["file-2", "file-1"])).toEqual(["file-2"]);
  });

  it("名前を変えた相手やメモの @ は、余りに数えない（それがあっても、消した素材は落とす）", () => {
    expect(cited([p("b1", at("前の名前"))], [link("b1", "note-a")])).toBeUndefined();
    expect(cited([p("b1", at("メモの 1 行目"))], [link("b1", "memo:m1")])).toBeUndefined();
    expect(cited([p("b1", at("メモの 1 行目"), text(" "), at("前の名前.pdf"))], [link("b1", "memo:m1")])).toEqual(["file-1"]);
  });

  describe("同じ名前の素材が 2 つある", () => {
    const twins: KnownTargets = {
      ...known,
      mediaIndex: [
        { fileId: "old", type: "pdf", name: "data.csv", url: "media-server://old" },
        { fileId: "new", type: "pdf", name: "data.csv", url: "media-server://new" },
      ] as any,
    };
    const both = (blocks: unknown[], links: unknown[]) =>
      without(noteOf(blocks, links, { citedAssetFileIds: ["old", "new"] }), twins).citedAssetFileIds;

    it("片方の @ を消すと、消したほうだけを落とす", () => {
      expect(both([p("b1", text("消した")), p("b2", at("data.csv"))], [link("b1", "pdf:old"), link("b2", "pdf:new")])).toEqual(["new"]);
      expect(both([p("b1", at("data.csv")), p("b2", at("data.csv"))], [link("b1", "pdf:old"), link("b2", "pdf:new")])).toEqual(["old", "new"]);
    });

    it("どちらを指すか分からない @ が残っていれば、両方を残す", () => {
      // 記録の無い `@`
      expect(both([p("b1", at("data.csv"))], [])).toEqual(["old", "new"]);
      // 1 つのブロックに `@` が 2 つあり、記録は 1 つだけ
      expect(both([p("b1", at("data.csv"), text(" と "), at("data.csv"))], [link("b1", "pdf:new")])).toEqual(["old", "new"]);
    });
  });

  it("同じ URL を 2 度取り込んでいても、残したリンクの指す素材は落とさない", () => {
    const twice = ["first", "second"].map((fileId) => ({ fileId, type: "url", name: "家庭で焼くパン", url: "https://example.com/a" }));
    const targets = { ...known, mediaIndex: twice as any };
    for (const target of ["url:https://example.com/a", "url:first", "url:second"]) {
      const doc = noteOf([p("b1", at("家庭で焼くパン"))], [link("b1", target)], { citedAssetFileIds: ["first"] });
      expect(without(doc, targets).citedAssetFileIds).toEqual(["first"]);
    }
  });
});

it("形の崩れた文書でも投げない", () => {
  const broken = [
    {},
    { pages: null },
    { pages: [null, "x", {}] },
    { pages: [{ blocks: "x", knowledgeLinks: "x", provLinks: [null, {}, { targetNoteId: 1 }], tableMeta: { t: null } }] },
    { pages: [{ blocks: [null, { id: 1 }] }], noteLinks: [null, {}, line("note-b")], citedAssetFileIds: "x" },
    { pages: [{ blocks: [] }], noteLinks: "x", citedAssetFileIds: [null, 1, "file-1"] },
  ] as unknown as GraphiumDocument[];
  for (const doc of broken) expect(() => without(doc)).not.toThrow();
});
