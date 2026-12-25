// 取り込みの選択（proposal-selection）のテスト。
//
// ここで守りたいこと:
//   1. 既定で選ばれるのは「提案者だけが変えた」もの（both / unknown は人が判断する）
//   2. 表は既定でセル単位。丸ごと置き換えを既定にすると、元の作者が足した行まで消える
//   3. 親（丸ごと置き換え）と子（セル）は同時に選ばれない —— どちらのつもりだったのか
//      分からない状態を UI に作らない

import { computeProposalDiff } from "./proposal-diff";
import { describe, it, expect } from "vitest";
import {
  blockedProposalIds,
  cellIdsOf,
  countSelected,
  defaultProposalSelection,
  isChangeSelectable,
  toggleProposalSelection,
} from "./proposal-selection";
import type { BlockChange, ProposalDiff, TableCellChange } from "./proposal-diff";

function block(over: Partial<BlockChange> & { id: string }): BlockChange {
  return {
    kind: "modified",
    by: "theirs",
    blockId: over.id.replace(/^block:/, ""),
    blockType: "paragraph",
    before: "",
    after: "",
    ...over,
  };
}

function cell(id: string, by: TableCellChange["by"]): TableCellChange {
  return {
    kind: "cellModified",
    id,
    by,
    rowLabel: "行",
    rowIndex: 0,
    column: "列",
    columnIndex: 0,
    before: "1",
    after: "2",
  };
}

function diffOf(blocks: BlockChange[], title?: ProposalDiff["title"]): ProposalDiff {
  return { blocks, unsupported: [], ...(title ? { title } : {}) };
}

describe("isChangeSelectable", () => {
  it("元の作者だけが変えたものは選べない（取り込む相手がいない）", () => {
    expect(isChangeSelectable("theirs")).toBe(true);
    expect(isChangeSelectable("both")).toBe(true);
    expect(isChangeSelectable("unknown")).toBe(true);
    expect(isChangeSelectable("mine")).toBe(false);
  });
});

describe("defaultProposalSelection", () => {
  it("theirs だけを選ぶ", () => {
    const diff = diffOf([
      block({ id: "block:a", by: "theirs" }),
      block({ id: "block:b", by: "both" }),
      block({ id: "block:c", by: "mine" }),
      block({ id: "block:d", by: "unknown" }),
    ]);
    expect([...defaultProposalSelection(diff)]).toEqual(["block:a"]);
  });

  it("題名も theirs のときだけ選ぶ", () => {
    const selected = defaultProposalSelection(
      diffOf([], { id: "title", by: "theirs", before: "旧", after: "新" }),
    );
    expect(selected.has("title")).toBe(true);
    const notSelected = defaultProposalSelection(
      diffOf([], { id: "title", by: "both", before: "旧", after: "新" }),
    );
    expect(notSelected.has("title")).toBe(false);
  });

  it("表は丸ごとではなくセル単位を既定にする", () => {
    const diff = diffOf([
      block({
        id: "block:t",
        kind: "table",
        by: "theirs",
        cells: [cell("cell:t:r1:c1", "theirs"), cell("cell:t:r2:c1", "both")],
      }),
    ]);
    const selected = defaultProposalSelection(diff);
    expect(selected.has("block:t")).toBe(false);
    expect(selected.has("cell:t:r1:c1")).toBe(true);
    expect(selected.has("cell:t:r2:c1")).toBe(false);
  });

  it("セルの内訳が読めなかった表は丸ごとの項目で選ぶ", () => {
    const diff = diffOf([block({ id: "block:t", kind: "table", by: "theirs", cells: [] })]);
    expect(defaultProposalSelection(diff).has("block:t")).toBe(true);
  });

  it("差分が無ければ空", () => {
    expect(defaultProposalSelection(null).size).toBe(0);
  });
});

describe("toggleProposalSelection", () => {
  const diff = diffOf([
    block({
      id: "block:t",
      kind: "table",
      by: "theirs",
      cells: [cell("cell:t:r1:c1", "theirs"), cell("cell:t:r2:c1", "theirs")],
    }),
  ]);

  it("親を選ぶと子は全部外れる", () => {
    const start = defaultProposalSelection(diff);
    expect(start.size).toBe(2);
    const next = toggleProposalSelection(diff, start, "block:t");
    expect([...next]).toEqual(["block:t"]);
  });

  it("子を選ぶと親が外れる", () => {
    const withParent = new Set(["block:t"]);
    const next = toggleProposalSelection(diff, withParent, "cell:t:r1:c1");
    expect(next.has("block:t")).toBe(false);
    expect(next.has("cell:t:r1:c1")).toBe(true);
  });

  it("もう一度押すと外れるだけ（他は動かさない）", () => {
    const next = toggleProposalSelection(diff, new Set(["cell:t:r1:c1", "cell:t:r2:c1"]), "cell:t:r1:c1");
    expect([...next]).toEqual(["cell:t:r2:c1"]);
  });

  it("元の Set は書き換えない", () => {
    const start = new Set(["cell:t:r1:c1"]);
    toggleProposalSelection(diff, start, "block:t");
    expect([...start]).toEqual(["cell:t:r1:c1"]);
  });
});

