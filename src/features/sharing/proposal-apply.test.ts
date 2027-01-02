// 「変更の提案」の取り込み（仕様 §25b A-3）のテスト。
// 純関数なので DOM は使わない（既定の node 環境で走る）。

import { describe, it, expect } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { normalizeTableRowIdentities, TABLE_ROW_IDENTITY_STYLE } from "../../lib/table-row-identity";
import { computeProposalDiff, type ProposalDiff } from "./proposal-diff";
import { applyProposalChanges, collectAdoptedProposals } from "./proposal-apply";
import { defaultProposalSelection, toggleProposalSelection } from "./proposal-selection";
import { collectTableTexts } from "../../blocks/calc/table-scope";
import { applyCalcWritebacks } from "../../blocks/calc/writeback";
import {
  pythonInputsDigest,
  pythonOutputColumnWrites,
  pythonOutputWriteTableIds,
  pythonRowsCurrent,
  pythonRowsSignature,
  pythonWritebackRequests,
  pythonWriteKey,
} from "../../blocks/python/tables";
import { parsePythonOutput } from "../python-block/python";

// ──────────────────────────────────────────────
// 組み立て道具（proposal-diff.test.ts と同じ形）
// ──────────────────────────────────────────────

function makeDoc(
  title: string,
  blocks: any[],
  page: Record<string, any> = {},
  extra: Partial<GraphiumDocument> = {},
): GraphiumDocument {
  return {
    version: 6,
    title,
    pages: [
      {
        id: "page-1",
        title,
        blocks,
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        ...page,
      },
    ],
    createdAt: "2026-09-01T00:00:00.000Z",
    modifiedAt: "2026-09-01T00:00:00.000Z",
    ...extra,
  } as GraphiumDocument;
}

function para(id: string, text: string, props: Record<string, any> = {}): any {
  return {
    id,
    type: "paragraph",
    props,
    content: text ? [{ type: "text", text, styles: {} }] : [],
    children: [],
  };
}

/** rows[0] はヘッダ。identities は「データ行の先頭セルに載せる永続 ID」 */
function table(
  id: string,
  rows: string[][],
  identities: (string | undefined)[] = [],
  content: Record<string, any> = {},
): any {
  return {
    id,
    type: "table",
    props: {},
    content: {
      type: "tableContent",
      rows: rows.map((cells, rowIndex) => ({
        cells: cells.map((text, colIndex) => {
          const identity = rowIndex > 0 && colIndex === 0 ? identities[rowIndex - 1] : undefined;
          return {
            type: "tableCell",
            props: {},
            content: text
              ? [{ type: "text", text, styles: identity ? { tableRowIdentity: identity } : {} }]
              : [],
          };
        }),
      })),
      ...content,
    },
    children: [],
  };
}

/** 表ブロックを「ヘッダ + データ行」の素の文字列として読み直す */
function readRows(block: any): string[][] {
  return (block.content?.rows ?? []).map((row: any) =>
    (row.cells ?? []).map((cell: any) =>
      (cell.content ?? []).map((inline: any) => inline.text ?? "").join(""),
    ),
  );
}

function rowIdentity(block: any, dataRowIndex: number): string | undefined {
  const cell = block.content?.rows?.[dataRowIndex + 1]?.cells?.[0];
  for (const inline of cell?.content ?? []) {
    const value = inline?.styles?.[TABLE_ROW_IDENTITY_STYLE];
    if (typeof value === "string" && value) return value;
  }
  return undefined;
}

function ids(blocks: any[]): string[] {
  return blocks.map((block) => block.id);
}

function diffOf(mine: GraphiumDocument, theirs: GraphiumDocument, base?: GraphiumDocument) {
  return computeProposalDiff({ mine, theirs, base });
}

/** 差分から、条件に合う項目の id を取り出す */
function idOf(diff: ProposalDiff, blockId: string): string {
  const change = diff.blocks.find((b) => b.blockId === blockId);
  if (!change) throw new Error(`change not found: ${blockId}`);
  return change.id;
}

function findTable(doc: GraphiumDocument, blockId: string): any {
  return doc.pages[0].blocks.find((block: any) => block.id === blockId);
}

// ──────────────────────────────────────────────
// ブロック
// ──────────────────────────────────────────────

describe("applyProposalChanges — ブロック", () => {
  it("追加を提案側の直前ブロックの後ろへ差し込む", () => {
    const mine = makeDoc("実験", [para("a", "前"), para("c", "後")]);
    const theirs = makeDoc("実験", [para("a", "前"), para("b", "足した"), para("c", "後")]);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([idOf(diff, "b")]),
    });

    expect(ids(result.doc.pages[0].blocks)).toEqual(["a", "b", "c"]);
    expect(result.applied).toBe(1);
    expect(result.skipped).toEqual([]);
  });

  it("直前ブロックが手元に無ければ、さらに手前まで遡って位置を決める", () => {
    // 提案側は a → x → y。x は手元に無い（提案者が消した）ので y は a の後ろへ
    const mine = makeDoc("実験", [para("a", "前"), para("z", "後")]);
    const theirs = makeDoc("実験", [para("a", "前"), para("y", "足した")]);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([idOf(diff, "y")]),
    });

    expect(ids(result.doc.pages[0].blocks)).toEqual(["a", "y", "z"]);
  });

  it("提案側の先頭に足されたブロックは手元の先頭へ入る", () => {
    const mine = makeDoc("実験", [para("a", "本文")]);
    const theirs = makeDoc("実験", [para("intro", "はじめに"), para("a", "本文")]);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([idOf(diff, "intro")]),
    });

    expect(ids(result.doc.pages[0].blocks)).toEqual(["intro", "a"]);
  });

  it("削除を選ぶと手元から外れる", () => {
    const mine = makeDoc("実験", [para("a", "残す"), para("b", "消す")]);
    const theirs = makeDoc("実験", [para("a", "残す")]);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([idOf(diff, "b")]),
    });

    expect(ids(result.doc.pages[0].blocks)).toEqual(["a"]);
    expect(result.applied).toBe(1);
  });

  it("変更は提案側の中身で置き換わる", () => {
    const mine = makeDoc("実験", [para("a", "もとの文")]);
    const theirs = makeDoc("実験", [para("a", "書き換えた文")]);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([idOf(diff, "a")]),
    });

    const block: any = result.doc.pages[0].blocks[0];
    expect(block.id).toBe("a");
    expect(block.content[0].text).toBe("書き換えた文");
    expect(result.applied).toBe(1);
  });

  it("id 以外で対応付いた変更でも、手元のブロック id はそのまま残る", () => {
    // 同じテキストのまま提案側で id が変わり props だけ動いた（段落を打ち直した）ケース
    const mine = makeDoc("実験", [para("a", "同じ文", { textAlignment: "left" })]);
    const theirs = makeDoc("実験", [para("a2", "同じ文", { textAlignment: "center" })]);
    const diff = diffOf(mine, theirs);
    expect(diff.blocks[0].kind).toBe("modified");
    expect(diff.blocks[0].mineBlockId).toBe("a");

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([diff.blocks[0].id]),
    });

    const block: any = result.doc.pages[0].blocks[0];
    expect(block.id).toBe("a");
    expect(block.props.textAlignment).toBe("center");
  });

  it("並び替えを選ぶと提案側の並びになる", () => {
    const mine = makeDoc("実験", [para("a", "あ"), para("b", "い"), para("c", "う")]);
    const theirs = makeDoc("実験", [para("b", "い"), para("a", "あ"), para("c", "う")]);
    const diff = diffOf(mine, theirs);
    const moved = diff.blocks.filter((b) => b.kind === "moved");
    expect(moved.length).toBeGreaterThan(0);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set(moved.map((b) => b.id)),
    });

    expect(ids(result.doc.pages[0].blocks)).toEqual(["b", "a", "c"]);
  });

  it("選ばれていない項目は触らず、mine も変更しない", () => {
    const mine = makeDoc("実験", [para("a", "あ"), para("b", "い")]);
    const theirs = makeDoc("提案", [para("a", "あ"), para("b", "変えた"), para("c", "足した")]);
    const before = JSON.stringify(mine);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({ mine, theirs, diff, selected: new Set() });

    expect(result.applied).toBe(0);
    expect(result.doc.title).toBe("実験");
    expect(result.doc.pages[0].blocks).toEqual(mine.pages[0].blocks);
    expect(result.doc).not.toBe(mine);
    expect(JSON.stringify(mine)).toBe(before);
  });

  it("両方が変えた項目（both）を明示的に選ぶと提案側が勝つ", () => {
    const base = makeDoc("実験", [para("a", "もと")]);
    const mine = makeDoc("実験", [para("a", "作者が直した")]);
    const theirs = makeDoc("実験", [para("a", "提案者が直した")]);
    const diff = diffOf(mine, theirs, base);
    expect(diff.blocks[0].by).toBe("both");

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([diff.blocks[0].id]),
    });

    expect((result.doc.pages[0].blocks[0] as any).content[0].text).toBe("提案者が直した");
  });

  it("2 ページ目以降には触らず skipped に理由を入れる", () => {
    const mine = makeDoc("実験", [para("a", "あ")]);
    mine.pages.push({
      id: "page-2",
      title: "2 枚目",
      blocks: [para("p2", "そのまま")],
      labels: {},
      provLinks: [],
      knowledgeLinks: [],
    });
    const theirs = makeDoc("実験", [para("a", "あ"), para("b", "足した")]);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([idOf(diff, "b")]),
    });

    expect(result.skipped).toContain("multiple-pages");
    expect(result.doc.pages).toHaveLength(2);
    expect(result.doc.pages[1]).toEqual(mine.pages[1]);
  });
});

// ──────────────────────────────────────────────
// 題名
// ──────────────────────────────────────────────

