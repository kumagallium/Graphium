import { describe, it, expect } from "vitest";
import { revealViewport } from "./step-flow-reveal";

const viewport = { x: 0, y: 0, zoom: 1 };
const frame = { width: 400, height: 200 };
const box = (y: number) => ({ x: 50, y, width: 180, height: 50 });

describe("revealViewport — 表が開いたあと選んだ箱を見せる", () => {
  it("すでに見えていれば動かさない", () => {
    expect(revealViewport({ viewport, frame, target: box(20), next: [box(100)] })).toBeNull();
  });

  it("隠れた箱を、次の箱と一緒に見える位置へ寄せる", () => {
    // 次の箱の下端 350 を 192（= 200 - 余白 8）へ
    expect(revealViewport({ viewport, frame, target: box(220), next: [box(300)] })).toEqual({ x: 0, y: -158, zoom: 1 });
  });

  it("次の箱まで収まらなければ、選んだ箱を優先する", () => {
    expect(revealViewport({ viewport, frame, target: box(220), next: [box(900)] })).toEqual({ x: 0, y: -78, zoom: 1 });
  });

  it("上のボタン群の下に潜る箱は、その下まで下げる", () => {
    expect(revealViewport({ viewport, frame, target: box(20), next: [], topClearance: 56 })).toEqual({ x: 0, y: 36, zoom: 1 });
  });

  it("倍率を考えて寄せる（倍率は変えない）", () => {
    expect(revealViewport({ viewport: { x: 0, y: 0, zoom: 0.5 }, frame, target: box(500), next: [] })).toEqual({
      x: 0,
      y: -83,
      zoom: 0.5,
    });
  });
});
