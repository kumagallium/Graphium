import { describe, expect, it } from "vitest";
import { panelHostEnvOf, panelPlatformOf } from "./panel-host-env";

describe("panelPlatformOf", () => {
  it("ブラウザは web、Tauri は desktop、同じプロセスのバックエンドがある Tauri（iOS）は mobile", () => {
    expect(panelPlatformOf({ tauri: false, inProcess: false })).toBe("web");
    expect(panelPlatformOf({ tauri: true, inProcess: false })).toBe("desktop");
    expect(panelPlatformOf({ tauri: true, inProcess: true })).toBe("mobile");
  });
});

describe("panelHostEnvOf", () => {
  const base = { tauri: false, inProcess: false, coarsePointer: false, maxTouchPoints: 0, hover: true };
  it("マウスの端末は touch なし・hover あり", () => {
    expect(panelHostEnvOf({ ...base, timeZone: "Asia/Tokyo" })).toEqual({
      platform: "web",
      deviceCapabilities: { touch: false, hover: true },
      timeZone: "Asia/Tokyo",
    });
  });
  it("粗いポインタか接触点があれば touch あり", () => {
    expect(panelHostEnvOf({ ...base, coarsePointer: true }).deviceCapabilities.touch).toBe(true);
    expect(panelHostEnvOf({ ...base, maxTouchPoints: 5 }).deviceCapabilities.touch).toBe(true);
  });
  it("タイムゾーンが無ければ渡さない", () => {
    expect("timeZone" in panelHostEnvOf(base)).toBe(false);
  });
});