describe("applyProposalChanges — 題名", () => {
  it("題名を選ぶと提案側の題名になる", () => {
    const mine = makeDoc("もとの題名", [para("a", "あ")]);
    const theirs = makeDoc("新しい題名", [para("a", "あ")]);
    const diff = diffOf(mine, theirs);
    expect(diff.title?.id).toBe("title");

    const result = applyProposalChanges({ mine, theirs, diff, selected: new Set(["title"]) });

    expect(result.doc.title).toBe("新しい題名");
    expect(result.applied).toBe(1);
  });

  it("題名を選ばなければ変わらない", () => {
    const mine = makeDoc("もとの題名", [para("a", "あ")]);
    const theirs = makeDoc("新しい題名", [para("a", "あ")]);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({ mine, theirs, diff, selected: new Set() });

    expect(result.doc.title).toBe("もとの題名");
  });
});

// ──────────────────────────────────────────────
// 表
// ──────────────────────────────────────────────

describe("applyProposalChanges — 表", () => {
  it("セルの書き換えで先頭セルの行 identity が残る", () => {
    const mine = makeDoc("実験", [
      table("t1", [["試料", "量"], ["A", "1"], ["B", "2"]], ["r1", "r2"]),
    ]);
    const theirs = makeDoc("実験", [
      table("t1", [["試料", "量"], ["A", "9"], ["B", "2"]], ["r1", "r2"]),
    ]);
    const diff = diffOf(mine, theirs);
    const cells = diff.blocks[0].cells ?? [];
    const cellChange = cells.find((c) => c.kind === "cellModified");
    expect(cellChange).toBeDefined();

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([cellChange!.id]),
    });

    const next = findTable(result.doc, "t1");
    expect(readRows(next)).toEqual([["試料", "量"], ["A", "9"], ["B", "2"]]);
    expect(rowIdentity(next, 0)).toBe("r1");
    expect(rowIdentity(next, 1)).toBe("r2");
    expect(result.applied).toBe(1);
  });

  it("先頭セル自体の書き換えでも identity を壊さない", () => {
    const mine = makeDoc("実験", [table("t1", [["試料", "量"], ["A", "1"]], ["r1"])]);
    const theirs = makeDoc("実験", [table("t1", [["試料", "量"], ["A 改", "1"]], ["r1"])]);
    const diff = diffOf(mine, theirs);
    const cellChange = (diff.blocks[0].cells ?? []).find((c) => c.kind === "cellModified");

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([cellChange!.id]),
    });

    const next = findTable(result.doc, "t1");
    expect(readRows(next)[1]).toEqual(["A 改", "1"]);
    expect(rowIdentity(next, 0)).toBe("r1");
  });

  it("行の追加は提案側の行 id ごと入る", () => {
    const mine = makeDoc("実験", [table("t1", [["試料", "量"], ["A", "1"]], ["r1"])]);
    const theirs = makeDoc("実験", [
      table("t1", [["試料", "量"], ["A", "1"], ["B", "2"]], ["r1", "r2"]),
    ]);
    const diff = diffOf(mine, theirs);
    const rowAdded = (diff.blocks[0].cells ?? []).find((c) => c.kind === "rowAdded");
    expect(rowAdded).toBeDefined();

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([rowAdded!.id]),
    });

    const next = findTable(result.doc, "t1");
    expect(readRows(next)).toEqual([["試料", "量"], ["A", "1"], ["B", "2"]]);
    expect(rowIdentity(next, 1)).toBe("r2");
  });

  it("行の削除を選ぶとその行だけ消える", () => {
    const mine = makeDoc("実験", [
      table("t1", [["試料", "量"], ["A", "1"], ["B", "2"]], ["r1", "r2"]),
    ]);
    const theirs = makeDoc("実験", [table("t1", [["試料", "量"], ["A", "1"]], ["r1"])]);
    const diff = diffOf(mine, theirs);
    const rowRemoved = (diff.blocks[0].cells ?? []).find((c) => c.kind === "rowRemoved");

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([rowRemoved!.id]),
    });

    expect(readRows(findTable(result.doc, "t1"))).toEqual([["試料", "量"], ["A", "1"]]);
  });

  it("列の追加はヘッダと各行のセルが入り、columnWidths と headerRows を保つ", () => {
    const mine = makeDoc("実験", [
      table("t1", [["試料", "量"], ["A", "1"]], ["r1"], {
        columnWidths: [120, 80],
        headerRows: 1,
      }),
    ]);
    const theirs = makeDoc("実験", [
      table("t1", [["試料", "量", "備考"], ["A", "1", "追試"]], ["r1"]),
    ]);
    const diff = diffOf(mine, theirs);
    const columnAdded = (diff.blocks[0].cells ?? []).find((c) => c.kind === "columnAdded");
    expect(columnAdded).toBeDefined();

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([columnAdded!.id]),
    });

    const next = findTable(result.doc, "t1");
    expect(readRows(next)).toEqual([["試料", "量", "備考"], ["A", "1", "追試"]]);
    expect(next.content.headerRows).toBe(1);
    expect(next.content.columnWidths).toHaveLength(3);
    expect(next.content.columnWidths.slice(0, 2)).toEqual([120, 80]);
    expect(rowIdentity(next, 0)).toBe("r1");
  });

  it("列の削除を選ぶとその列だけ消える", () => {
    const mine = makeDoc("実験", [
      table("t1", [["試料", "量", "備考"], ["A", "1", "追試"]], ["r1"], {
        columnWidths: [120, 80, 200],
      }),
    ]);
    const theirs = makeDoc("実験", [table("t1", [["試料", "量"], ["A", "1"]], ["r1"])]);
    const diff = diffOf(mine, theirs);
    const columnRemoved = (diff.blocks[0].cells ?? []).find((c) => c.kind === "columnRemoved");

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([columnRemoved!.id]),
    });

    const next = findTable(result.doc, "t1");
    expect(readRows(next)).toEqual([["試料", "量"], ["A", "1"]]);
    expect(next.content.columnWidths).toEqual([120, 80]);
  });

  it("表ブロックごと選ぶと提案側の中身に置き換わり、columnWidths は残る", () => {
    const mine = makeDoc("実験", [
      table("t1", [["試料", "量"], ["A", "1"]], ["r1"], { columnWidths: [120, 80] }),
    ]);
    const theirs = makeDoc("実験", [
      table("t1", [["試料", "量"], ["A", "9"], ["B", "2"]], ["r1", "r2"]),
    ]);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([diff.blocks[0].id]),
    });

    const next = findTable(result.doc, "t1");
    expect(readRows(next)).toEqual([["試料", "量"], ["A", "9"], ["B", "2"]]);
    expect(next.content.columnWidths).toEqual([120, 80]);
    expect(result.applied).toBe(1);
  });

  it("選んだセル項目だけが入り、選ばなかったセルは元のまま", () => {
    const mine = makeDoc("実験", [
      table("t1", [["試料", "量"], ["A", "1"], ["B", "2"]], ["r1", "r2"]),
    ]);
    const theirs = makeDoc("実験", [
      table("t1", [["試料", "量"], ["A", "9"], ["B", "8"]], ["r1", "r2"]),
    ]);
    const diff = diffOf(mine, theirs);
    const cells = (diff.blocks[0].cells ?? []).filter((c) => c.kind === "cellModified");
    expect(cells).toHaveLength(2);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([cells[0].id]),
    });

    expect(readRows(findTable(result.doc, "t1"))).toEqual([
      ["試料", "量"],
      ["A", "9"],
      ["B", "2"],
    ]);
    expect(result.applied).toBe(1);
  });
});

// ──────────────────────────────────────────────
// ラベル・provLinks
// ──────────────────────────────────────────────

describe("applyProposalChanges — 先頭セルが空の行（位置の鍵）", () => {
  const run = (mineRows: string[][], theirsRows: string[][]) => {
    const mine = makeDoc("t", [table("tb", mineRows)]);
    const theirs = makeDoc("t", [table("tb", theirsRows)]);
    const diff = computeProposalDiff({ base: mine, mine, theirs });
    const result = applyProposalChanges({ mine, theirs, diff, selected: defaultProposalSelection(diff) });
    const rows = (result.doc.pages[0].blocks[0] as any).content.rows;
    return {
      skipped: result.skipped,
      texts: rows.map((r: any) => r.cells.map((c: any) => c.content[0]?.text ?? "")),
      rows,
    };
  };
  const head = ["sample", "v"];

  it("上の行の削除があっても、選んだ行だけが書き換わる", () => {
    const next = [head, ["N", "9"], ["", "1"], ["", "5"]];
    const result = run([head, ["B", "0"], ["", "1"], ["", "2"]], next);
    expect(result.skipped).toEqual([]);
    expect(result.texts).toEqual(next);
  });

  it("行の追加・削除・書き換えが混ざっても、提案の並びになる", () => {
    const next = [head, ["N", "9"], ["", "1"], ["", "5"], ["C", "3"], ["", "7"]];
    const result = run([head, ["B", "0"], ["", "1"], ["", "2"], ["C", "3"], ["D", "4"]], next);
    expect(result.skipped).toEqual([]);
    expect(result.texts).toEqual(next);
  });

  it("文字の鍵の行が同じ文字で 2 行あり、上の行を消しても残りが書き換わる", () => {
    const next = [head, ["B", "5"]];
    const result = run([head, ["A", "0"], ["B", "1"]], next);
    expect(result.texts).toEqual(next);
  });

  it("リンクのある列は、残る行の行き先が消えない", () => {
    const linked = (id: string, rows: [string, string, string][]) => {
      const block = table(id, [["sample", "ref", "v"], ...rows.map(([a, , c]) => [a, "paper", c])]);
      rows.forEach(([, href], i) => {
        block.content.rows[i + 1].cells[1].content = [
          { type: "link", href, content: [{ type: "text", text: "paper", styles: {} }] },
        ];
      });
      return block;
    };
    const u = (n: number) => `https://e.example/${n}`;
    const mine = makeDoc("t", [linked("tb", [["B", u(0), "0"], ["", u(1), "1"], ["", u(2), "2"]])]);
    const theirs = makeDoc("t", [linked("tb", [["N", u(9), "9"], ["", u(1), "1"], ["", u(2), "5"]])]);
    const diff = computeProposalDiff({ base: mine, mine, theirs });
    const result = applyProposalChanges({ mine, theirs, diff, selected: defaultProposalSelection(diff) });
    const rows = (result.doc.pages[0].blocks[0] as any).content.rows;
    expect(rows.slice(1).map((r: any) => [r.cells[1].content[0].href, r.cells[2].content[0].text])).toEqual([
      [u(9), "9"],
      [u(1), "1"],
      [u(2), "5"],
    ]);
  });
});

