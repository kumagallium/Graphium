import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../lib/platform", () => ({ apiBase: () => "/api", isTauri: () => true }));
vi.mock("../settings/store", () => ({ getMeetingAiLLMModel: () => undefined, getMeetingAiModelName: () => "" }));

import { routeVoiceRecord, VoiceRoutingTooLargeError } from "./routing-service";
import { CleanupMessageError } from "../meeting-recorder/cleanup-service";

const steps = [{ blockId: "b1", title: "混合" }, { blockId: "b2", title: "焼成" }];
const seg = (i: number, text = "あ") => ({ track: "mic" as const, startMs: i * 1000, text });
const okRes = (entries: unknown[], currentStep: number, model = "m1") =>
  new Response(JSON.stringify({ entries, currentStep, model }), { status: 200 });

describe("routeVoiceRecord", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("前の回の currentStep を次の回の startStep に渡して連結する", async () => {
    const f = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(okRes([{ id: "u0", kind: "memo", step: 2, memo: "A" }], 2))
      .mockResolvedValueOnce(okRes([{ id: "u120", kind: "skip", step: null, memo: "" }], 2, "m2"));
    const segments = Array.from({ length: 121 }, (_, i) => seg(i));
    const progress: Array<[number, number]> = [];
    const r = await routeVoiceRecord({ steps, segments, language: "ja", onProgress: (d, t) => progress.push([d, t]) });
    expect(f).toHaveBeenCalledTimes(2);
    expect(JSON.parse(f.mock.calls[0][1]!.body as string).startStep).toBe(1);
    expect(JSON.parse(f.mock.calls[1][1]!.body as string).startStep).toBe(2);
    expect(r.records.map((x) => [x.utteranceId, x.kind, x.step, x.memo, x.heard])).toEqual([
      ["u0", "memo", 2, "A", "あ"],
      ["u120", "skip", null, "", "あ"],
    ]);
    expect(r.model).toBe("m2");
    expect(progress).toEqual([[0, 2], [1, 2], [2, 2]]);
  });
  it("空の文は送らない", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(okRes([], 1));
    await routeVoiceRecord({ steps, segments: [seg(0, "  "), seg(1, "室温")], language: "ja" });
    const sent = JSON.parse(f.mock.calls[0][1]!.body as string).utterances;
    expect(sent).toEqual([{ id: "u1", track: "mic", startMs: 1000, text: "室温" }]);
  });
  it("413 は VoiceRoutingTooLargeError（利用者向けの文のまま出せる CleanupMessageError でもある）", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 413 }));
    const e = await routeVoiceRecord({ steps, segments: [seg(0)], language: "ja" }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(VoiceRoutingTooLargeError);
    expect(e).toBeInstanceOf(CleanupMessageError);
  });
  it("1 回でも失敗したら全体が失敗（413・502）", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 413 }));
    await expect(routeVoiceRecord({ steps, segments: [seg(0)], language: "ja" })).rejects.toBeInstanceOf(CleanupMessageError);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 502 }));
    await expect(routeVoiceRecord({ steps, segments: [seg(0)], language: "ja" })).rejects.toBeInstanceOf(CleanupMessageError);
  });
});

describe("routeVoiceRecord（ステップの無いノート）", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("AI を呼ばず、聞き取ったままの文を本文の最後へ入れる形で並べる", async () => {
    const f = vi.spyOn(globalThis, "fetch");
    const r = await routeVoiceRecord({ steps: [], segments: [seg(0, " 一つ目 "), seg(1, "  "), seg(2, "二つ目")], language: "ja" });
    expect(f).not.toHaveBeenCalled();
    expect(r.records.map((x) => [x.step, x.memo, x.kind])).toEqual([
      [0, "一つ目", "memo"],
      [0, "二つ目", "memo"],
    ]);
  });
});
