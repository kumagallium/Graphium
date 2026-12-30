import { describe, it, expect } from "vitest";
import {
  buildVoiceRoutingSystemPrompt,
  isVoiceRoutingInputTooLarge,
  parseVoiceRoutingOutput,
  sanitizeVoiceRoutingSteps,
} from "./voice-routing.js";

const utts = [
  { id: "a", text: "ステップ3 室温は26度" },
  { id: "b", text: "次へ" },
  { id: "c", text: "焼成のところに色が変わった" },
];

describe("sanitizeVoiceRoutingSteps", () => {
  it("連番でない・空・配列でないは null", () => {
    expect(sanitizeVoiceRoutingSteps(null)).toBeNull();
    expect(sanitizeVoiceRoutingSteps([])).toBeNull();
    expect(sanitizeVoiceRoutingSteps([{ n: 2, title: "x" }])).toBeNull();
    expect(sanitizeVoiceRoutingSteps([{ n: 1, title: 1 }])).toBeNull();
  });
  it("題の制御文字を空白にして切る", () => {
    const r = sanitizeVoiceRoutingSteps([{ n: 1, title: "a\nb" }, { n: 2, title: "あ".repeat(300) }]);
    expect(r?.[0].title).toBe("a b");
    expect([...(r?.[1].title ?? "")]).toHaveLength(200);
  });
  it("ステップが多くても断らず、全部の番号と題を残す", () => {
    const r = sanitizeVoiceRoutingSteps(Array.from({ length: 1000 }, (_, i) => ({ n: i + 1, title: `工程 ${i + 1}` })));
    expect(r).toHaveLength(1000);
    expect(r?.[999]).toEqual({ n: 1000, title: "工程 1000" });
  });
  it("題の合計が上限を超えるときだけ、題を短くして収める", () => {
    const long = (n: number) => sanitizeVoiceRoutingSteps(Array.from({ length: n }, (_, i) => ({ n: i + 1, title: "あ".repeat(200) })));
    expect(long(200)?.every((s) => s.title.length === 200)).toBe(true);
    const r = long(400);
    expect(r).toHaveLength(400);
    expect(r?.every((s) => s.title.length === 100)).toBe(true);
  });
});

describe("buildVoiceRoutingSystemPrompt", () => {
  it("ステップ一覧と開始位置と出力言語を含む", () => {
    const p = buildVoiceRoutingSystemPrompt("ja", [{ n: 1, title: "混合" }, { n: 2, title: "焼成" }], 2);
    expect(p).toContain("2. 焼成");
    expect(p).toContain("starts at step 2");
    expect(p).toContain("Japanese");
  });
});

describe("isVoiceRoutingInputTooLarge", () => {
  it("発話数・字数で判定", () => {
    const mk = (n: number, text: string) =>
      Array.from({ length: n }, (_, i) => ({ id: `${i}`, track: null, startMs: 0, text }));
    expect(isVoiceRoutingInputTooLarge(mk(10, "あ"))).toBe(false);
    expect(isVoiceRoutingInputTooLarge(mk(301, "あ"))).toBe(true);
    expect(isVoiceRoutingInputTooLarge(mk(1, "あ".repeat(13_000)))).toBe(true);
  });
});

describe("parseVoiceRoutingOutput", () => {
  it("正常: id を元に戻し currentStep を読む", () => {
    const raw = JSON.stringify({
      entries: [
        { id: "u1", kind: "memo", step: 3, memo: "室温は26度" },
        { id: "u2", kind: "skip", step: null, memo: "" },
        { id: "u3", kind: "memo", step: 4, memo: "色が変わった" },
      ],
      currentStep: 4,
    });
    const r = parseVoiceRoutingOutput(raw, utts, 5, 3);
    expect(r?.entries.map((e) => [e.id, e.kind, e.step])).toEqual([
      ["a", "memo", 3],
      ["b", "skip", null],
      ["c", "memo", 4],
    ]);
    expect(r?.currentStep).toBe(4);
  });
  it("読めない出力は null、壊れた JSON は修復して読む", () => {
    expect(parseVoiceRoutingOutput("no json", utts, 5, 1)).toBeNull();
    const r = parseVoiceRoutingOutput('{"entries":[{"id":"u1","kind":"memo","step":2,"memo":"x"},', utts, 5, 1);
    expect(r?.entries[0].step).toBe(2);
  });
  it("範囲外・整数でない step は null、kind は skip 以外 memo", () => {
    const raw = JSON.stringify({
      entries: [
        { id: "u1", kind: "weird", step: 9, memo: "x" },
        { id: "u2", kind: "memo", step: 1.5, memo: "y" },
        { id: "u3", kind: "memo", step: 0, memo: "z" },
      ],
    });
    const r = parseVoiceRoutingOutput(raw, utts, 5, 1);
    expect(r?.entries.map((e) => [e.kind, e.step])).toEqual([["memo", null], ["memo", null], ["memo", null]]);
  });
  it("欠けた発話と空の memo は元の文で補う", () => {
    const raw = JSON.stringify({
      entries: [{ id: "u1", kind: "memo", step: 2, memo: "" }, { id: "u3", kind: "memo", step: 2, memo: "c" }],
    });
    const r = parseVoiceRoutingOutput(raw, utts, 5, 1);
    expect(r?.entries[0]).toEqual({ id: "a", kind: "memo", step: 2, memo: "ステップ3 室温は26度" });
    expect(r?.entries[1]).toEqual({ id: "b", kind: "memo", step: null, memo: "次へ" });
    expect(r?.entries[2].memo).toBe("c");
  });
  it("重複 id は最初だけ・知らない id は捨てる", () => {
    const raw = JSON.stringify({
      entries: [
        { id: "u1", kind: "memo", step: 1, memo: "first" },
        { id: "u1", kind: "memo", step: 2, memo: "second" },
        { id: "zzz", kind: "memo", step: 2, memo: "x" },
      ],
    });
    const r = parseVoiceRoutingOutput(raw, utts, 5, 1);
    expect(r?.entries).toHaveLength(3);
    expect(r?.entries[0].memo).toBe("first");
  });
  it("currentStep: 範囲外・欠けなら最後の数値 step、無ければ startStep", () => {
    const withStep = JSON.stringify({
      entries: [{ id: "u1", kind: "memo", step: 2, memo: "x" }, { id: "u2", kind: "skip", step: 4, memo: "" }],
      currentStep: 99,
    });
    expect(parseVoiceRoutingOutput(withStep, utts, 5, 1)?.currentStep).toBe(2);
    const none = JSON.stringify({ entries: [] });
    expect(parseVoiceRoutingOutput(none, utts, 5, 3)?.currentStep).toBe(3);
  });
});