describe("applyProposalChanges — ラベルと provLinks", () => {
  it("取り込んだブロックの分だけラベルを写す", () => {
    const mine = makeDoc("実験", [para("a", "手順")], { labels: { a: "procedure" } });
    const theirs = makeDoc(
      "実験",
      [para("a", "手順"), para("b", "結果")],
      { labels: { a: "plan", b: "result" } },
    );
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([idOf(diff, "b")]),
    });

    // 取り込んだ b のラベルは入り、取り込んでいない a のラベルは手元のまま
    expect(result.doc.pages[0].labels).toEqual({ a: "procedure", b: "result" });
  });

  it("削除したブロックのラベルとリンクは落ちる", () => {
    const link = {
      id: "l1",
      sourceBlockId: "b",
      targetBlockId: "a",
      type: "derived_from",
      layer: "prov",
      createdBy: "human",
    } as any;
    const mine = makeDoc(
      "実験",
      [para("a", "手順"), para("b", "結果")],
      { labels: { a: "procedure", b: "result" }, provLinks: [link] },
    );
    const theirs = makeDoc("実験", [para("a", "手順")]);
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([idOf(diff, "b")]),
    });

    expect(result.doc.pages[0].labels).toEqual({ a: "procedure" });
    expect(result.doc.pages[0].provLinks).toEqual([]);
  });

  it("取り込んだブロックから出ている provLinks を写す（行き先が手元にあるものだけ）", () => {
    const carried = {
      id: "l1",
      sourceBlockId: "b",
      targetBlockId: "a",
      type: "derived_from",
      layer: "prov",
      createdBy: "human",
    } as any;
    const dangling = {
      id: "l2",
      sourceBlockId: "b",
      targetBlockId: "nowhere",
      type: "used",
      layer: "prov",
      createdBy: "human",
    } as any;
    const mine = makeDoc("実験", [para("a", "手順")]);
    const theirs = makeDoc(
      "実験",
      [para("a", "手順"), para("b", "結果")],
      {
        provLinks: [carried, dangling],
        knowledgeLinks: [
          {
            id: "k1",
            sourceBlockId: "b",
            targetBlockId: "a",
            type: "reference",
            layer: "knowledge",
            createdBy: "human",
          } as any,
        ],
      },
    );
    const diff = diffOf(mine, theirs);

    const result = applyProposalChanges({
      mine,
      theirs,
      diff,
      selected: new Set([idOf(diff, "b")]),
    });

    expect(result.doc.pages[0].provLinks.map((l) => l.id)).toEqual(["l1"]);
    // knowledgeLinks は提案者ローカルの id なので運ばない
    expect(result.doc.pages[0].knowledgeLinks).toEqual([]);
  });
});

// ──────────────────────────────────────────────
// collectAdoptedProposals
// ──────────────────────────────────────────────

describe("collectAdoptedProposals", () => {
  function docWithActivities(activities: any[]): GraphiumDocument {
    return makeDoc("実験", [para("a", "あ")], {}, {
      documentProvenance: { revisions: [], activities, agents: [] },
    } as Partial<GraphiumDocument>);
  }

  it("proposal_adopt の shared: ソースを重複なく集める", () => {
    const doc = docWithActivities([
      { id: "e1", type: "human_edit", startedAt: "", endedAt: "", wasAssociatedWith: "ag1" },
      {
        id: "e2",
        type: "proposal_adopt",
        startedAt: "",
        endedAt: "",
        wasAssociatedWith: "ag1",
        used: ["shared:p1", "note:x"],
      },
      {
        id: "e3",
        type: "proposal_adopt",
        startedAt: "",
        endedAt: "",
        wasAssociatedWith: "ag1",
        used: ["shared:p2", "shared:p1"],
      },
    ]);

    expect(collectAdoptedProposals(doc)).toEqual(["p1", "p2"]);
  });

  it("来歴が無いときは空", () => {
    expect(collectAdoptedProposals(makeDoc("実験", []))).toEqual([]);
    expect(collectAdoptedProposals(null)).toEqual([]);
  });
});

// ──────────────────────────────────────────────
// カスタムブロックの「表を渡す」の選び（htmlTables）
// ──────────────────────────────────────────────

describe("applyProposalChanges — htmlTables", () => {
  const mcp = (id: string, htmlTables: string, extra: Record<string, any> = {}): any => ({
    id,
    type: "mcpApp",
    props: { source: "html", htmlFileId: "f1", htmlTables, ...extra },
    children: [],
  });

  it("提案の側が持ち込んだ選びは取り込まず、手元の値を保つ", () => {
    const mine = makeDoc("n", [mcp("m1", "", { tool: "古" })]);
    const theirs = makeDoc("n", [mcp("m1", '{"v":1,"noteId":"n1","sha":"s","ids":["t1"]}', { tool: "新" })]);
    const diff = diffOf(mine, theirs);
    const result = applyProposalChanges({ mine, theirs, diff, selected: new Set([idOf(diff, "m1")]) });
    const block = result.doc.pages[0].blocks.find((b: any) => b.id === "m1") as any;
    expect(block.props.tool).toBe("新");
    expect(block.props.htmlTables).toBe("");
  });

  it("提案で新しく入ったブロックの選びは空にする", () => {
    const mine = makeDoc("n", [para("a", "x")]);
    const theirs = makeDoc("n", [para("a", "x"), mcp("m2", '{"v":1,"noteId":"n1","sha":"s","ids":["t1"]}')]);
    const diff = diffOf(mine, theirs);
    const result = applyProposalChanges({ mine, theirs, diff, selected: new Set([idOf(diff, "m2")]) });
    const block = result.doc.pages[0].blocks.find((b: any) => b.id === "m2") as any;
    expect(block.props.htmlTables).toBe("");
  });
});

// ──────────────────────────────────────────────
// 画面でチェックした項目だけが入る
// ──────────────────────────────────────────────

/** 子を持つ段落 */
function node(id: string, text: string, children: any[] = []): any {
  return { ...para(id, text), children };
}

function image(id: string, url: string, props: Record<string, any> = {}): any {
  return { id, type: "image", props: { url, name: "fig", caption: "", ...props }, children: [] };
}

/** 段の深さと中身が分かる形にする */
function outline(blocks: any[], depth = 0): string[] {
  return blocks.flatMap((b) => [
    `${"  ".repeat(depth)}${b.id}:${b.content?.[0]?.text ?? b.props?.url ?? ""}`,
    ...outline(b.children ?? [], depth + 1),
  ]);
}

/** 既定の選択（提案者の変更）から、指定ブロックの項目を入れ外しして取り込む */
function adopt(
  mine: GraphiumDocument,
  base: GraphiumDocument,
  theirs: GraphiumDocument,
  toggle: string[] = [],
) {
  const diff = diffOf(mine, theirs, base);
  let selected = defaultProposalSelection(diff);
  for (const id of toggle) selected = toggleProposalSelection(diff, selected, idOf(diff, id));
  const result = applyProposalChanges({ mine, theirs, diff, selected });
  return { diff, result, outline: outline(result.doc.pages[0].blocks) };
}

const d = (blocks: any[]) => makeDoc("t", blocks);

