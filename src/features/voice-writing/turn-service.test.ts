import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../lib/platform", () => ({ apiBase: () => "/api", isTauri: () => true }));
vi.mock("../settings/store", () => ({ getMeetingAiLLMModel: () => undefined, getMeetingAiModelName: () => "m-x" }));

import { requestVoiceTurn, VoiceTurnError } from "./turn-service";
import { MAX_VOICE_TURN_RECENT } from "./turn-types";

const base = { utterance: "今の2行を箇条書きに", steps: ["混合"], vocabulary: "", language: "ja" as const };
const ok = (result: unknown) => new Response(JSON.stringify({ result, model: "m" }), { status: 200 });
const recent = [{ id: "a", text: "混ぜた" }, { id: "b", text: "焼いた" }];

describe("requestVoiceTurn", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("正常な edit を返し、モデル名と recent を送る", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(ok({ type: "edit", action: "bullets", targets: ["a", "b"] }));
    const r = await requestVoiceTurn({ ...base, recent });
    expect(r).toEqual({ type: "edit", action: "bullets", targets: ["a", "b"] });
    expect(f.mock.calls[0][0]).toBe("/api/meeting/voice-turn");
    const sent = JSON.parse(f.mock.calls[0][1]!.body as string);
    expect(sent.model).toBe("m-x");
    expect(sent.recent).toHaveLength(2);
  });
  it("ask を返す", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(ok({ type: "ask" }));
    expect(await requestVoiceTurn({ ...base, recent })).toEqual({ type: "ask" });
  });

  it("recent は新しい側だけ送る", async () => {
    const many = Array.from({ length: MAX_VOICE_TURN_RECENT + 3 }, (_, i) => ({ id: `p${i}`, text: "x" }));
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(ok({ type: "text", text: "あ" }));
    await requestVoiceTurn({ ...base, recent: many });
    const sent = JSON.parse(f.mock.calls[0][1]!.body as string).recent;
    expect(sent).toHaveLength(MAX_VOICE_TURN_RECENT);
    expect(sent[sent.length - 1].id).toBe(`p${many.length - 1}`);
  });
  it("渡していない id の targets・形のおかしい result は例外", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(ok({ type: "edit", action: "bullets", targets: ["zzz"] }));
    await expect(requestVoiceTurn({ ...base, recent })).rejects.toBeInstanceOf(VoiceTurnError);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(ok({ type: "weird" }));
    await expect(requestVoiceTurn({ ...base, recent })).rejects.toBeInstanceOf(VoiceTurnError);
  });
  it("4xx は code を持つ例外・ネットワーク失敗も例外", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "no model", code: "NO_MODEL_REGISTERED" }), { status: 400 }),
    );
    await expect(requestVoiceTurn({ ...base, recent })).rejects.toMatchObject({ code: "NO_MODEL_REGISTERED", status: 400 });
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fail"));
    await expect(requestVoiceTurn({ ...base, recent })).rejects.toBeInstanceOf(VoiceTurnError);
  });
  it("cue は検証して返す。goto の範囲外・知らない cue は例外", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(ok({ type: "cue", cue: "next" }));
    expect(await requestVoiceTurn({ ...base, recent })).toEqual({ type: "cue", cue: "next" });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(ok({ type: "cue", cue: "goto", step: 1 }));
    expect(await requestVoiceTurn({ ...base, recent })).toEqual({ type: "cue", cue: "goto", step: 1 });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(ok({ type: "cue", cue: "goto", step: 2 }));
    await expect(requestVoiceTurn({ ...base, recent })).rejects.toBeInstanceOf(VoiceTurnError);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(ok({ type: "cue", cue: "jump" }));
    await expect(requestVoiceTurn({ ...base, recent })).rejects.toBeInstanceOf(VoiceTurnError);
  });
});
