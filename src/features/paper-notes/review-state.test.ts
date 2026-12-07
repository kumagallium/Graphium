import { describe, it, expect } from "vitest";
import type { PaperPlaceLine } from "./outline";
import type { PaperRecord } from "./types";
import { setBoxMemo, toBoxMemoItems, setCell, setEdge, setStepMemo, toStepMemoItems, setText, setPlace, exclude, restore, canApply, toEdgeMemoItems, toInsertItems, unresolvedCount, hasNumber } from "./review-state";

const rec = (id: string, over: Partial<PaperRecord> = {}): PaperRecord => ({
  id,
  read: `read-${id}`,
  text: `text-${id}`,
  initialText: `text-${id}`,
  step: 1,
  place: 2,
  cell: null,
  edge: null,
  readEdge: null,
  stepMemo: null,
  readStepMemo: null,
  boxMemo: null,
  readBoxMemo: null,
  kind: "add",
  replaces: null,
  unsure: [],
  box: null,
  ...over,
});
// 並びは 3 行（place は 0〜3 が範囲内）
const outline: PaperPlaceLine[] = [
  { kind: "stepStart", step: 1, text: "計量", blockId: "s1" },
  { kind: "block", step: 1, text: "粉", blockId: "a" },
  { kind: "stepEnd", step: 1, blockId: "s1" },
];

describe("review-state", () => {
  it("setText / setPlace は対象の行だけ変える", () => {
    const rs = [rec("a"), rec("b")];
    const out = setPlace(setText(rs, "a", "直した"), "b", 3);
    expect(out[0].text).toBe("直した");
    expect(out[1].place).toBe(3);
    expect(rs[0].text).toBe("text-a");
  });

  it("exclude で skip へ、restore で元の kind・入れる場所・文に戻る", () => {
    const out = exclude([rec("a", { kind: "correct", place: 3, text: "直した" })], "a");
    expect(out[0].kind).toBe("skip");
    const back = restore(out, "a");
    expect(back[0]).toMatchObject({ kind: "correct", place: 3, text: "直した" });
    expect(back[0].prevKind).toBeUndefined();
  });

  it("canApply: 未決・空の文・入れる行 0 件は不可。skip の未決は数えない", () => {
    expect(canApply([rec("a")])).toBe(true);
    expect(canApply([rec("a"), rec("b", { place: null })])).toBe(false);
    expect(canApply([rec("a", { text: "  " })])).toBe(false);
    expect(canApply([rec("a", { kind: "skip", place: null })])).toBe(false);
    expect(canApply([])).toBe(false);
    expect(canApply([rec("a"), rec("b", { kind: "skip", place: null })])).toBe(true);
    expect(unresolvedCount([rec("a", { place: null }), rec("b", { kind: "skip", place: null })])).toBe(1);
  });

  it("toInsertItems: 紙の上から下の順・box 無しは元の順で後ろ・skip と未決は入れない", () => {
    const rs = [
      rec("nobox1", { place: 3 }),
      rec("low", { box: [0, 0.8, 0.1, 0.1], place: 3 }),
      rec("high", { box: [0, 0.1, 0.1, 0.1], place: 0, text: " 先 " }),
      rec("skip", { kind: "skip" }),
      rec("open", { place: null }),
      rec("nobox2", { place: 1 }),
    ];
    const items = toInsertItems(rs, outline);
    expect(items.map((i) => i.recordId)).toEqual(["high", "low", "nobox1", "nobox2"]);
    expect(items[0]).toMatchObject({ place: 0, text: "先", edited: true });
    expect(items[1]).toMatchObject({ place: 3, edited: false });
  });

  it("toInsertItems: 範囲外の場所・空の文は入れない", () => {
    expect(toInsertItems([rec("a", { place: 9 }), rec("b", { text: " " }), rec("c", { place: -1 })], outline)).toEqual([]);
  });

  it("hasNumber: 半角・全角の数字", () => {
    expect(hasNumber("26 度")).toBe(true);
    expect(hasNumber("２６度")).toBe(true);
    expect(hasNumber("こねる")).toBe(false);
  });
});