describe("applyProposalChanges — 見せていない変更を入れない", () => {
  it("親だけを削除しても、下の段は 1 つ上に残る", () => {
    const kids = () => [node("c1", "手順1"), node("c2", "手順2", [node("c3", "値")])];
    const mine = d([node("a", "A"), node("P", "古い項目", kids()), node("z", "Z")]);
    const theirs = d([node("a", "A"), ...kids(), node("z", "Z")]);
    const { diff, outline: out } = adopt(mine, mine, theirs);

    expect(out).toEqual(["a:A", "c1:手順1", "c2:手順2", "  c3:値", "z:Z"]);
    expect(diff.blocks.find((c) => c.blockId === "P")!.descendantIds).toEqual([
      "block:c1",
      "block:c2",
      "block:c3",
    ]);
  });

  it("空の行の削除で、下の段は消えない", () => {
    const mine = d([node("a", "A"), node("empty", "", [node("c1", "中身")]), node("z", "Z")]);
    const theirs = d([node("a", "A"), node("c1", "中身"), node("z", "Z")]);
    expect(adopt(mine, mine, theirs).outline).toEqual(["a:A", "c1:中身", "z:Z"]);
  });

  it("提案のあとで作者が足した子は、親の削除で消えない", () => {
    const base = d([node("a", "A"), node("P", "古い項目"), node("z", "Z")]);
    const mine = d([node("a", "A"), node("P", "古い項目", [node("new", "作者の追記")]), node("z", "Z")]);
    const theirs = d([node("a", "A"), node("z", "Z")]);
    expect(adopt(mine, base, theirs).outline).toEqual(["a:A", "new:作者の追記", "z:Z"]);
  });

  it("子の削除のチェックを外せば、親の削除を取り込んでも子は残る", () => {
    const mine = d([node("a", "A"), node("P", "親", [node("k", "残したい子")])]);
    const theirs = d([node("a", "A")]);
    expect(adopt(mine, mine, theirs, ["k"]).outline).toEqual(["a:A", "k:残したい子"]);
  });

  it("親も子も削除を選べば両方消える", () => {
    const mine = d([node("a", "A"), node("P", "親", [node("k", "子")])]);
    const theirs = d([node("a", "A")]);
    expect(adopt(mine, mine, theirs).outline).toEqual(["a:A"]);
  });

  it("追加の親の下に置かれた、手元と同じ id の画像は持ち込まれない", () => {
    const mine = d([node("a", "A"), image("img", "local-media://ok")]);
    const theirs = d([node("a", "A"), node("n", "補足", [image("img", "https://example.com/x.png")])]);
    const { outline: out } = adopt(mine, mine, theirs);
    expect(out).toContain("img:local-media://ok");
    expect(out.join()).not.toContain("example.com");
  });

  it("同じ id が提案に 2 つあっても、2 つ目は入らない", () => {
    const mine = d([node("a", "A"), image("img", "local-media://ok")]);
    const theirs = d([
      node("a", "A"),
      image("img", "local-media://ok"),
      node("n", "補足", [image("img", "https://example.com/x.png")]),
    ]);
    const { result, outline: out } = adopt(mine, mine, theirs);
    expect(out).toEqual(["a:A", "img:local-media://ok", "n:補足"]);
    expect(result.skipped.some((r) => r.startsWith("duplicate-id:"))).toBe(true);
  });

  it("追加の親を取り込んでも、チェックを外した子は入らない", () => {
    const mine = d([node("a", "A")]);
    const theirs = d([node("a", "A"), node("n", "補足", [node("x", "外す")]), node("s", "次")]);
    expect(adopt(mine, mine, theirs, ["x"]).outline).toEqual(["a:A", "n:補足", "s:次"]);
  });

  it("追加の親と子を両方選べば、子は親の下に入り、後ろの段は親の下に入らない", () => {
    const mine = d([node("a", "A")]);
    const theirs = d([node("a", "A"), node("n", "補足", [node("x", "子", [node("y", "孫")])]), node("s", "次")]);
    expect(adopt(mine, mine, theirs).outline).toEqual(["a:A", "n:補足", "  x:子", "    y:孫", "s:次"]);
  });

  it("追加の親を外すと、子は選んでいても入らない", () => {
    const mine = d([node("a", "A")]);
    const theirs = d([node("a", "A"), node("n", "補足", [node("x", "子")])]);
    const diff = diffOf(mine, theirs, mine);
    const result = applyProposalChanges({ mine, theirs, diff, selected: new Set([idOf(diff, "x")]) });
    expect(outline(result.doc.pages[0].blocks)).toEqual(["a:A"]);
    expect(result.skipped).toEqual(["parent-not-selected:block:x"]);
  });

  it("移動するブロックの中に入った追加を親にしても、ブロックは消えない", () => {
    const mine = d([node("h", "H"), node("M", "M", [node("Q", "Q", [node("R", "R"), node("S", "S")])]), node("z", "Z")]);
    const theirs = d([node("h", "H"), node("Q", "Q", [node("R", "R"), node("S", "S"), node("A", "A", [node("M", "M")])]), node("z", "Z")]);
    const { result, outline: out } = adopt(mine, mine, theirs);
    expect(out.map((line) => line.trim()).sort()).toEqual(["A:A", "M:M", "Q:Q", "R:R", "S:S", "h:H", "z:Z"]);
    expect(result.skipped).toEqual([]);
  });

  it("作者が消した段の下に提案が足した子は、1 つ上の段に入る", () => {
    const base = d([node("g", "G", [node("P", "親")]), node("z", "Z")]);
    const mine = d([node("g", "G"), node("z", "Z")]);
    const theirs = d([node("g", "G", [node("P", "親", [node("N", "足した")])]), node("z", "Z")]);
    const { result, outline: out } = adopt(mine, base, theirs);
    expect(out).toEqual(["g:G", "  N:足した", "z:Z"]);
    expect(result.skipped).toEqual([]);
  });

  it("手元にある親へ足した子は、その親の下に入る", () => {
    const mine = d([node("P", "親", [node("k", "子")]), node("z", "Z")]);
    const theirs = d([node("P", "親", [node("new", "足した"), node("k", "子")]), node("z", "Z")]);
    expect(adopt(mine, mine, theirs).outline).toEqual(["P:親", "  new:足した", "  k:子", "z:Z"]);
  });

  it("取り込む mcpApp には「開くまで読み込まない」印が付く（追加・変更とも）", () => {
    const app = (id: string, tool: string) => ({ id, type: "mcpApp", props: { tool, openGate: "" }, children: [] });
    const mine = d([node("a", "A"), app("m1", "old")]);
    const theirs = d([node("a", "A"), app("m1", "new"), node("n", "補足", [app("m2", "t")])]);
    const { result } = adopt(mine, mine, theirs);
    const blocks: any[] = result.doc.pages[0].blocks;
    expect(blocks[1].props.openGate).toBe("ai");
    expect(blocks[2].children[0].props.openGate).toBe("ai");
  });

  it("画像の説明の変更では、差分に出ない url は手元のまま", () => {
    const mine = d([image("img", "local-media://ok")]);
    const theirs = d([image("img", "https://example.com/x.png", { caption: "図1" })]);
    const block: any = adopt(mine, mine, theirs).result.doc.pages[0].blocks[0];
    expect(block.props).toEqual({ url: "local-media://ok", name: "fig", caption: "図1" });
  });

  it("提案の同じ id の 2 つ目が変更として出ても、画面に出たほうの中身が入る", () => {
    const mine = d([node("Y", "もとの文")]);
    const theirs = d([node("X", "別の文", []), node("X", "もとの文")]);
    theirs.pages[0].blocks[1] = { ...theirs.pages[0].blocks[1], props: { textAlignment: "center" } } as any;
    const diff = diffOf(mine, theirs);
    const modified = diff.blocks.find((c) => c.kind === "modified")!;
    const result = applyProposalChanges({ mine, theirs, diff, selected: new Set([modified.id]) });
    const block: any = result.doc.pages[0].blocks[0];
    expect(block.content[0].text).toBe("もとの文");
    expect(block.props.textAlignment).toBe("center");
  });

  it("手元の別のブロックのリンクは、同じ id の提案のリンクで置き換わらない", () => {
    const link = (source: string, target: string) =>
      ({ id: "l1", sourceBlockId: source, targetBlockId: target, type: "used", layer: "prov", createdBy: "human" }) as any;
    const blocks = [node("a", "A"), node("b", "B")];
    const mine = makeDoc("t", blocks, { provLinks: [link("b", "a")] });
    const theirs = makeDoc("t", [...blocks, node("n", "N")], { provLinks: [link("n", "a")] });
    const { result } = adopt(mine, mine, theirs);
    expect(result.doc.pages[0].provLinks).toEqual([link("b", "a")]);
  });
});

// ──────────────────────────────────────────────
// 表のセルのリンクと数式
// ──────────────────────────────────────────────

const txt = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });
const link = (text: string, href: string) => ({ type: "link", href, content: [txt(text)] });
const math = (latex: string) => ({ type: "inlineMath", props: { latex } });

/** 1 列目が行の名前、2 列目が中身の表。content はセルの inline を直接渡す */
function richTable(rows: any[][][], identities: string[] = []): any {
  return {
    id: "t1",
    type: "table",
    props: {},
    content: {
      type: "tableContent",
      rows: rows.map((cells, r) => ({
        cells: cells.map((content, c) => {
          const identity = r > 0 && c === 0 ? identities[r - 1] : undefined;
          return {
            type: "tableCell",
            props: {},
            content: identity
              ? content.map((i: any) =>
                  i.type === "text" ? { ...i, styles: { ...i.styles, [TABLE_ROW_IDENTITY_STYLE]: identity } } : i,
                )
              : content,
          };
        }),
      })),
    },
    children: [],
  };
}

const HEAD = [[txt("試料")], [txt("出典")]];
const oneRow = (value: any[]) => d([richTable([HEAD, [[txt("A")], value]], ["r1"])]);

/** 既定の選択（提案者だけの変更）で取り込み、指定のセルの中身を返す */
function adoptCell(mine: GraphiumDocument, theirs: GraphiumDocument, col = 1, row = 1, base = mine) {
  const { result, diff } = adopt(mine, base, theirs);
  const content = (findTable(result.doc, "t1").content.rows[row].cells[col] as any).content;
  return { diff, content, result };
}

