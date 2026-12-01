import { describe, expect, it } from "vitest";
import { placeNodeCard } from "./graph-node-card-position";

const card = { width: 240, height: 100 };
const box = { width: 800, height: 600 };

describe("placeNodeCard", () => {
  it("収まるときはノードの右下", () => {
    expect(placeNodeCard({ x: 100, y: 100 }, card, box)).toEqual({ left: 114, top: 114 });
  });
  it("右にはみ出すときは左へ寄せる", () => {
    const p = placeNodeCard({ x: 700, y: 100 }, card, box);
    expect(p.left).toBe(700 - 14 - 240);
    expect(p.top).toBe(114);
  });
  it("下にはみ出すときは上へ寄せる", () => {
    const p = placeNodeCard({ x: 100, y: 550 }, card, box);
    expect(p.top).toBe(550 - 14 - 100);
    expect(p.left).toBe(114);
  });
  it("右下の隅では左上へ寄せる", () => {
    expect(placeNodeCard({ x: 790, y: 590 }, card, box)).toEqual({ left: 790 - 14 - 240, top: 590 - 14 - 100 });
  });
  it("左上の端でも、カードは余白の内側に収まる", () => {
    const p = placeNodeCard({ x: -50, y: -50 }, card, box);
    expect(p.left).toBeGreaterThanOrEqual(8);
    expect(p.top).toBeGreaterThanOrEqual(8);
  });
  it("コンテナより大きいときは左上を揃える", () => {
    expect(placeNodeCard({ x: 10, y: 10 }, card, { width: 100, height: 50 })).toEqual({ left: 8, top: 8 });
  });
});
