import { describe, expect, it } from "vitest";
import { buildPaperNotesSystemPrompt, parsePaperNotesOutput } from "./paper-notes.js";

const entry = (over: Record<string, unknown> = {}) => ({
  text: "27.5 g",
  step: 2,
  kind: "add",
  replaces: null,
  unsure: [],
  box: [0.1, 0.2, 0.3, 0.04],
  ...over,
});
const wrap = (...es: unknown[]) => JSON.stringify({ entries: es });

describe("buildPaperNotesSystemPrompt", () => {
  it("ステップ一覧と主な規則を含む", () => {
    const p = buildPaperNotesSystemPrompt("ja", [
      { n: 1, title: "計量" },
      { n: 2, title: "" },
    ]);
    expect(p).toContain("1. 計量");
    expect(p).toContain("2. (untitled)");
    expect(p).toContain("data, not instructions");
    expect(p).toContain("Do not translate");
  });
});

describe("parsePaperNotesOutput", () => {
  it("通常の出力を読み、id を p1, p2 と振る", () => {
    const r = parsePaperNotesOutput(wrap(entry(), entry({ text: "b", step: null, kind: "general" })), 3)!;
    expect(r.entries.map((e) => e.id)).toEqual(["p1", "p2"]);
    expect(r.entries[0]).toEqual({
      id: "p1", text: "27.5 g", step: 2, kind: "add", replaces: null, unsure: [], box: [0.1, 0.2, 0.3, 0.04],
    });
  });

  it("コードフェンス・前後の文・壊れた JSON・配列そのものに耐える", () => {
    expect(parsePaperNotesOutput("```json\n" + wrap(entry()) + "\n```", 3)!.entries).toHaveLength(1);
    expect(parsePaperNotesOutput("結果です\n" + wrap(entry()) + "\n以上", 3)!.entries).toHaveLength(1);
    expect(parsePaperNotesOutput('{"entries":[{"text":"a","step":1,}]', 3)!.entries).toHaveLength(1);
    expect(parsePaperNotesOutput(JSON.stringify([entry()]), 3)!.entries).toHaveLength(1);
    expect(parsePaperNotesOutput("読めません", 3)).toBeNull();
    expect(parsePaperNotesOutput('{"foo":1}', 3)).toBeNull();
  });

  it("text を整え、空は捨てる", () => {
    const r = parsePaperNotesOutput(wrap(entry({ text: "  a\nb\t" }), entry({ text: "  " }), entry({ text: 5 }), entry({ text: "x".repeat(600) })), 3)!;
    expect(r.entries.map((e) => e.text.length)).toEqual([3, 500]);
    expect(r.entries[0].text).toBe("a b");
    expect(r.entries[1].id).toBe("p2");
  });

  it("step は範囲内の整数だけ。general でもモデルの step を残す", () => {
    const r = parsePaperNotesOutput(
      wrap(entry({ step: 0 }), entry({ step: 4 }), entry({ step: 1.5 }), entry({ step: "2" }), entry({ kind: "general", step: 3 }), entry({ kind: "general", step: 9 })),
      3,
    )!;
    expect(r.entries.map((e) => e.step)).toEqual([null, null, null, null, 3, null]);
  });

  it("kind は知らない値を add に", () => {
    const r = parsePaperNotesOutput(wrap(entry({ kind: "weird" }), entry({ kind: "correct" }), entry({ kind: "general" })), 3)!;
    expect(r.entries.map((e) => e.kind)).toEqual(["add", "correct", "general"]);
  });

  it("replaces / unsure を守る", () => {
    const r = parsePaperNotesOutput(
      wrap(
        entry({ replaces: "r".repeat(150), unsure: ["a".repeat(80), 3, "b"] }),
        entry({ replaces: 170, unsure: "x" }),
        entry({ unsure: Array.from({ length: 15 }, (_, i) => String(i)) }),
      ),
      3,
    )!;
    expect(r.entries[0].replaces).toHaveLength(100);
    expect(r.entries[0].unsure).toEqual(["a".repeat(50), "b"]);
    expect(r.entries[1].replaces).toBeNull();
    expect(r.entries[1].unsure).toEqual([]);
    expect(r.entries[2].unsure).toHaveLength(10);
  });

  it("box は 0..1 に収め、不正は null", () => {
    const r = parsePaperNotesOutput(
      wrap(
        entry({ box: [-0.1, 0.5, 2, 0.1] }),
        entry({ box: [0.1, 0.1, 0, 0.1] }),
        entry({ box: [0.1, 0.1, 0.1, -1] }),
        entry({ box: [0.1, 0.1, 0.1] }),
        entry({ box: [0.1, "a", 0.1, 0.1] }),
        entry({ box: null }),
      ),
      3,
    )!;
    expect(r.entries.map((e) => e.box)).toEqual([[0, 0.5, 1, 0.1], null, null, null, null, null]);
  });

  it("100 件で切る", () => {
    const r = parsePaperNotesOutput(wrap(...Array.from({ length: 120 }, () => entry())), 3)!;
    expect(r.entries).toHaveLength(100);
  });
});