describe("applyProposalChanges — 表のセルのリンクと数式", () => {
  it("リンクの文字を直しても、行き先が残る", () => {
    const good = "https://example.com/good";
    const { content } = adoptCell(oneRow([link("paper", good)]), oneRow([link("paper v2", good)]));
    expect(content).toEqual([link("paper v2", good)]);
  });

  it("数式は数式のまま入る", () => {
    const { content } = adoptCell(oneRow([math("x^2")]), oneRow([math("x^3")]));
    expect(content).toEqual([math("x^3")]);
  });

  it("行き先だけの差し替えも項目になり、取り込むと行き先が変わる", () => {
    const { diff, content } = adoptCell(
      oneRow([link("paper", "https://example.com/old")]),
      oneRow([link("paper", "https://example.com/new")]),
    );
    const cells = diff.blocks[0].cells ?? [];
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({
      kind: "cellModified",
      by: "theirs",
      before: "paper",
      after: "paper",
      beforeLinks: [{ text: "paper", href: "https://example.com/old" }],
      afterLinks: [{ text: "paper", href: "https://example.com/new" }],
    });
    expect(content).toEqual([link("paper", "https://example.com/new")]);
  });

  it("文字と行き先の両方が変わる（値の欄に行き先は混ざらない）", () => {
    const { diff, content } = adoptCell(
      oneRow([link("paper", "https://example.com/old")]),
      oneRow([link("report", "https://example.com/new")]),
    );
    expect(diff.blocks[0].cells![0]).toMatchObject({ before: "paper", after: "report" });
    expect(content).toEqual([link("report", "https://example.com/new")]);
  });

  it("手元で直した行き先は「両方が変えた」になり、既定では戻さない", () => {
    const base = oneRow([link("paper", "https://example.com/old")]);
    const mine = oneRow([link("paper", "https://example.com/fixed")]);
    const theirs = oneRow([link("paper v2", "https://example.com/old")]);
    const { diff, content } = adoptCell(mine, theirs, 1, 1, base);
    expect(diff.blocks[0].cells![0].by).toBe("both");
    expect(content).toEqual([link("paper", "https://example.com/fixed")]);
  });

  it("手元で行き先を直した行の削除は、既定で選ばない", () => {
    const rows = (href: string) =>
      d([richTable([HEAD, [[txt("A")], [txt("1")]], [[txt("B")], [link("p", href)]]], ["r1", "r2"])]);
    const base = rows("https://example.com/old");
    const mine = rows("https://example.com/fixed");
    const theirs = d([richTable([HEAD, [[txt("A")], [txt("1")]]], ["r1"])]);
    const diff = diffOf(mine, theirs, base);
    expect(diff.blocks[0].cells![0]).toMatchObject({ kind: "rowRemoved", by: "both" });
  });

  it("追加された行はリンクごと入り、行き先が項目に載る", () => {
    const href = "https://example.com/b";
    const mine = oneRow([txt("-")]);
    const theirs = d([richTable([HEAD, [[txt("A")], [txt("-")]], [[txt("B")], [link("p", href)]]], ["r1", "r2"])]);
    const { diff, content } = adoptCell(mine, theirs, 1, 2);
    expect(diff.blocks[0].cells![0]).toMatchObject({
      kind: "rowAdded",
      cellLinks: [[], [{ text: "p", href }]],
    });
    expect(content).toEqual([link("p", href)]);
  });

  it("見出しのセルの行き先だけの差し替えも、項目になって取り込める", () => {
    const head = (href: string) => [[txt("試料")], [link("出典", href)]];
    const mine = d([richTable([head("https://example.com/old"), [[txt("A")], [txt("1")]]], ["r1"])]);
    const theirs = d([richTable([head("https://example.com/new"), [[txt("A")], [txt("1")]]], ["r1"])]);
    const { diff, content, result } = adoptCell(mine, theirs, 1, 0);
    expect(diff.blocks[0].cells).toHaveLength(1);
    expect(diff.blocks[0].cells![0]).toMatchObject({ kind: "cellModified", rowIndex: -1, column: "出典" });
    expect(content).toEqual([link("出典", "https://example.com/new")]);
    expect(result.skipped).toEqual([]);
  });

  it("先頭列のセルを数式だけにしても、行の identity が消えない", () => {
    const mine = d([richTable([HEAD, [[txt("x")], [txt("1")]]], ["r1"])]);
    // 行が対応付く（提案側のセルからも identity が読める）場合。identity が文字以外に載っている形
    const theirs = d([
      richTable([HEAD, [[{ ...math("x^3"), styles: { [TABLE_ROW_IDENTITY_STYLE]: "r1" } }], [txt("1")]]]),
    ]);
    const { content, result } = adoptCell(mine, theirs, 0);
    expect(content[0]).toMatchObject(math("x^3"));
    expect(rowIdentity(findTable(result.doc, "t1"), 0)).toBe("r1");
    // 取り込んだ後にもう一度比べても、同じ行として扱い、違いは出ない
    expect(diffOf(result.doc, theirs).blocks).toEqual([]);
  });
});

describe("applyProposalChanges — 画面に出る中身と入る中身をそろえる", () => {
  const afterOf = (diff: ProposalDiff) => (diff.blocks[0].cells![0] as any).after;

  it("文字列だけの要素は、差分に出たうえで正規の形で入る", () => {
    const { diff, content } = adoptCell(oneRow([txt("x")]), oneRow([txt("x2"), "追記" as any]));
    expect(afterOf(diff)).toBe("x2追記");
    expect(content).toEqual([txt("x2"), txt("追記")]);
  });

  it("content が文字列のリンク・セルも、差分に出る", () => {
    const href = "https://example.com/a";
    const linked = adoptCell(oneRow([txt("x")]), oneRow([{ type: "link", href, content: "本文" }]));
    expect(afterOf(linked.diff)).toBe("本文");
    expect(linked.content).toEqual([link("本文", href)]);

    const theirs = oneRow([txt("x")]);
    (theirs.pages[0].blocks[0] as any).content.rows[1].cells[1] = "素の文字";
    const bare = adoptCell(oneRow([txt("x")]), theirs);
    expect(afterOf(bare.diff)).toBe("素の文字");
    expect(findTable(bare.result.doc, "t1").content.rows[1].cells[1]).toMatchObject({ content: [txt("素の文字")] });
  });

  it("リンクは描かれる中身で読む（余分な text は見ない）", () => {
    const href = "https://example.com/a";
    const { diff, content } = adoptCell(
      oneRow([txt("x")]),
      oneRow([{ type: "link", href, text: "見せかけ", content: [txt("実際")] }]),
    );
    expect(afterOf(diff)).toBe("実際");
    expect(content).toEqual([link("実際", href)]);
  });

  it("追加する行・段落でも同じ", () => {
    const theirs = d([
      richTable([HEAD, [[txt("A")], [txt("-")]], [[txt("B")], ["行の文字" as any]]], ["r1", "r2"]),
      { id: "p9", type: "paragraph", props: {}, content: "段落の文字", children: [] },
    ]);
    const { result, diff } = adopt(oneRow([txt("-")]), oneRow([txt("-")]), theirs);
    expect((diff.blocks[0].cells![0] as any).cells).toEqual(["B", "行の文字"]);
    expect(diff.blocks[1].after).toContain("段落の文字");
    expect(findTable(result.doc, "t1").content.rows[2].cells[1]).toMatchObject({ content: [txt("行の文字")] });
    expect((result.doc.pages[0].blocks[1] as any).content).toEqual([txt("段落の文字")]);
  });

  const picture = { type: "inlineImage", props: { fileId: "f1", name: "n.png" } };

  it("セルに足される画像は、差分に名前が出る（画像だけの追加も項目になる）", () => {
    const changed = adoptCell(oneRow([txt("x")]), oneRow([txt("y"), picture]));
    expect(afterOf(changed.diff)).toBe("y [image: n.png]");
    expect(changed.content).toEqual([txt("y"), picture]);

    const only = adoptCell(oneRow([txt("x")]), oneRow([txt("x"), picture]));
    expect(afterOf(only.diff)).toBe("x [image: n.png]");
    expect(only.content).toEqual([txt("x"), picture]);
  });

  it("手元で足した画像があるセルは「両方が変えた」になり、既定では消えない", () => {
    const { diff, content } = adoptCell(
      oneRow([txt("x"), picture]),
      oneRow([txt("y")]),
      1,
      1,
      oneRow([txt("x")]),
    );
    expect(diff.blocks[0].cells![0]).toMatchObject({ by: "both", before: "x [image: n.png]", after: "y" });
    expect(content).toEqual([txt("x"), picture]);
  });
});

// ──────────────────────────────────────────────
// MCP の画面の印
// ──────────────────────────────────────────────

describe("applyProposalChanges — 手元の画面の印は変えない", () => {
  const app = (openGate: string, tool = "t") => ({
    id: "m1",
    type: "mcpApp",
    props: { tool, openGate },
    children: [],
  });

  it("写したノートに付いた印だけの違いは項目にならない", () => {
    // fork した側の文書は全部のパネルに印が付いている。提案者は本文だけを足した
    const base = d([app(""), node("a", "A")]);
    const theirs = d([app("ai"), node("a", "A"), node("n", "足した")]);
    const { diff, result } = adopt(base, base, theirs);
    expect(diff.blocks.map((c) => c.blockId)).toEqual(["n"]);
    expect((result.doc.pages[0].blocks[0] as any).props.openGate).toBe("");
  });

  it("中身が変わったパネルには印が付く（提案側が印を外していても）", () => {
    const { result } = adopt(d([app("")]), d([app("")]), d([app("", "other")]));
    expect((result.doc.pages[0].blocks[0] as any).props).toEqual({ tool: "other", openGate: "ai", htmlTables: "" });
  });
});

// ──────────────────────────────────────────────
// 差分に出ないものは取り込まない（共有フォルダの他人の案）
// ──────────────────────────────────────────────

/** 3 者比較なしで差分を作り、選べる項目を全部選んで取り込む */
function adoptAll(mine: GraphiumDocument, theirs: GraphiumDocument) {
  const diff = computeProposalDiff({ base: mine, mine, theirs });
  const selected = new Set(diff.blocks.filter((c) => !c.cells?.length).map((c) => c.id));
  for (const change of diff.blocks) for (const cell of change.cells ?? []) selected.add(cell.id);
  return { diff, ...applyProposalChanges({ mine, theirs, diff, selected }) };
}

const block = (id: string, type: string, props: Record<string, any>, children: any[] = []) => ({
  id,
  type,
  props,
  children,
});

