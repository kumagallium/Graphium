import { describe, expect, it } from "vitest";
import { computeProposalDiff } from "../sharing/proposal-diff";
import { inSet, notIn, orphanReferenceRows, referenceRowsFor } from "./reference-rows";

const para = (id: string, text: string, styles = {}) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles }], children: [] as any[] });
const heading = (id: string, text: string) => ({ ...para(id, text), type: "heading", props: { level: 2 } });
const doc = (blocks: any[]) => ({ version: 6, title: "t", pages: [{ id: "p", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }] }) as any;
const diffOf = (mine: any[], theirs: any[]) => computeProposalDiff({ base: doc(mine), mine: doc(mine), theirs: doc(theirs) });

const mine = [para("a", "x"), para("b", "y")];
const theirs = [para("a", "x[1]"), para("b", "y[1][2]"), heading("h", "参考文献"), para("r1", "[1] 甲"), para("r2", "[2] 乙")];

describe("参考文献の行を一緒に決める", () => {
  it("取り込む文が引く行と見出しを足す。やめた行は足さない", () => {
    const d = diffOf(mine, theirs);
    expect(referenceRowsFor(d, theirs, inSet(new Set(["block:a"])))).toEqual(["block:r1", "block:h"]);
    expect(referenceRowsFor(d, theirs, inSet(new Set(["block:b"])), { skip: inSet(new Set(["block:r2"])) })).toEqual(["block:r1", "block:h"]);
    expect(referenceRowsFor(d, theirs, inSet(new Set(["block:r1"])))).toEqual(["block:h"]);
  });

  it("ほかの文がまだ引いている行は残し、引く文が無くなった行だけやめる", () => {
    const d = diffOf(mine, theirs);
    const drop = (...ids: string[]) => orphanReferenceRows(d, mine, theirs, () => true, notIn(new Set(ids)));
    expect(drop("block:a")).toEqual([]);
    expect(drop("block:b")).toEqual(["block:r2"]);
    expect(drop("block:a", "block:b").sort()).toEqual(["block:h", "block:r1", "block:r2"]);
  });

  it("今回の操作で変わった直しだけを見る。自分で入れ直した行は、無関係な操作で外さない", () => {
    const d = diffOf(mine, theirs);
    const was = new Set(["block:a", "block:r2", "block:h"]);
    expect(orphanReferenceRows(d, mine, theirs, inSet(was), inSet(new Set(["block:r2", "block:h"])))).toEqual([]);
    expect(referenceRowsFor(d, theirs, inSet(new Set(["block:a", "block:b"])), { was: inSet(new Set(["block:b"])) })).toEqual(["block:r1", "block:h"]);
  });

  it("表は、番号のあるセルを選んだときだけ行を連れてくる。丸ごと選んでも連れてくる", () => {
    const table = (rows: string[][]) => ({
      id: "tb", type: "table", props: {}, children: [],
      content: { type: "tableContent", columnWidths: [null, null, null], rows: rows.map((cells) => ({ cells: cells.map((t) => [{ type: "text", text: t, styles: {} }]) })) },
    });
    const from = [table([["回", "温度", "時間"], ["1 回目", "28", "60"]]), para("a", "x")];
    const to = [table([["回", "温度", "時間"], ["1 回目", "30", "60[1]"]]), para("a", "z"), heading("h", "References"), para("r1", "[1] 甲")];
    const d = diffOf(from, to);
    const cells = d.blocks.find((c) => c.id === "block:tb")!.cells!;
    const id = (after: string) => cells.find((c) => "after" in c && c.after === after)!.id;
    expect(referenceRowsFor(d, to, inSet(new Set([id("30")])))).toEqual([]);
    expect(referenceRowsFor(d, to, inSet(new Set([id("60[1]")])))).toEqual(["block:r1", "block:h"]);
    expect(referenceRowsFor(d, to, inSet(new Set(["block:tb"])))).toEqual(["block:r1", "block:h"]);
    const none = notIn(new Set());
    expect(orphanReferenceRows(d, from, to, none, notIn(new Set(["block:a"])))).toEqual([]);
    expect(orphanReferenceRows(d, from, to, none, notIn(new Set([id("60[1]")])))).toEqual(["block:r1", "block:h"]);
  });

  it("もとからある行、コードの中の番号、参考文献の無い案には何もしない", () => {
    const listed = [para("a", "x"), heading("h", "References"), para("r1", "[1] 甲")];
    const next = [para("a", "x[1]"), listed[1], listed[2]];
    expect(referenceRowsFor(diffOf(listed, next), next, inSet(new Set(["block:a"])))).toEqual([]);
    const code = [para("a", "x[1]", { code: true }), para("b", "y"), ...theirs.slice(2)];
    expect(referenceRowsFor(diffOf(mine, code), code, inSet(new Set(["block:a"])))).toEqual([]);
    const plain = [para("a", "x[1]"), para("b", "y")];
    expect(referenceRowsFor(diffOf(mine, plain), plain, inSet(new Set(["block:a"])))).toEqual([]);
  });
});
