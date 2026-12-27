import { describe, it, expect } from "vitest";
import { materialKindLabel } from "./material-kind-label";

describe("materialKindLabel", () => {
  it("長い MIME 型は短い種類の名前にする", () => {
    const mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    expect(materialKindLabel({ name: "測定", mimeType })).toBe("XLSX");
    expect(materialKindLabel({ name: "a.png", mimeType: "image/png" })).toBe("PNG");
  });

  it("表に無い型は、拡張子、次に MIME 型の後ろ側。どちらも無ければ空", () => {
    expect(materialKindLabel({ name: "run.dat", mimeType: "application/octet-stream" })).toBe("DAT");
    expect(materialKindLabel({ name: "SEM 1.5um", mimeType: "image/png" })).toBe("PNG");
    expect(materialKindLabel({ name: "x", mimeType: "application/octet-stream" })).toBe("");
  });

  it("原型の名前や文字でない値が来ても、文字を返す", () => {
    for (const mimeType of ["__proto__", "__PROTO__;x", "constructor", "toString", "hasOwnProperty"]) {
      expect(materialKindLabel({ name: "a.txt", mimeType }), mimeType).toBe("TXT");
      expect(materialKindLabel({ name: "a", mimeType }), mimeType).toBe("");
    }
    const odd = { name: 5, mimeType: { a: 1 } } as unknown as { name?: string; mimeType?: string };
    expect(materialKindLabel(odd)).toBe("");
  });
});
