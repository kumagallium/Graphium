import { describe, expect, it } from "vitest";
import { parseCleanupDoc, parseSummaryDoc } from "./artifacts";

describe("parseCleanupDoc", () => {
  it("正しい形を読み、壊れた段落と根拠は捨てる", () => {
    const doc = parseCleanupDoc(
      JSON.stringify({
        version: 1,
        createdAt: "t",
        model: "m",
        paragraphs: [
          { id: "c1", track: "system", startMs: 1000, text: "文", sources: [{ track: "system", startMs: 1000 }, { track: "x", startMs: 1 }] },
          { id: "c2", track: "system", startMs: 2000, text: "   " },
          { id: 3, track: "mic", startMs: 0, text: "id が数字" },
        ],
      }),
    );
    expect(doc?.paragraphs).toEqual([{ id: "c1", track: "system", startMs: 1000, text: "文", sources: [{ track: "system", startMs: 1000 }] }]);
  });
  it("版が違う・壊れた JSON・空は null", () => {
    expect(parseCleanupDoc(JSON.stringify({ version: 2, paragraphs: [] }))).toBeNull();
    expect(parseCleanupDoc("{")).toBeNull();
    expect(parseCleanupDoc(null)).toBeNull();
    expect(parseCleanupDoc(JSON.stringify({ version: 1, paragraphs: [] }))).toBeNull();
  });
});

describe("parseSummaryDoc", () => {
  it("項目を読み、担当・期限は TODO だけ", () => {
    const doc = parseSummaryDoc(
      JSON.stringify({
        version: 1,
        basedOn: "cleanup",
        decisions: [{ text: "決めた", owner: "無視", sources: [] }],
        todos: [{ text: "やる", owner: "A", due: "金曜", sources: [{ track: null, startMs: 5 }] }],
        issues: [],
      }),
    );
    expect(doc?.basedOn).toBe("cleanup");
    expect(doc?.decisions[0]).toEqual({ text: "決めた", sources: [] });
    expect(doc?.todos[0]).toEqual({ text: "やる", owner: "A", due: "金曜", sources: [{ track: null, startMs: 5 }] });
  });
  it("話題だけの要約も読める。points が 0 の話題・題なしは捨てる", () => {
    const doc = parseSummaryDoc(
      JSON.stringify({
        version: 1,
        overview: " 概要 ",
        topics: [
          { title: "話題", points: [{ text: "要点", sources: [{ track: "mic", startMs: 3 }] }, { text: "", sources: [] }] },
          { title: "空", points: [] },
          { title: "", points: [{ text: "x", sources: [] }] },
        ],
      }),
    );
    expect(doc?.overview).toBe("概要");
    expect(doc?.topics).toEqual([{ title: "話題", points: [{ text: "要点", sources: [{ track: "mic", startMs: 3 }] }] }]);
    expect(doc?.decisions).toEqual([]);
  });
  it("概要・話題の無い古い要約も読める（キーを付けない）", () => {
    const doc = parseSummaryDoc(JSON.stringify({ version: 1, decisions: [{ text: "A", sources: [] }] }));
    expect(doc).not.toBeNull();
    expect(doc).not.toHaveProperty("overview");
    expect(doc).not.toHaveProperty("topics");
  });
  it("概要だけでは null", () => {
    expect(parseSummaryDoc(JSON.stringify({ version: 1, overview: "概要", decisions: [], todos: [], issues: [] }))).toBeNull();
  });
  it("項目が無ければ null、basedOn が不明なら transcript", () => {
    expect(parseSummaryDoc(JSON.stringify({ version: 1, decisions: [], todos: [], issues: [] }))).toBeNull();
    expect(parseSummaryDoc(JSON.stringify({ version: 1, issues: [{ text: "x", sources: [] }] }))?.basedOn).toBe("transcript");
  });
});

describe("伏せて作ったか（masked）", () => {
  it("true のときだけ読み、それ以外は付けない", () => {
    const para = { id: "c1", track: null, startMs: 0, text: "x", sources: [] };
    expect(parseCleanupDoc(JSON.stringify({ version: 1, paragraphs: [para], masked: true }))?.masked).toBe(true);
    expect(parseCleanupDoc(JSON.stringify({ version: 1, paragraphs: [para], masked: "yes" }))).not.toHaveProperty("masked");
    const item = { text: "x", sources: [] };
    expect(parseSummaryDoc(JSON.stringify({ version: 1, decisions: [item], masked: true }))?.masked).toBe(true);
    expect(parseSummaryDoc(JSON.stringify({ version: 1, decisions: [item] }))).not.toHaveProperty("masked");
  });
});
