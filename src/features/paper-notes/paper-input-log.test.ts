import { beforeEach, describe, expect, it } from "vitest";
import {
  dropPaperInput,
  logPaperInput,
  resetPaperInputLog,
  restorePaperInputs,
  takePaperInputs,
} from "./paper-input-log";

const rec = (blockId: string, model = "m1") => ({ blockId, model, sourceFileId: "f1" });

describe("paper-input-log", () => {
  beforeEach(() => resetPaperInputLog());

  it("溜めて、保存で取り出すと空になる", () => {
    logPaperInput("n1", rec("a"));
    logPaperInput("n1", rec("b"));
    expect(takePaperInputs("n1", new Set(["a", "b"])).map((r) => r.blockId)).toEqual(["a", "b"]);
    expect(takePaperInputs("n1", new Set(["a", "b"]))).toEqual([]);
  });

  it("同じ blockId は上書き・ノートごとに別", () => {
    logPaperInput("n1", rec("a", "old"));
    logPaperInput("n1", rec("a", "new"));
    logPaperInput("n2", rec("a"));
    expect(takePaperInputs("n1", new Set(["a"]))).toEqual([rec("a", "new")]);
    expect(takePaperInputs("n2", new Set(["a"]))).toHaveLength(1);
  });

  it("文書に無い段落・取り消した段落は取り出されない", () => {
    logPaperInput("n1", rec("a"));
    logPaperInput("n1", rec("b"));
    dropPaperInput("n1", "a");
    expect(takePaperInputs("n1", new Set(["a"]))).toEqual([]);
  });

  it("restore は新しい記録を優先して戻す", () => {
    logPaperInput("n1", rec("a", "new"));
    restorePaperInputs("n1", [rec("a", "old"), { blockId: "b", edited: true }]);
    const got = takePaperInputs("n1", new Set(["a", "b"]));
    expect(got.find((r) => r.blockId === "a")?.model).toBe("new");
    expect(got.find((r) => r.blockId === "b")?.edited).toBe(true);
  });
});

describe("paper-input-log の表のセル", () => {
  beforeEach(() => resetPaperInputLog());
  const cellRec = (blockId: string, row: number, col: number, model = "m1") => ({ blockId, model, cell: { row, col } });

  it("同じ表の 2 つのセルが上書きし合わず、両方残る。同じセルは上書き", () => {
    logPaperInput("n1", cellRec("t", 2, 3));
    logPaperInput("n1", cellRec("t", 3, 3));
    logPaperInput("n1", cellRec("t", 2, 3, "new"));
    const got = takePaperInputs("n1", new Set(["t"]));
    expect(got).toHaveLength(2);
    expect(got.find((r) => r.cell?.row === 2)?.model).toBe("new");
  });

  it("文書に表が無ければ全セル分が捨てられ、drop は表のセル全部を消す", () => {
    logPaperInput("n1", cellRec("t", 2, 3));
    logPaperInput("n1", cellRec("t", 3, 3));
    logPaperInput("n1", rec("a"));
    expect(takePaperInputs("n1", new Set(["a"])).map((r) => r.blockId)).toEqual(["a"]);
    logPaperInput("n1", cellRec("t", 2, 3));
    logPaperInput("n1", cellRec("t", 3, 3));
    dropPaperInput("n1", "t");
    expect(takePaperInputs("n1", new Set(["t"]))).toEqual([]);
  });

  it("restore はセルごとに、新しい記録を優先して戻す", () => {
    logPaperInput("n1", cellRec("t", 2, 3, "new"));
    restorePaperInputs("n1", [cellRec("t", 2, 3, "old"), cellRec("t", 3, 3, "old")]);
    const got = takePaperInputs("n1", new Set(["t"]));
    expect(got).toHaveLength(2);
    expect(got.find((r) => r.cell?.row === 2)?.model).toBe("new");
  });
});
