import { describe, expect, it } from "vitest";
import { decodeInkPayload, embedTextInPng, encodeInkPayload, extractTextFromPng, readInkFromPng } from "./png-ink";

// 1×1 の白い PNG（署名・IHDR・IDAT・IEND）
const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4//8/AwAI/AL+p5qgoAAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);
const strokes = [{ color: "#1f2328", width: 2.2, points: [{ x: 10, y: 20, p: 0.5 }, { x: 300.5, y: 40, p: 0.8 }] }];

describe("手書きの画像に線のデータをしまう", () => {
  it("しまって取り出すと、同じ線・高さ・縮尺が戻る。画像の前後は変えない", () => {
    const out = embedTextInPng(PNG, encodeInkPayload({ strokes, height: 560, zoom: 0.5 }));
    expect(out.length).toBeGreaterThan(PNG.length);
    // 署名と終わりの印（IEND）はそのまま
    expect(Array.from(out.subarray(0, 8))).toEqual(Array.from(PNG.subarray(0, 8)));
    expect(Array.from(out.subarray(out.length - 12))).toEqual(Array.from(PNG.subarray(PNG.length - 12)));
    const back = readInkFromPng(out);
    expect(back).toEqual({ strokes, height: 560, zoom: 0.5 });
  });

  it("日本語など ASCII でない文字も壊さない", () => {
    expect(extractTextFromPng(embedTextInPng(PNG, "手書き ✓"))).toBe("手書き ✓");
  });

  it("線のデータが無い画像・PNG でないものは null", () => {
    expect(readInkFromPng(PNG)).toBeNull();
    expect(readInkFromPng(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(embedTextInPng(new Uint8Array([1, 2, 3]), "x")).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("壊れた中身・線が 0 本のものは受け付けない", () => {
    expect(decodeInkPayload("not json")).toBeNull();
    expect(decodeInkPayload(JSON.stringify({ v: 2, s: "[]" }))).toBeNull();
    expect(decodeInkPayload(JSON.stringify({ v: 1, s: "[]", h: 300, z: 1 }))).toBeNull();
  });

  it("高さと縮尺は使える範囲に収める", () => {
    const text = JSON.stringify({ v: 1, s: JSON.parse(encodeInkPayload({ strokes, height: 300, zoom: 1 })).s, h: 99999, z: 9 });
    expect(decodeInkPayload(text)).toMatchObject({ height: 6000, zoom: 1 });
  });
});