describe("review-state のセル", () => {
  it("setCell は対象の行だけ変える。setPlace で cell は null に戻る", () => {
    const rs = [rec("a", { cell: [2, 3] }), rec("b")];
    const out = setCell(rs, "b", [3, 1]);
    expect(out[0].cell).toEqual([2, 3]);
    expect(out[1].cell).toEqual([3, 1]);
    expect(setCell(out, "b", null)[1].cell).toBeNull();
    const moved = setPlace(out, "a", 3);
    expect(moved[0]).toMatchObject({ place: 3, cell: null });
    expect(moved[1].cell).toEqual([3, 1]);
  });

  it("toInsertItems は cell も返す（訂正・名前つきの行は cell が null のまま）", () => {
    const items = toInsertItems(
      [
        rec("a", { cell: [2, 3] }),
        rec("b", { kind: "correct", text: "水・計画: 訂正: 170 → 175", cell: null }),
      ],
      outline,
    );
    expect(items.map((i) => i.cell)).toEqual([[2, 3], null]);
    expect(items[1].text).toBe("水・計画: 訂正: 170 → 175");
  });
});

describe("矢印のメモ（edge）", () => {
  const withEdge = (id: string, over: Partial<PaperRecord> = {}) =>
    rec(id, { edge: { from: 1, to: 2 }, readEdge: { from: 1, to: 2 }, ...over });

  it("setPlace・setCell で edge が外れ、readEdge は残る", () => {
    const a = setPlace([withEdge("a")], "a", 3)[0];
    expect(a).toMatchObject({ place: 3, edge: null, readEdge: { from: 1, to: 2 } });
    const b = setCell([withEdge("a")], "a", [2, 1])[0];
    expect(b).toMatchObject({ cell: [2, 1], edge: null });
  });

  it("setEdge で矢印に戻せる（cell は外れる）。null で外す", () => {
    const back = setEdge([rec("a", { readEdge: { from: 1, to: 2 }, cell: [2, 1] })], "a", { from: 1, to: 2 })[0];
    expect(back).toMatchObject({ edge: { from: 1, to: 2 }, cell: null });
    expect(setEdge([back], "a", null)[0].edge).toBeNull();
  });

  it("toInsertItems から edge のある行を除く", () => {
    const items = toInsertItems([withEdge("a"), rec("b")], outline);
    expect(items.map((i) => i.recordId)).toEqual(["b"]);
  });

  it("toEdgeMemoItems: skip・空白だけの文・edge なしを除く", () => {
    const items = toEdgeMemoItems([
      withEdge("a", { text: " 10 分置く " }),
      withEdge("b", { kind: "skip", prevKind: "add" }),
      withEdge("c", { text: "   " }),
      rec("d"),
    ]);
    // 読みから書き換えた行は edited（メモの作り方に残す）
    expect(items).toEqual([{ recordId: "a", text: "10 分置く", edge: { from: 1, to: 2 }, edited: true }]);
  });

  it("edge の行は place が無くても入れられる。未決の数にも数えない", () => {
    const r = withEdge("a", { place: null });
    expect(canApply([r])).toBe(true);
    expect(unresolvedCount([r])).toBe(0);
    expect(canApply([withEdge("a", { place: null, text: " " })])).toBe(false);
  });
});

