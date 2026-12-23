import { describe, expect, it } from "vitest";
import {
  buildPythonProps,
  checkPythonCode,
  normalizePythonCode,
  pythonPayloadRefs,
  pythonReadTableIds,
  pythonTableNamesInCode,
} from "./python-proposal";

describe("python-proposal", () => {
  it("コードに出てくる表の名前を、出てきた順・重複なしで拾う（' と \" の両方）", () => {
    const code = `a = tables["計画"]\nb = tables['実績']\ntables[ "計画" ]["x"] = [1]\nc = tables["a\\"b"]`;
    expect(pythonTableNamesInCode(code)).toEqual(["計画", "実績", 'a"b']);
  });

  it("名前の表から、今のノートにある表の ID を引く", () => {
    const names = new Map([
      ["t1", "計画"],
      ["t2", "実績"],
    ]);
    expect(pythonReadTableIds('tables["実績"]; tables["無い"]', names)).toEqual(["t2"]);
  });

  it("改行を揃え、末尾の空白を落とす", () => {
    expect(normalizePythonCode("a = 1\r\nb = 2\n\n  ")).toBe("a = 1\nb = 2");
  });

  it("受けられないコードには理由を返す", () => {
    expect(checkPythonCode("")).toMatch(/required/);
    expect(checkPythonCode("x".repeat(20_001))).toMatch(/too long/);
    expect(checkPythonCode("a = 1\tb")).toBeNull();
    expect(checkPythonCode("a\u0007")).toMatch(/control/);
    expect(checkPythonCode("a\u0085")).toMatch(/control/);
  });

  it("表示の向きを変える文字・見えない文字は断る（カードと動く中身をずらさせない）", () => {
    for (const ch of ["\u202E", "\u2066", "\u200B", "\uFEFF"]) {
      expect(checkPythonCode(`# note${ch}\nx = 1`)).toMatch(/invisible or text-direction/);
    }
  });

  it("空行を続けてコードの本体を隠させない", () => {
    expect(checkPythonCode("a = 1\n\n\n\n\n\nb = 2")).toBeNull();
    expect(checkPythonCode("a = 1\n\n\n\n\n\n \nb = 2")).toMatch(/blank lines/);
  });

  it("空白の長い連続でも固まらない（正規化は長さで先に止め、末尾は線形に落とす）", () => {
    const t0 = performance.now();
    const long = normalizePythonCode(" ".repeat(20_000) + "x");
    const huge = normalizePythonCode(" ".repeat(500_000) + "x");
    expect(performance.now() - t0).toBeLessThan(500);
    expect(long.endsWith("x")).toBe(true);
    expect(checkPythonCode(huge)).toMatch(/too long/);
  });

  it("保存された案から作るのはコードだけ（output などは落とす）", () => {
    expect(buildPythonProps({ code: "print(1)\n", output: "{}", tables: ["t1"] })).toEqual({ code: "print(1)", output: "" });
    expect(buildPythonProps({ code: 1 })).toBeNull();
    expect(buildPythonProps({ code: "" })).toBeNull();
  });

  it("参照する表の ID は、今の文書にある表だけに絞る", () => {
    const blocks = [
      { id: "t1", type: "table", children: [] },
      { id: "p1", type: "paragraph", children: [{ id: "t2", type: "dataTable", children: [] }] },
    ];
    expect(pythonPayloadRefs({ tables: ["t1", "p1", "t2", 5] }, blocks)).toEqual(["t1", "t2"]);
    expect(pythonPayloadRefs({ tables: "t1" })).toEqual([]);
  });
});