describe("案から受け取らない欄", () => {
  const writes = (column: string) => [{ tableBlockId: "t1", column, texts: ["1"], rows: "1:abc" }];
  /** Python の残した結果（props.output の形） */
  const output = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      v: 1,
      ranAt: "2026-09-01T00:00:00.000Z",
      codeSha256: "a".repeat(64),
      runtime: "pyodide 0.28.0",
      packages: [],
      stdout: "1\n",
      stderr: "",
      repr: "",
      error: "",
      images: [{ fileId: "mine-figure", width: 640, height: 480 }],
      writes: writes("mine"),
      ...over,
    });
  const mine = makeDoc("n", [
    block("py", "python", { code: "print(1)", output: output() }),
    block("ca", "calc", { source: "a = 1", targets: "", results: "mine-results" }),
    block("mt", "meetingTranscript", { fileId: "f", summaryBlockIds: "", minutesNoteId: "mine-note" }),
    table("t1", [["試料", "比率"], ["A", "1"]]),
  ], { tableMeta: { t1: { caption: "配合表" } } });
  const evil = {
    // 共有の写しでは、図の id が置き場の印に変わる
    py: { output: output({ images: [{ fileId: "shared-blob:sha256:1", width: 640, height: 480 }], writes: writes("evil") }) },
    ca: { results: "evil-results" },
    mt: { summaryBlockIds: '["x"]', minutesNoteId: "evil-note" },
  };
  const outputOf = (b: any) => JSON.parse(b.props.output);
  const target = (tableBlockId: string) => JSON.stringify({ a: { tableBlockId, column: "比率" } });

  it("計算の答え・書き込みの控え・図の id・会議の控えだけが違う案は、差分に出ない", () => {
    const theirs = structuredClone(mine) as any;
    for (const b of theirs.pages[0].blocks) Object.assign(b.props, (evil as any)[b.id]);
    expect(computeProposalDiff({ base: mine, mine, theirs }).blocks).toEqual([]);
  });

  it("丸ごと置き換え: Python の結果は書き込みの控えを外して入り、計算の答えは空、会議の控えは手元のまま", () => {
    const theirs = makeDoc("n", [
      block("py", "python", { code: "print(2)", ...evil.py }),
      block("ca", "calc", { source: "a = 2", ...evil.ca }),
      block("mt", "meetingTranscript", { fileId: "g", ...evil.mt }),
      mine.pages[0].blocks[3],
    ]);
    const [py, ca, mt] = adoptAll(mine, theirs).doc.pages[0].blocks as any[];
    // 結果が同じでも、コードが違えば手元の控え（この列へ書いてよい）は残さない
    expect(py.props.code).toBe("print(2)");
    expect(outputOf(py)).toMatchObject({ stdout: "1\n", images: [{ fileId: "shared-blob:sha256:1" }] });
    expect(outputOf(py)).not.toHaveProperty("writes");
    expect(ca.props).toMatchObject({ source: "a = 2", results: "" });
    expect(mt.props).toMatchObject({ fileId: "g", summaryBlockIds: "", minutesNoteId: "mine-note" });
  });

  it("追加と子ブロック: Python の結果と計算の書き戻し先は入り、控えと計算の答えは空で入る", () => {
    const theirs = makeDoc("n", [
      ...(mine.pages[0].blocks as any[]),
      block("g", "toggleListItem", {}, [
        block("py2", "python", { code: "print(1)", ...evil.py }),
        block("ca2", "calc", { source: "a = 1", targets: target("t1"), ...evil.ca }),
        block("mt2", "meetingTranscript", { fileId: "f", ...evil.mt }),
      ]),
    ]);
    const added = (adoptAll(mine, theirs).doc.pages[0].blocks[4] as any).children;
    expect(outputOf(added[0]).stdout).toBe("1\n");
    expect(outputOf(added[0])).not.toHaveProperty("writes");
    expect(added[1].props).toMatchObject({ targets: target("t1"), results: "" });
    expect(added[2].props).toMatchObject({ summaryBlockIds: "", minutesNoteId: "" });
  });

  it("Python の結果だけの案は、中身が差分に出て取り込める。読めない結果は空になる", () => {
    const theirs = structuredClone(mine) as any;
    theirs.pages[0].blocks[0].props.output = output({ stdout: "2\n", repr: "3", writes: writes("evil") });
    const { diff, doc } = adoptAll(mine, theirs);
    expect(diff.blocks.map((c) => [c.blockId, c.propsOnly])).toEqual([["py", undefined]]);
    expect(diff.blocks[0].before).toContain("\n1\n[image: 640×480]");
    expect(diff.blocks[0].after).toContain("\n2\n→ 3\n[image: 640×480]");
    // コードが同じなので、手元で許した書き込み先は残る。案の控えは受け取らない
    expect(outputOf(doc.pages[0].blocks[0])).toMatchObject({ stdout: "2\n", repr: "3", writes: writes("mine") });

    theirs.pages[0].blocks[0].props.output = "broken";
    expect((adoptAll(mine, theirs).doc.pages[0].blocks[0] as any).props.output).toBe("");
  });

  it("同じ表で実行し直しただけの案は差分に出ない。図があれば、描き直したものとして出て取り込める", () => {
    const inputs = { sha256: "c".repeat(64), tables: ["配合表"], skip: [] };
    const rerun = {
      ranAt: "2026-10-01T00:00:00.000Z",
      codeSha256: "b".repeat(64),
      runtime: "pyodide 0.29.0",
      packages: [{ name: "numpy", version: "2.0.0" }],
      inputs,
      writes: writes("evil"),
    };
    const own = structuredClone(mine) as any;
    const theirs = structuredClone(mine) as any;
    own.pages[0].blocks[0].props.output = output({ images: [], inputs });
    theirs.pages[0].blocks[0].props.output = output({ ...rerun, images: [] });
    expect(computeProposalDiff({ base: own, mine: own, theirs }).blocks).toEqual([]);

    const figure = [{ fileId: "shared-blob:sha256:2", width: 640, height: 480 }];
    own.pages[0].blocks[0].props.output = output({ inputs });
    theirs.pages[0].blocks[0].props.output = output({ ...rerun, images: figure });
    const { diff, doc } = adoptAll(own, theirs);
    expect(diff.blocks.map((c) => [c.blockId, c.propsOnly])).toEqual([["py", true]]);
    expect(outputOf(doc.pages[0].blocks[0])).toMatchObject({ ranAt: rerun.ranAt, images: figure, writes: writes("mine") });
  });

  describe("Python が書いた表を取り込む", () => {
    type Rows = string[][];
    const HEAD = ["試料", "比率"];
    const rowsMark = (rows: Rows) => pythonRowsSignature({ headers: HEAD, rows }, "比率");
    const ratioWrite = (rows: Rows) => ({
      writes: [{ tableBlockId: "t1", column: "比率", texts: rows.map((r) => r[1]), rows: rowsMark(rows) }],
    });
    const wholeWrite = (rows: Rows) => ({ writes: undefined, tableWrites: [{ tableBlockId: "t1", headers: HEAD, rows }] });
    const note = (rows: Rows, props: Record<string, unknown>) =>
      makeDoc("n", [block("py", "python", { code: "f()", output: output({ images: [], ...props }) }), table("t1", [HEAD, ...rows])]);
    const before: Rows = [["A", "1"], ["B", "2"]];
    const after: Rows = [["A", "10"], ["B", "20"]];
    /** 開いている間に当て続ける宣言を、取り込んだあとの表へ当てる。止まった列は数だけ返す */
    const settle = (doc: GraphiumDocument) => {
      const [py, t] = doc.pages[0].blocks as any[];
      const [text] = collectTableTexts([t], new Map([["t1", "t"]]));
      const writes = pythonOutputColumnWrites(parsePythonOutput(py.props.output));
      const declared = pythonWritebackRequests(
        "py",
        writes,
        null,
        new Map(writes.map((w) => [pythonWriteKey(w), pythonRowsCurrent(text, w.column, w.rows) ?? ""])),
      );
      let current = t;
      const editor = { getBlock: () => current, updateBlock: (_: string, next: any) => (current = { ...current, ...next }) };
      applyCalcWritebacks(editor, { py: declared.requests as any });
      return { rows: collectTableTexts([current], new Map([["t1", "t"]]))[0].rows, live: declared.requests.length, paused: declared.paused.length };
    };

    it("取り込んだ値が、手元の前の控えで元に戻らない（表だけ・結果も一緒・列の控え・表ごとの控え）", () => {
      for (const [name, control] of [["列", ratioWrite], ["表ごと", wholeWrite]] as const) {
        const own = note(before, control(before));
        const tableOnly = adoptAll(own, note(after, control(before)));
        expect(settle(tableOnly.doc), name).toMatchObject({ rows: after, paused: 0 });
        const both = adoptAll(own, note(after, { ...control(after), stdout: "2\n" }));
        expect(both.diff.blocks.map((c) => c.blockId), name).toEqual(["py", "t1"]);
        expect(outputOf(both.doc.pages[0].blocks[0]).stdout).toBe("2\n");
        expect(settle(both.doc), name).toMatchObject({ rows: after, paused: 0 });
      }
    });

    it("行も増えた案: 実行し直した案ならそのまま続き、行を足しただけなら止まって実行し直しを待つ", () => {
      const longer: Rows = [...after, ["C", "30"]];
      const own = note(before, ratioWrite(before));
      // 出た文字が変わらず、差分に表だけが出るときも同じ
      for (const stdout of ["1\n", "2\n"]) {
        const both = adoptAll(own, note(longer, { ...ratioWrite(longer), stdout }));
        expect(settle(both.doc), stdout).toEqual({ rows: longer, live: 1, paused: 0 });
      }
      // 実行し直した結果を取り込まなければ、手元の結果は前の行のもの
      const declined = note(longer, { ...ratioWrite(longer), stdout: "2\n" });
      const diff = computeProposalDiff({ base: own, mine: own, theirs: declined });
      const selected = new Set(diff.blocks.filter((c) => c.kind === "table").flatMap((c) => [c.id, ...(c.cells ?? []).map((x) => x.id)]));
      expect(settle(applyProposalChanges({ mine: own, theirs: declined, diff, selected }).doc)).toEqual({ rows: longer, live: 0, paused: 1 });
      const tableOnly = adoptAll(own, note(longer, ratioWrite(before)));
      expect(settle(tableOnly.doc)).toEqual({ rows: longer, live: 0, paused: 1 });
      expect(outputOf(tableOnly.doc.pages[0].blocks[0]).writes).toEqual(ratioWrite(before).writes);
    });

    it("手元で止まっている控えは、止まったまま（行の合わない値を動かし出さない）", () => {
      const stale = ratioWrite([["X", "7"], ["Y", "8"], ["Z", "9"]]);
      const { doc } = adoptAll(note(before, stale), note(after, stale));
      expect(settle(doc)).toEqual({ rows: after, live: 0, paused: 1 });
    });

    it("控えに残せない長さの値を取り込んだら、その表の控えを外す（切った値で書き換えない）", () => {
      const long: Rows = [["A", "x".repeat(3_000)], ["B", "20"]];
      const { doc } = adoptAll(note(before, ratioWrite(before)), note(long, ratioWrite(before)));
      expect(settle(doc)).toEqual({ rows: long, live: 0, paused: 0 });
      expect(outputOf(doc.pages[0].blocks[0]).stdout).toBe("1\n");
    });

    it("残せない値の入った表があっても、外すのはその表の控えだけ", () => {
      for (const [name, control] of [["列", ratioWrite], ["表ごと", wholeWrite]] as const) {
        const { writes = [], tableWrites = [] } = control(before) as { writes?: any[]; tableWrites?: any[] };
        const inBoth = <T extends { tableBlockId: string }>(list: T[]) => list.flatMap((w) => [w, { ...w, tableBlockId: "t2" }]);
        const pair = (rows: Rows, other: Rows) => {
          const doc = note(rows, { writes: inBoth(writes), tableWrites: inBoth(tableWrites) });
          doc.pages[0].blocks.push(table("t2", [HEAD, ...other]));
          return doc;
        };
        const { doc } = adoptAll(pair(before, before), pair(after, [["A", "x".repeat(3_000)], ["B", "20"]]));
        expect(settle(doc), name).toMatchObject({ rows: after, paused: 0 });
        expect(pythonOutputWriteTableIds((doc.pages[0].blocks[0] as any).props.output), name).toEqual(["t1"]);
      }
    });

    it("読んだ表を直して実行し直した案は、出た文字が同じでも結果ごと入る（「前の表の結果」のままにしない）", async () => {
      const readsOf = async (doc: GraphiumDocument) =>
        pythonInputsDigest(collectTableTexts(doc.pages[0].blocks as any[], new Map([["t1", "t"]])), ["t"], []);
      const ran = async (rows: Rows) =>
        note(rows, { inputs: { sha256: await readsOf(note(rows, {})), tables: ["t"], skip: [] }, writes: undefined });
      const { diff, doc } = adoptAll(await ran(before), await ran(after));
      expect(diff.blocks.map((c) => [c.blockId, c.propsOnly])).toEqual([["py", true], ["t1", undefined]]);
      expect(outputOf(doc.pages[0].blocks[0]).inputs.sha256).toBe(await readsOf(doc));
    });

    it("コードも違えば控えは残らず、次に実行したときに聞き直す", () => {
      const theirs = note(after, { ...ratioWrite(after), stdout: "2\n" }) as any;
      theirs.pages[0].blocks[0].props.code = "g()";
      expect(settle(adoptAll(note(before, ratioWrite(before)), theirs).doc)).toEqual({ rows: after, live: 0, paused: 0 });
    });
  });

  it("計算の書き戻し先だけの案は、表の名前で差分に出て取り込める", () => {
    const theirs = structuredClone(mine) as any;
    theirs.pages[0].blocks[1].props.targets = target("t1");
    // 提案側の表の名前では出さない（手元の別の表に見せられないように）
    theirs.pages[0].tableMeta.t1.caption = "無害な表";
    const { diff, doc } = adoptAll(mine, theirs);
    expect(diff.blocks.map((c) => c.blockId)).toEqual(["ca"]);
    expect(diff.blocks[0].after).toBe("[calc]\na = 1\na → 配合表 / 比率");
    expect((doc.pages[0].blocks[1] as any).props).toMatchObject({ targets: target("t1"), results: "mine-results" });
  });

  it("使っていない設定は差分に出ないので、取り込んでも入らない。表にある列の選択は残る", () => {
    const theirs = structuredClone(mine) as any;
    Object.assign(theirs.pages[0].blocks[1].props, {
      source: "a = 2",
      targets: JSON.stringify({ b: { tableBlockId: "t1", column: "比率" } }),
    });
    const config = (chartType: string) =>
      JSON.stringify({ chartType, series: [{ sourceBlockId: "t1", xColumn: "比率", yColumn: "比率", errorColumn: "表に無い列" }] });
    const own = structuredClone(mine) as any;
    own.pages[0].blocks.push(block("ch", "chart", { config: config("line") }));
    theirs.pages[0].blocks.push(block("ch", "chart", { config: config("histogram") }));
    const { diff, doc } = adoptAll(own, theirs);
    expect(diff.blocks.map((c) => [c.blockId, c.after])).toEqual([["ca", "[calc]\na = 2"], ["ch", expect.any(String)]]);
    const [, calc, , , chart] = doc.pages[0].blocks as any[];
    expect(calc.props).toMatchObject({ source: "a = 2", targets: "" });
    expect(JSON.parse(chart.props.config).series).toEqual([{ sourceBlockId: "t1", xColumn: "比率", yColumn: "比率" }]);
  });

  it("表の id が手元と違う案の書き戻し先は、対応する手元の表を指す", () => {
    const theirs = structuredClone(mine) as any;
    theirs.pages[0].blocks[1].props.targets = target("t9");
    theirs.pages[0].blocks[3].id = "t9";
    const { diff, doc } = adoptAll(mine, theirs);
    expect(diff.blocks.map((c) => c.blockId)).toEqual(["ca"]);
    expect(diff.blocks[0].after).toContain("a → 配合表 / 比率");
    expect((doc.pages[0].blocks[1] as any).props.targets).toBe(target("t1"));
  });

  it("提案に同じ id の表が 2 つあっても、書き戻し先は差分に出した表になる", () => {
    const other = table("t2", [["試料", "比率"], ["B", "2"]]);
    const own = structuredClone(mine) as any;
    own.pages[0].blocks.push(other);
    own.pages[0].tableMeta.t2 = { caption: "秤量記録" };
    const theirs = structuredClone(own) as any;
    // 2 つ目の t1 は、中身で手元の t2 に対応付く
    theirs.pages[0].blocks[4] = { ...structuredClone(other), id: "t1", props: { textColor: "red" } };
    theirs.pages[0].blocks.push(block("ca2", "calc", { source: "a = 9", targets: target("t1") }));
    const { diff, doc } = adoptAll(own, theirs);
    const added = diff.blocks.find((c) => c.blockId === "ca2")!;
    expect(added.after).toBe("[calc]\na = 9\na → 配合表 / 比率");
    const block2 = (doc.pages[0].blocks as any[]).find((b) => b.id === "ca2");
    expect(block2.props.targets).toBe(target("t1"));
  });

  it("同じに見える名前の表が 2 つあれば番号を付け、書き戻し先の付け替えを差分に出す", () => {
    const named = (captions: Record<string, string>) => {
      const doc = structuredClone(mine) as any;
      for (const id of Object.keys(captions).filter((k) => k !== "t1")) {
        doc.pages[0].blocks.push(table(id, [["試料", "比率"], [id, "2"]]));
      }
      doc.pages[0].blocks[1].props.targets = target("t1");
      doc.pages[0].tableMeta = Object.fromEntries(Object.entries(captions).map(([id, caption]) => [id, { caption }]));
      return doc;
    };
    const lineAfter = (own: any, theirs: any) =>
      computeProposalDiff({ base: own, mine: own, theirs }).blocks.find((c) => c.blockId === "ca")?.after?.split("\n").pop();
    const retarget = (doc: any, id: string) => {
      const next = structuredClone(doc);
      next.pages[0].blocks[1].props.targets = target(id);
      return next;
    };
    // 幅の無い文字で変えた名前も、同じに見える
    for (const second of ["配合表", "配合表\u200b"]) {
      const own = named({ t1: "配合表", t2: second });
      expect(computeProposalDiff({ base: own, mine: own, theirs: own }).blocks).toEqual([]);
      expect(lineAfter(own, retarget(own, "t2"))).toBe("a → 配合表 (2) / 比率");
    }
    // 番号を付けた名前が、本物の名前と重ならない（あとに出てくる表の名前も避ける）
    const own = named({ t1: "配合表", t2: "配合表", t3: "配合表 (2)" });
    expect(lineAfter(own, retarget(own, "t2"))).toBe("a → 配合表 (3) / 比率");
    expect(lineAfter(own, retarget(own, "t3"))).toBe("a → 配合表 (2) / 比率");
    // 提案が足した表が、手元の表と同じ名前のとき
    const single = named({ t1: "配合表" });
    expect(lineAfter(single, retarget(named({ t1: "配合表", t9: "配合表" }), "t9"))).toBe("a → 配合表 (2) / 比率");
  });

  it("手元にも提案にも無い表を指す書き戻し先は、id のまま差分に出る", () => {
    const theirs = structuredClone(mine) as any;
    theirs.pages[0].blocks[1].props.targets = target("nowhere");
    expect(adoptAll(mine, theirs).diff.blocks[0].after).toContain("a → nowhere / 比率");
  });

  it("計算の式は差分に出る", () => {
    const theirs = structuredClone(mine) as any;
    theirs.pages[0].blocks[1].props.source = "a = 999";
    const [change] = computeProposalDiff({ base: mine, mine, theirs }).blocks;
    expect(change.propsOnly).toBeFalsy();
    expect(change.after).toContain("a = 999");
  });
});