describe("追加の親と子", () => {
  const block = (id: string, children: any[] = []): any => ({
    id,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text: id, styles: {} }],
    children,
  });
  const doc = (blocks: any[]): any => ({
    title: "t",
    pages: [{ id: "p", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
  });
  const mine = doc([block("a")]);
  const theirs = doc([block("a"), block("n", [block("x", [block("y")])]), block("s")]);
  const diff = computeProposalDiff({ base: mine, mine, theirs });

  it("追加の親を外すと、下の段の追加も外れる（ほかは残る）", () => {
    const initial = defaultProposalSelection(diff);
    expect([...initial].sort()).toEqual(["block:n", "block:s", "block:x", "block:y"]);
    expect([...toggleProposalSelection(diff, initial, "block:n")]).toEqual(["block:s"]);
    expect([...toggleProposalSelection(diff, initial, "block:x")].sort()).toEqual(["block:n", "block:s"]);
  });

  it("既定で親が外れるときは、子も外れた状態で始まる", () => {
    // 作者が消した段を提案者が直し、下に子を足した（親は競合なので既定では選ばない）
    const base = doc([block("P")]);
    const edited = { ...block("P", [block("x")]), props: { textAlignment: "center" } };
    const d = computeProposalDiff({ base, mine: doc([]), theirs: doc([edited]) });
    expect(d.blocks.map((c) => c.by)).toEqual(["both", "theirs"]);
    expect([...defaultProposalSelection(d)]).toEqual([]);
  });

  it("外れていた親を入れると、下の段の提案者だけの追加も入る", () => {
    const base = doc([block("P")]);
    const edited = { ...block("P", [block("x", [block("y")])]), props: { textAlignment: "center" } };
    const d = computeProposalDiff({ base, mine: doc([]), theirs: doc([edited]) });
    const on = toggleProposalSelection(d, defaultProposalSelection(d), "block:P");
    expect([...on].sort()).toEqual(["block:P", "block:x", "block:y"]);
    // いったん外して入れ直しても同じ
    const again = toggleProposalSelection(d, toggleProposalSelection(d, on, "block:P"), "block:P");
    expect([...again].sort()).toEqual(["block:P", "block:x", "block:y"]);
  });

  it("親を外している間は、下の段を押しても入らない", () => {
    const off = toggleProposalSelection(diff, defaultProposalSelection(diff), "block:n");
    expect([...toggleProposalSelection(diff, off, "block:x")]).toEqual(["block:s"]);
    expect([...toggleProposalSelection(diff, off, "block:y")]).toEqual(["block:s"]);
    expect([...blockedProposalIds(diff, off)].sort()).toEqual(["block:x", "block:y"]);
  });

  it("競合の親は、子を押しても自動で選ばれない。親を入れると子を外し入れできる", () => {
    const base = doc([block("P")]);
    const edited = { ...block("P", [block("x")]), props: { textAlignment: "center" } };
    const d = computeProposalDiff({ base, mine: doc([]), theirs: doc([edited]) });
    const initial = defaultProposalSelection(d);
    expect([...toggleProposalSelection(d, initial, "block:x")]).toEqual([]);
    const parentOn = toggleProposalSelection(d, initial, "block:P");
    const childOff = toggleProposalSelection(d, parentOn, "block:x");
    expect([...childOff]).toEqual(["block:P"]);
    expect([...toggleProposalSelection(d, childOff, "block:x")].sort()).toEqual(["block:P", "block:x"]);
  });

  it("自分で外した子は、親を入れ直しても戻らない（自分で入れ直せば覚えは消える）", () => {
    const siblings = doc([block("a"), block("n", [block("x"), block("y")])]);
    const d = computeProposalDiff({ base: mine, mine, theirs: siblings });
    const flip = (from: Set<string>, id: string) => toggleProposalSelection(d, from, id);
    const back = flip(flip(flip(defaultProposalSelection(d), "block:x"), "block:n"), "block:n");
    expect([...back].sort()).toEqual(["block:n", "block:y"]);
    // 2 回目の入れ直しでも外れたまま
    expect([...flip(flip(back, "block:n"), "block:n")].sort()).toEqual(["block:n", "block:y"]);
    // 自分で x を入れ直したあとは、親の入れ直しで戻る
    const cycled = flip(flip(flip(back, "block:x"), "block:n"), "block:n");
    expect([...cycled].sort()).toEqual(["block:n", "block:x", "block:y"]);
  });

  it("途中の段を自分で外したら、入れ直しでその下も戻らない", () => {
    const off = toggleProposalSelection(diff, defaultProposalSelection(diff), "block:x");
    const again = toggleProposalSelection(diff, toggleProposalSelection(diff, off, "block:n"), "block:n");
    expect([...again].sort()).toEqual(["block:n", "block:s"]);
    expect([...toggleProposalSelection(diff, again, "block:x")].sort()).toEqual([
      "block:n",
      "block:s",
      "block:x",
      "block:y",
    ]);
  });

  it("2 者比較では、親を入れても下の段は自動で入れない", () => {
    const d = computeProposalDiff({ mine, theirs });
    expect([...toggleProposalSelection(d, new Set(), "block:n")]).toEqual(["block:n"]);
  });

  it("手元にある段をはさむ追加は、連動させない", () => {
    const before = doc([block("k")]);
    const after = doc([block("n", [block("k", [block("y")])])]);
    const d = computeProposalDiff({ base: before, mine: before, theirs: after });
    expect(d.blocks.find((c) => c.blockId === "n")!.descendantIds).toBeUndefined();
  });
});

