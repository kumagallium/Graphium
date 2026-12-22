import { describe, expect, it } from "vitest";
import { declaredUnsupported, orderedFeatures } from "./panel-unsupported";

describe("declaredUnsupported", () => {
  it("permissions のキーの名前だけで拾う。clipboardWrite は数えない", () => {
    expect(declaredUnsupported({ permissions: { camera: {}, clipboardWrite: {}, geolocation: {} } })).toEqual(["camera", "geolocation"]);
  });
  it("frame_domains_declared が true のときだけ frames", () => {
    expect(declaredUnsupported({ frame_domains_declared: true })).toEqual(["frames"]);
    expect(declaredUnsupported({ frame_domains_declared: false })).toEqual([]);
  });
  it("宣言が無い・形が違うときは空", () => {
    expect(declaredUnsupported({})).toEqual([]);
    expect(declaredUnsupported({ permissions: ["camera"] })).toEqual([]);
    expect(declaredUnsupported({ permissions: "camera" })).toEqual([]);
  });
});

describe("orderedFeatures", () => {
  it("重複を除いて表示の並びにする", () => {
    expect(orderedFeatures(["pip", "camera", "pip", "sampling", "frames"])).toEqual(["camera", "frames", "pip", "sampling"]);
  });
});