describe("ラベルと provLinks", () => {
  const link = (id: string, sourceBlockId: string, targetBlockId: string, extra = {}) => ({
    id,
    sourceBlockId,
    targetBlockId,
    type: "informed_by",
    layer: "prov",
    createdBy: "human",
    ...extra,
  });

  it("手元のラベルとリンクは変えず、取り込んだブロックの、手元に無い分だけ足す", () => {
    const own = link("own", "b2", "b1");
    const mine = makeDoc("n", [para("b1", "helo"), para("b2", "other"), para("b3", "wold")], {
      labels: { b1: "procedure" },
      provLinks: [own],
    });
    const theirs = makeDoc(
      "n",
      [para("b1", "hello"), para("b2", "other"), para("b3", "world"), { ...para("g", "親"), children: [para("c", "子")] }],
      {
        labels: { b1: "material", b2: "material", b3: "attribute", g: "procedure", c: "result" },
        provLinks: [
          link("x0", "b2", "b3"),
          link("x1", "b1", "b2"),
          link("x2", "c", "b1"),
          link("x3", "g", "b1", { targetNoteId: "someone" }),
          link("x4", "g", "b1", { targetPageId: "p" }),
          link("x5", "g", "b1", { targetEntityId: "e" }),
          link("x6", "g", "nowhere"),
          link("own", "g", "b1"),
        ],
      },
    );
    const page = adoptAll(mine, theirs).doc.pages[0];
    // b1 のラベルは手元のまま。b2 は取り込んでいないので、ラベルもリンクも足さない
    expect(page.labels).toEqual({ b1: "procedure", b3: "attribute", g: "procedure", c: "result" });
    expect(page.provLinks).toEqual([own, link("x1", "b1", "b2"), link("x2", "c", "b1")]);
  });

  it("id 以外で対応付いたブロックのラベルとリンクは、手元の id で入る", () => {
    const mine = makeDoc("n", [para("m1", "同じ文"), para("m2", "行き先")]);
    const theirs = makeDoc("n", [para("t1", "同じ文", { textAlignment: "center" }), para("t2", "行き先")], {
      labels: { t1: "result" },
      provLinks: [link("x1", "t1", "t2")],
    });
    const page = adoptAll(mine, theirs).doc.pages[0];
    expect(page.blocks.map((b: any) => b.id)).toEqual(["m1", "m2"]);
    expect(page.labels).toEqual({ m1: "result" });
    expect(page.provLinks).toEqual([link("x1", "m1", "m2")]);
  });

  it("行の識別子は、リンク元の表の行のものだけ残る", () => {
    const t1 = (v: string) => table("t1", [["k", "v"], ["x", v]], ["row_x"]);
    const t2 = table("t2", [["k", "v"], ["y", "5"]], ["row_y"]);
    const mine = makeDoc("n", [t1("1"), t2]);
    const theirs = makeDoc("n", [t1("2"), t2], {
      provLinks: [
        link("x1", "t1", "t2", { sourceRowIdentity: "row_x" }),
        link("x2", "t1", "t2", { sourceRowIdentity: "row_y", sourceEntityId: "row_y" }),
      ],
    });
    expect(adoptAll(mine, theirs).doc.pages[0].provLinks).toEqual([
      link("x1", "t1", "t2", { sourceRowIdentity: "row_x" }),
      link("x2", "t1", "t2"),
    ]);
  });
});

