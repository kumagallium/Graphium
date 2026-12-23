import { describe, expect, it } from "vitest";
import type { LineBox } from "./page-lines";
import { snapLineBoxes, type GrayImage } from "./snap-rows";

const W = 1000;
const H = 1333;
const PITCH = 24;

/** 字に見立てた縦線を並べた行を描く。slope は右へ行くほど下がる割合 */
function page(widths: number[], slope: number, top = 300): { img: GrayImage; centers: number[] } {
  const data = new Uint8Array(W * H).fill(220);
  const centers = widths.map((n, i) => {
    for (let c = 0; c < n; c++) {
      const x = 200 + c * 9;
      const y = Math.round(top + i * PITCH + (x - W / 2) * slope);
      for (let dy = -5; dy <= 5; dy++) for (let dx = 0; dx < 2; dx++) data[(y + dy) * W + x + dx] = 60;
    }
    return top + i * PITCH + (200 + (n * 9) / 2 - W / 2) * slope;
  });
  return { img: { data, width: W, height: H }, centers };
}

const widths = Array.from({ length: 28 }, (_, i) => 14 + ((i * 7) % 23));
const lines = widths.map((n) => "a".repeat(n));
const boxAt = (cy: number, n: number): LineBox => [0.2, (cy - 9) / H, (n * 9) / W, 18 / H];
const middle = (b: LineBox) => (b![1] + b![3] / 2) * H;

describe("snapLineBoxes", () => {
  it("行の間隔を読み違えて下へ行くほどずれた答えを、傾いた写真でも正しい行へ戻す", () => {
    const { img, centers } = page(widths, -0.087);
    const drifted = centers.map((c, i) => boxAt(c + i * 5, widths[i]));
    expect(Math.abs(middle(drifted[27]) - centers[27])).toBeGreaterThan(PITCH * 4);
    snapLineBoxes(img, lines, drifted).forEach((b, i) => expect(Math.abs(middle(b) - centers[i])).toBeLessThan(PITCH / 2));
  });

  it("写真の傾きを枠に付ける。右上がりなら負、右下がりなら正", () => {
    for (const slope of [-0.087, 0, 0.05]) {
      const { img, centers } = page(widths, slope);
      snapLineBoxes(img, lines, centers.map((c, i) => boxAt(c, widths[i]))).forEach((b) => expect(Math.abs(b![4]! - slope)).toBeLessThan(0.015));
    }
  });

  it("行がまばらな列（日付の欄など）の枠を、行の間隔まで縦に伸ばさない", () => {
    // 左の欄に 3 行だけ、右に詰まった本文
    const { img, centers } = page(widths, 0);
    const dates = [320, 620, 920];
    for (const y of dates) for (let x = 20; x < 110; x += 9) for (let dy = -5; dy <= 5; dy++) for (let dx = 0; dx < 2; dx++) img.data[(y + dy) * W + x + dx] = 60;
    const dateBoxes = dates.map((y): LineBox => [0.02, (y - 9) / H, 0.09, 18 / H]);
    const out = snapLineBoxes(img, ["a".repeat(10), "a".repeat(10), "a".repeat(10), ...lines], [...dateBoxes, ...centers.map((c, i) => boxAt(c, widths[i]))]);
    out.slice(0, 3).forEach((b, i) => {
      expect(b![3] * H).toBeLessThan(PITCH * 2);
      expect(Math.abs(middle(b) - dates[i])).toBeLessThan(PITCH / 2);
    });
  });

  it("合っている答えは、隣の行へ動かさない", () => {
    const { img, centers } = page(widths, 0.03);
    const right = centers.map((c, i) => boxAt(c, widths[i]));
    snapLineBoxes(img, lines, right).forEach((b, i) => expect(Math.abs(middle(b) - centers[i])).toBeLessThan(PITCH / 2));
  });

  it("写真に無い行が 1 つ混ざっても、あとの行を巻き込まない", () => {
    const { img, centers } = page(widths, 0);
    const boxes = centers.map((c, i) => boxAt(c, widths[i]));
    boxes.splice(10, 0, boxAt(centers[10], 20));
    const out = snapLineBoxes(img, [...lines.slice(0, 10), "b".repeat(20), ...lines.slice(10)], boxes);
    out.slice(11).forEach((b, i) => expect(Math.abs(middle(b) - centers[i + 10])).toBeLessThan(PITCH / 2));
  });

  it("位置の無い行は無いまま、行の見えない写真では AI の答えのまま返す", () => {
    const { img, centers } = page(widths, 0);
    const boxes = centers.map((c, i) => (i === 3 ? null : boxAt(c, widths[i])));
    expect(snapLineBoxes(img, lines, boxes)[3]).toBeNull();
    const blank = { data: new Uint8Array(W * H).fill(220), width: W, height: H };
    expect(snapLineBoxes(blank, lines, boxes)).toEqual(boxes);
  });
});
