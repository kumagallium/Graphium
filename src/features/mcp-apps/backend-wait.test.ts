import { describe, expect, it } from "vitest";
import { decideBackendAction as d, webRetryDelayMs } from "./backend-wait";

describe("decideBackendAction", () => {
  it("デスクトップ: 出す前は起動中なら待ち、ready か failed なら進む", () => {
    expect(d({ desktop: true, sidecar: "idle", phase: "before", attempt: 0 })).toBe("wait");
    expect(d({ desktop: true, sidecar: "starting", phase: "before", attempt: 0 })).toBe("wait");
    expect(d({ desktop: true, sidecar: "ready", phase: "before", attempt: 0 })).toBe("go");
    expect(d({ desktop: true, sidecar: "failed", phase: "before", attempt: 0 })).toBe("go");
  });
  it("デスクトップ: 届かなかった・枠が止まったとき、起動中は待ち、ready で 1 回だけ読み直す", () => {
    for (const phase of ["unreachable", "frame-stalled"] as const) {
      expect(d({ desktop: true, sidecar: "starting", phase, attempt: 0 })).toBe("wait");
      expect(d({ desktop: true, sidecar: "ready", phase, attempt: 0 })).toBe("retry");
      expect(d({ desktop: true, sidecar: "ready", phase, attempt: 1 })).toBe("giveup");
      expect(d({ desktop: true, sidecar: "failed", phase, attempt: 0 })).toBe("giveup");
    }
  });
  it("Web: 出す前は進む。unreachable は 4 回まで取り直し、枠は諦める", () => {
    expect(d({ desktop: false, sidecar: "idle", phase: "before", attempt: 0 })).toBe("go");
    expect(d({ desktop: false, sidecar: "idle", phase: "unreachable", attempt: 3 })).toBe("retry");
    expect(d({ desktop: false, sidecar: "idle", phase: "unreachable", attempt: 4 })).toBe("giveup");
    expect(d({ desktop: false, sidecar: "idle", phase: "frame-stalled", attempt: 0 })).toBe("giveup");
  });
  it("Web の間隔は 1・2・4・8 秒", () => {
    expect([0, 1, 2, 3].map(webRetryDelayMs)).toEqual([1000, 2000, 4000, 8000]);
  });
});