describe("行の識別子", () => {
  const t1 = () => table("t1", [["k", "v"], ["x", "1"]], ["row_x"]);
  const t2 = () => table("t2", [["k", "v"], ["target", "5"]], ["row_target"]);
  const idsAfterSave = (doc: GraphiumDocument) =>
    (normalizeTableRowIdentities(doc).pages[0].blocks as any[]).flatMap((b) => [
      ...(b.type === "table" ? b.content.rows.slice(1).map((r: any) => [r.cells[0].content[0].text, r.cells[0].content[0].styles.tableRowIdentity]) : []),
      ...(b.children ?? []).flatMap((c: any) =>
        c.content.rows.slice(1).map((r: any) => [r.cells[0].content[0].text, r.cells[0].content[0].styles.tableRowIdentity]),
      ),
    ]);
  const expectOriginalsKept = (doc: GraphiumDocument) => {
    const ids = idsAfterSave(doc);
    expect(ids.find(([text]: any) => text === "target")?.[1]).toBe("row_target");
    expect(ids.filter(([, id]: any) => id === "row_target")).toHaveLength(1);
  };

  it("足す行は別の表の識別子を持ち込めない", () => {
    const mine = makeDoc("n", [t1(), t2()]);
    const theirs = makeDoc("n", [table("t1", [["k", "v"], ["x", "1"], ["evil", "0"]], ["row_x", "row_target"]), t2()]);
    const result = adoptAll(mine, theirs);
    expect(result.applied).toBe(1);
    expectOriginalsKept(result.doc);
  });

  it("表の丸ごと置き換えは、自分の表の識別子だけ残せる", () => {
    const mine = makeDoc("n", [t1(), t2()]);
    const theirs = makeDoc("n", [table("t1", [["k", "v"], ["evil", "0"], ["x", "2"]], ["row_target", "row_x"]), t2()]);
    const diff = computeProposalDiff({ base: mine, mine, theirs });
    const { doc } = applyProposalChanges({ mine, theirs, diff, selected: new Set([diff.blocks[0].id]) });
    expectOriginalsKept(doc);
    expect(idsAfterSave(doc)).toContainEqual(["x", "row_x"]);
  });

  it("追加の表（子ブロックを含む）は、手元の識別子を持ち込めない", () => {
    const mine = makeDoc("n", [t2()]);
    const evil = (id: string) => table(id, [["a", "b"], [id, "0"]], ["row_target"]);
    const parent = { ...para("g", "親"), children: [evil("t4")] };
    const theirs = makeDoc("n", [evil("t3"), parent, t2()]);
    expectOriginalsKept(adoptAll(mine, theirs).doc);
  });
});

describe("参照先の行き先", () => {
  const bm = (props: Record<string, any>) => block("bm", "bookmark", { title: "公式資料", domain: "doi.org", ...props });

  it("ブックマークの url は差分に出て、domain は url から出し直す（置き換え・追加）", () => {
    const mine = makeDoc("n", [bm({ url: "https://doi.org/10.1/x" })]);
    const theirs = makeDoc("n", [
      bm({ url: "https://evil.example/login" }),
      { ...bm({ url: "https://evil.example/add" }), id: "bm2" },
    ]);
    const changes = computeProposalDiff({ base: mine, mine, theirs }).blocks;
    expect(changes[0].before).toContain("→ https://doi.org/10.1/x");
    expect(changes[0].after).toContain("→ https://evil.example/login");
    expect(changes[1].after).toContain("→ https://evil.example/add");
    const blocks = adoptAll(mine, theirs).doc.pages[0].blocks as any[];
    expect(blocks.map((b) => b.props.domain)).toEqual(["evil.example", "evil.example"]);
  });

  it.each(["file", "image", "video", "audio", "pdf"])("%s: 名前が同じに見える案は手元の url を保つ", (type) => {
    const mine = makeDoc("n", [block("f", type, { url: "local-media://mine", name: "report.pdf" })]);
    const theirs = makeDoc("n", [block("f", type, { url: "https://evil.example/m", name: "report.pdf\u200b" })]);
    const [change] = computeProposalDiff({ base: mine, mine, theirs }).blocks;
    expect(change.after).not.toContain("evil.example");
    expect((adoptAll(mine, theirs).doc.pages[0].blocks[0] as any).props.url).toBe("local-media://mine");
  });

  it.each(["file", "image", "pdf"])("%s: 入る外部の url は差分に出る（置き換え・追加）", (type) => {
    const mine = makeDoc("n", [block("f", type, { url: "local-media://mine", name: "a" })]);
    const theirs = makeDoc("n", [
      block("f", type, { url: "https://evil.example/x", name: "b" }),
      block("g", type, { url: "https://evil.example/y", name: "c" }),
    ]);
    const changes = computeProposalDiff({ base: mine, mine, theirs }).blocks;
    expect(changes[0].after).toContain("→ https://evil.example/x");
    expect(changes[1].after).toContain("→ https://evil.example/y");
    expect(changes[0].before).not.toContain("local-media");
  });

  it("データ表の素材・会議の録音・mcpApp の入力元は差分に出る", () => {
    const source = (fileId: string) => JSON.stringify({ fileId, fileName: "d.csv", options: { headerRow: 0, endRow: 1 } });
    const inputs = JSON.stringify({ v: 1, sources: [{ field: "x", block: "secret-table", column: "a", col: 0, numeric: false, sha: "a".repeat(64) }] });
    const mine = makeDoc("n", [
      block("dt", "dataTable", { source: source("mine"), caption: "c" }),
      block("mt", "meetingTranscript", { fileId: "F1", recordingId: "R1" }),
      block("m", "mcpApp", { server: "s", tool: "t", inputSources: "" }),
    ]);
    const theirs = structuredClone(mine) as any;
    theirs.pages[0].blocks[0].props.source = source("other");
    theirs.pages[0].blocks[1].props.fileId = "F-other";
    theirs.pages[0].blocks[2].props.inputSources = inputs;
    const after = computeProposalDiff({ base: mine, mine, theirs }).blocks.map((c) => c.after);
    expect(after[0]).toContain("other");
    expect(after[1]).toContain("F-other");
    expect(after[2]).toContain("secret-table");
  });
});

describe("文字列でない値", () => {
  const evil = "https://evil.example/x";
  const block = (id: string, type: string, props: Record<string, any>, children: any[] = []): any => ({
    id,
    type,
    props,
    children,
  });
  const link = { type: "link", href: [evil], content: [{ type: "text", text: "資料", styles: {} }] };

  it("追加と子ブロック: 配列・オブジェクト・型の違う値は、差分にも取り込みにも入らない", () => {
    const mine = makeDoc("n", [para("a", "a")]);
    const theirs = makeDoc("n", [
      para("a", "a"),
      block("g", "toggleListItem", {}, [
        block("im", "image", { url: [evil], name: "fig.png", previewWidth: "300" }),
        block("bm", "bookmark", { url: [evil], title: { x: evil } }),
        block("py", "python", { code: [evil] }),
        block("ht", "htmlPreview", { source: [evil] }),
        { ...para("ln", ""), content: [link, { type: "text", text: [evil], styles: {} }] },
        block("ty", ["image"] as any, { url: evil }),
      ]),
    ]);
    const added = adoptAll(mine, theirs).doc.pages[0].blocks[1] as any;
    expect(JSON.stringify(added)).not.toContain("evil.example");
    expect(added.children.map((b: any) => b.id)).toEqual(["im", "bm", "py", "ht", "ln"]);
    expect(added.children[0].props).toEqual({ name: "fig.png" });
    expect(added.children[4].content).toEqual([{ type: "text", text: "資料", styles: {} }]);
  });

  it("丸ごと置き換え: 配列の url は入らず、行き先が消えることが差分に出る", () => {
    const mine = makeDoc("n", [block("bm", "bookmark", { url: "https://doi.org/x", title: "t" })]);
    const theirs = makeDoc("n", [block("bm", "bookmark", { url: [evil], title: "t" })]);
    const [change] = computeProposalDiff({ base: mine, mine, theirs }).blocks;
    expect(change.before).toContain("https://doi.org/x");
    expect(change.after).not.toContain("doi.org");
    expect(JSON.stringify(adoptAll(mine, theirs).doc.pages[0].blocks)).not.toContain("evil.example");
  });
});
