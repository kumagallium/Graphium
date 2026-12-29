// スニペット切り出しのテスト
// - 最初に当たった語の周辺を窓にし、窓内の全ての語を強調する
// - 大文字小文字・全角半角の差を吸収する
// - どの語も無ければ先頭を返す

import { describe, expect, it } from "vitest";
import { buildSnippet } from "./snippet";

describe("buildSnippet", () => {
  it("ナレッジへのリンクの印と、以前の形の種類の英語は出さず、強調の範囲も合う", () => {
    const s = buildSnippet("前回は @🤖 焼結 と @🤖 Topic: 発酵 を見た", ["発酵"]);
    expect(s.text).toBe("前回は @焼結 と @発酵 を見た");
    expect(s.ranges.map((r) => s.text.slice(r.start, r.end))).toEqual(["発酵"]);
  });

  it("当たった語の周辺を切り出し、範囲を返す", () => {
    const text = `${"前".repeat(50)}湿度が高いと試薬が劣化する${"後".repeat(100)}`;
    const s = buildSnippet(text, ["劣化", "湿度"], { before: 10, after: 30 });
    expect(s.text.startsWith("…")).toBe(true);
    expect(s.text.endsWith("…")).toBe(true);
    const marked = s.ranges.map((r) => s.text.slice(r.start, r.end));
    expect(marked).toContain("湿度");
    expect(marked).toContain("劣化");
  });

  it("大文字小文字・全角半角の差を吸収して強調する", () => {
    const s = buildSnippet("The PPMS system with ＴＴＯ option", ["ppms", "tto"]);
    const marked = s.ranges.map((r) => s.text.slice(r.start, r.end));
    expect(marked).toContain("PPMS");
    expect(marked).toContain("ＴＴＯ");
  });

  it("どの語も無ければ先頭を切り詰めて返す", () => {
    const s = buildSnippet("x".repeat(300), ["zzz"], { before: 10, after: 20 });
    expect(s.text).toBe(`${"x".repeat(30)}…`);
    expect(s.ranges).toEqual([]);
  });

  it("空テキストは空", () => {
    expect(buildSnippet("", ["a"])).toEqual({ text: "", ranges: [] });
  });
});

describe("buildSnippet — 窓の位置", () => {
  it("短い語が手前にあっても、最も長い語の最初の出現を窓の中心にする", () => {
    const text = `${"あ".repeat(60)}凝固装置を使った。${"い".repeat(60)}焼結装置（SPS）で焼結した。${"う".repeat(60)}`;
    const s = buildSnippet(text, ["焼結装置", "装置", "焼結"], { before: 10, after: 30 });
    expect(s.text).toContain("焼結装置");
    const marked = s.ranges.map((r) => s.text.slice(r.start, r.end));
    expect(marked).toContain("焼結装置");
  });

  it("見出しの印と数式の記号を外し、強調の範囲も合う", () => {
    const s = buildSnippet("焼結温度を上げた。\n## 変えたこと\n焼結: $\\kappa$ は 2.1、Ca$_{3}$ と $10^5$", ["焼結"]);
    expect(s.text).toBe("焼結温度を上げた。 変えたこと 焼結: κ は 2.1、Ca₃ と 10⁵");
    expect(s.ranges.map((r) => s.text.slice(r.start, r.end))).toEqual(["焼結", "焼結"]);
  });

  it("数字でない添え字は印を残す", () => {
    expect(buildSnippet("$S_{max}$ と $x^n$", []).text).toBe("S_max と x^n");
  });

  it("金額・番号・直しきれない数式は、そのまま残す", () => {
    for (const text of ["$5 and $10", "試料 #3 を測る", "比は $\\frac{a}{b}$ になる"]) {
      expect(buildSnippet(text, []).text).toBe(text);
    }
  });

  it("外した記号の側に当たっていても、当たった語を出す", () => {
    const s = buildSnippet("熱伝導率 $\\kappa$ を測る", ["kappa"]);
    expect(s.ranges.map((r) => s.text.slice(r.start, r.end))).toEqual(["kappa"]);
  });
});