describe("ステップのメモ（stepMemo）", () => {
  const withMemo = (id: string, over: Partial<PaperRecord> = {}) => rec(id, { stepMemo: 2, readStepMemo: 2, ...over });

  it("setPlace・setCell・setEdge で stepMemo が外れ、readStepMemo は残る", () => {
    expect(setPlace([withMemo("a")], "a", 3)[0]).toMatchObject({ place: 3, stepMemo: null, readStepMemo: 2 });
    expect(setCell([withMemo("a")], "a", [2, 1])[0]).toMatchObject({ stepMemo: null });
    expect(setEdge([withMemo("a")], "a", { from: 1, to: 2 })[0]).toMatchObject({ stepMemo: null });
  });

  it("setEdge・setStepMemo は読みと違う組・番号も入れられる", () => {
    const base = rec("a", { readEdge: { from: 1, to: 2 }, readStepMemo: 2 });
    expect(setEdge([base], "a", { from: 3, to: 4 })[0]).toMatchObject({ edge: { from: 3, to: 4 }, readEdge: { from: 1, to: 2 } });
    expect(setStepMemo([base], "a", 5)[0]).toMatchObject({ stepMemo: 5, readStepMemo: 2 });
    // 互いに外す決まりはそのまま
    const toStep = setStepMemo([rec("a", { edge: { from: 1, to: 2 } })], "a", 3)[0];
    expect(toStep.edge).toBeNull();
    expect(setEdge([toStep], "a", { from: 2, to: 3 })[0].stepMemo).toBeNull();
  });
  it("setStepMemo で戻せる（edge・cell は外れる）。null で外す", () => {
    const back = setStepMemo([rec("a", { readStepMemo: 2, cell: [2, 1], edge: { from: 1, to: 2 } })], "a", 2)[0];
    expect(back).toMatchObject({ stepMemo: 2, cell: null, edge: null });
    expect(setStepMemo([back], "a", null)[0].stepMemo).toBeNull();
  });

  it("toInsertItems から除く。toStepMemoItems は skip・空白だけ・stepMemo なしを除く", () => {
    expect(toInsertItems([withMemo("a"), rec("b")], outline).map((i) => i.recordId)).toEqual(["b"]);
    const items = toStepMemoItems([
      withMemo("a", { text: " 短く " }),
      withMemo("b", { kind: "skip", prevKind: "add" }),
      withMemo("c", { text: "  " }),
      rec("d"),
    ]);
    expect(items).toEqual([{ recordId: "a", text: "短く", step: 2, edited: true }]);
  });

  it("place が無くても入れられる。未決の数にも数えない", () => {
    const r = withMemo("a", { place: null });
    expect(canApply([r])).toBe(true);
    expect(unresolvedCount([r])).toBe(0);
  });
});

describe("工程のメモ（boxMemo）", () => {
  it("setBoxMemo は edge・stepMemo・cell を外し、null で外せる（place は残る）", () => {
    const r = rec("a", { place: 2, cell: [2, 2], edge: { from: 1, to: 2 }, stepMemo: 1 });
    const out = setBoxMemo([r], "a", 3)[0];
    expect(out).toMatchObject({ boxMemo: 3, edge: null, stepMemo: null, cell: null, place: 2 });
    expect(setBoxMemo([out], "a", null)[0]).toMatchObject({ boxMemo: null, place: 2 });
  });

  it("setPlace・setCell・setEdge・setStepMemo は boxMemo を外す", () => {
    const r = rec("a", { boxMemo: 2, readBoxMemo: 2, place: null });
    expect(setPlace([r], "a", 1)[0].boxMemo).toBeNull();
    expect(setCell([r], "a", [2, 2])[0].boxMemo).toBeNull();
    expect(setEdge([r], "a", { from: 1, to: 2 })[0].boxMemo).toBeNull();
    expect(setStepMemo([r], "a", 1)[0].boxMemo).toBeNull();
    // 外れても、AI の読みは覚えている
    expect(setPlace([r], "a", 1)[0].readBoxMemo).toBe(2);
  });

  it("toInsertItems から除き、toBoxMemoItems に入る（skip・空の文は除く）", () => {
    const rs = [
      rec("a", { boxMemo: 1, place: null }),
      rec("b", { boxMemo: 2, place: 2, kind: "skip" }),
      rec("c", { boxMemo: 3, place: null, text: "  " }),
      rec("d", { place: 2 }),
    ];
    expect(toInsertItems(rs, outline).map((i) => i.recordId)).toEqual(["d"]);
    // 読みのままの行は edited: false
    expect(toBoxMemoItems(rs)).toEqual([{ recordId: "a", text: "text-a", box: 1, edited: false }]);
  });

  it("canApply・unresolvedCount は boxMemo を決まった行として扱う", () => {
    const r = rec("a", { boxMemo: 1, place: null });
    expect(canApply([r])).toBe(true);
    expect(unresolvedCount([r])).toBe(0);
  });
});
