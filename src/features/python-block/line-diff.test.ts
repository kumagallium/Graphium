import { describe, expect, it } from "vitest";
import { capShown, diffLines, foldDiff, hasHiddenChars, MAX_DIFF_LINES, visibleHiddenChars } from "./line-diff";

describe("diffLines", () => {
  it("同じなら全部 same", () => {
    expect(diffLines("a\nb", "a\nb").every((l) => l.kind === "same")).toBe(true);
  });
  it("足した行・消した行が出る", () => {
    expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "x" },
      { kind: "same", text: "c" },
    ]);
  });
  it("空から全部足す・全部消す", () => {
    expect(diffLines("", "a")).toEqual([{ kind: "add", text: "a" }]);
    expect(diffLines("a", "")).toEqual([{ kind: "del", text: "a" }]);
  });
  it("大きすぎる中身は塊で返し、固まらない", () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join("\n");
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join("\n");
    const out = diffLines(a, b);
    expect(out.length).toBe(6000);
    expect(out[0].kind).toBe("del");
  });
});

describe("foldDiff", () => {
  it("変更の前後だけ残し、間は null", () => {
    const lines = diffLines(["1", "2", "3", "4", "5", "6", "7", "8"].join("\n"), ["1", "2", "3", "4", "5", "6", "7", "X"].join("\n"));
    const folded = foldDiff(lines, 1);
    expect(folded[0]).toBeNull();
    expect(folded.filter((l) => l?.kind === "add")).toHaveLength(1);
  });
  it("変更なしは空", () => {
    expect(foldDiff(diffLines("a", "a"))).toEqual([]);
  });
});

describe("行の分け方・上限・見えない文字", () => {
  it("\\r\\n・\\r・\\n は同じ行区切りとして比べる", () => {
    expect(diffLines("a\r\nb\rc", "a\nb\nc").every((l) => l.kind === "same")).toBe(true);
    expect(diffLines("a\rb", "a\nX").map((l) => l.kind)).toEqual(["same", "del", "add"]);
  });
  it("どちらかが計算の上限を超えたら、共通の頭と尻を除いた中身を塊で返す", () => {
    const many = Array.from({ length: MAX_DIFF_LINES + 1 }, (_, i) => `l${i}`).join("\n");
    const out = diffLines(many, "x");
    expect(out.filter((l) => l.kind === "del")).toHaveLength(MAX_DIFF_LINES + 1);
    expect(out.filter((l) => l.kind === "add")).toHaveLength(1);
  });
  it("表示の上限で打ち切り、省いた行数を数える", () => {
    const folded = diffLines("", Array.from({ length: 1000 }, (_, i) => `n${i}`).join("\n"));
    const { shown, omitted } = capShown(foldDiff(folded), 400);
    expect(shown).toHaveLength(400);
    expect(omitted).toBe(600);
    expect(capShown(foldDiff(diffLines("a", "b"))).omitted).toBe(0);
  });
  it("双方向制御・ゼロ幅文字は見える印にする（元の文字列は変えない）", () => {
    const code = "x = 1\u202E # \u200B";
    expect(hasHiddenChars(code)).toBe(true);
    expect(hasHiddenChars("x = 1")).toBe(false);
    expect(visibleHiddenChars(code)).toBe("x = 1⟨U+202E⟩ # ⟨U+200B⟩");
    expect(visibleHiddenChars("\uFEFFa\u2066")).toBe("⟨U+FEFF⟩a⟨U+2066⟩");
    expect(code).toContain("\u202E");
  });
});
