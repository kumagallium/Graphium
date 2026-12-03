import { beforeEach, describe, expect, it } from "vitest";
import {
  collectBlockIds,
  dropVoiceInput,
  logVoiceInput,
  markVoiceInputTidied,
  resetVoiceInputLog,
  restoreVoiceInputs,
  takeVoiceInputs,
} from "./voice-input-log";

const live = (blockId: string, spokenAt = "2026-12-03T01:00:00.000Z") => ({ blockId, spokenAt, via: "live" as const });

describe("voice-input-log", () => {
  beforeEach(() => resetVoiceInputLog());

  it("溜めて、保存で取り出すと空になる", () => {
    logVoiceInput("n1", live("a"));
    logVoiceInput("n1", live("b"));
    expect(takeVoiceInputs("n1", new Set(["a", "b"])).map((r) => r.blockId)).toEqual(["a", "b"]);
    expect(takeVoiceInputs("n1", new Set(["a", "b"]))).toEqual([]);
  });

  it("同じ blockId は上書き・ノートごとに別", () => {
    logVoiceInput("n1", live("a", "2026-12-03T01:00:00.000Z"));
    logVoiceInput("n1", live("a", "2026-12-03T02:00:00.000Z"));
    logVoiceInput("n2", live("a"));
    expect(takeVoiceInputs("n1", new Set(["a"]))).toEqual([live("a", "2026-12-03T02:00:00.000Z")]);
    expect(takeVoiceInputs("n2", new Set(["a"]))).toHaveLength(1);
  });

  it("tidied の印を付ける（記録が無ければ何も起きない）", () => {
    logVoiceInput("n1", live("a"));
    markVoiceInputTidied("n1", "a");
    markVoiceInputTidied("n1", "zzz");
    expect(takeVoiceInputs("n1", new Set(["a"]))[0].tidiedByAi).toBe(true);
  });

  it("取り消しで消した分は取り出されない", () => {
    logVoiceInput("n1", live("a"));
    logVoiceInput("n1", live("b"));
    dropVoiceInput("n1", "a");
    expect(takeVoiceInputs("n1", new Set(["a", "b"])).map((r) => r.blockId)).toEqual(["b"]);
  });

  it("文書に無い段落の分は捨てる（あとで文書に現れても出てこない）", () => {
    logVoiceInput("n1", live("a"));
    logVoiceInput("n1", live("gone"));
    expect(takeVoiceInputs("n1", new Set(["a"])).map((r) => r.blockId)).toEqual(["a"]);
    expect(takeVoiceInputs("n1", new Set(["gone"]))).toEqual([]);
  });

  it("保存の失敗で戻した分は、新しい記録があればそちらを優先する", () => {
    logVoiceInput("n1", live("a", "2026-12-03T01:00:00.000Z"));
    const taken = takeVoiceInputs("n1", new Set(["a"]));
    logVoiceInput("n1", live("b"));
    logVoiceInput("n1", live("a", "2026-12-03T03:00:00.000Z"));
    restoreVoiceInputs("n1", taken);
    const again = takeVoiceInputs("n1", new Set(["a", "b"]));
    expect(again.find((r) => r.blockId === "a")?.spokenAt).toBe("2026-12-03T03:00:00.000Z");
    expect(again).toHaveLength(2);
  });

  it("collectBlockIds は子まで集める", () => {
    const ids = collectBlockIds([{ id: "a", children: [{ id: "b", children: [{ id: "c" }] }] }, { id: "d" }]);
    expect([...ids].sort()).toEqual(["a", "b", "c", "d"]);
  });
});