describe("表のセルの画像", () => {
  const text = (t: string) => ({ type: "text", text: t, styles: {} });
  const image = (name: string, fileId: string) => ({ type: "inlineImage", props: { fileId, name } });
  const link = (href: string) => ({ type: "link", href, content: [text("p")] });
  const doc = (header: any[], value: any[]): any => ({
    title: "t",
    pages: [
      {
        id: "p",
        title: "t",
        blocks: [
          {
            id: "t1",
            type: "table",
            props: {},
            content: {
              type: "tableContent",
              rows: [[[text("name")], header], [[text("A")], value]].map((cells) => ({
                cells: cells.map((content) => ({ type: "tableCell", props: {}, content })),
              })),
            },
            children: [],
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  });
  const run = (mine: any, theirs: any) => {
    const diff = computeProposalDiff({ base: mine, mine, theirs });
    return { cells: diff.blocks[0].cells!, selected: [...defaultProposalSelection(diff)] };
  };

  it("画像のファイルだけが違うセルと見出しは、印が付いて既定で選ばない", () => {
    const header = [text("v"), image("h.png", "h1")];
    const { cells, selected } = run(
      doc(header, [image("n.png", "f1")]),
      doc([text("v"), image("h.png", "h2")], [image("n.png", "f2")]),
    );
    expect(cells.map((c) => c.kind === "cellModified" && c.imageFileOnly)).toEqual([true, true]);
    expect(selected).toEqual([]);
  });

  it("文字・行き先・画像の名前も変わるセルは、今までどおり既定で選ぶ", () => {
    const mine = doc([text("v")], [text("x"), image("n.png", "f1")]);
    for (const value of [
      [text("x2"), image("n.png", "f2")],
      [text("x"), image("m.png", "f2")],
      [text("x"), link("https://example.com/a"), image("n.png", "f2")],
    ]) {
      const { cells, selected } = run(mine, doc([text("v")], value));
      expect(cells).toHaveLength(1);
      expect(cells[0]).not.toHaveProperty("imageFileOnly");
      expect(selected).toEqual([cells[0].id]);
    }
  });
});

describe("countSelected / cellIdsOf", () => {
  it("親を選んでいるときは子を二重に数えない", () => {
    const diff = diffOf([
      block({
        id: "block:t",
        kind: "table",
        by: "theirs",
        cells: [cell("cell:t:r1:c1", "theirs"), cell("cell:t:r2:c1", "theirs")],
      }),
      block({ id: "block:p", by: "theirs" }),
    ]);
    expect(countSelected(diff, new Set(["block:t", "block:p"]))).toBe(2);
    expect(countSelected(diff, new Set(["cell:t:r1:c1", "cell:t:r2:c1"]))).toBe(2);
  });

  it("題名も 1 件として数える", () => {
    const diff = diffOf([], { id: "title", by: "theirs", before: "旧", after: "新" });
    expect(countSelected(diff, new Set(["title"]))).toBe(1);
  });

  it("cellIdsOf はセルの内訳が無いブロックで空", () => {
    expect(cellIdsOf(block({ id: "block:p" }))).toEqual([]);
  });
});
