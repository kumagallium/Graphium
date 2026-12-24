import { describe, expect, it } from "vitest";
import type { LineBox } from "./page-lines";
import { rereadPixelAnswer, snapLineBoxes, type GrayImage } from "./snap-rows";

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

  it("表のあるページで、合っている答えを別の行へ動かさない（表の行は字が少なくても写真では長い）", () => {
    // 実際に 1 行ずれたページの行の高さ・左右の端と、AI の枠（少しずつずれている）を写した
    const rows: [number, number, number][] = [[0.129, 0.16, 0.32], [0.165, 0.16, 0.34], [0.194, 0.17, 0.6], [0.22, 0.16, 0.57], [0.247, 0.16, 0.57], [0.272, 0.16, 0.57], [0.296, 0.16, 0.56], [0.326, 0.15, 0.35], [0.35, 0.14, 0.31]];
    const text = ["## 発芽試験 7 日目", "各区 50 粒ずつ播種", "| 区 | 温度 | 発芽数 |", "| A | 15 | 31 |", "| B | 20 | 44 |", "| C | 25 | 47 |", "| D | 30 | 36 |", "25 ℃ が最もそろった", "D 区はカビが 3 粒"];
    const answered: [number, number, number][] = [[0.15, 0.18, 0.032], [0.15, 0.205, 0.028], [0.148, 0.574, 0.032], [0.148, 0.574, 0.032], [0.148, 0.574, 0.031], [0.148, 0.574, 0.03], [0.148, 0.574, 0.03], [0.148, 0.214, 0.029], [0.148, 0.182, 0.029]];
    const off = [0.004, 0.012, -0.012, -0.008, -0.008, -0.002, 0.006, 0.008, 0.014];
    const data = new Uint8Array(W * H).fill(220);
    for (const [y, l, r] of rows) for (let x = Math.round(l * W); x < r * W; x += 9) for (let dy = -5; dy <= 5; dy++) for (let dx = 0; dx < 2; dx++) data[(Math.round(y * H) + dy) * W + x + dx] = 60;
    const boxes = answered.map(([x, bw, bh], i): LineBox => [x, rows[i][0] + off[i] - bh / 2, bw, bh]);
    snapLineBoxes({ data, width: W, height: H }, text, boxes).forEach((b, i) => expect(Math.abs(b![1] + b![3] / 2 - rows[i][0])).toBeLessThan(0.012));
  });

  it("0〜1000 で聞いたのに写真の画素で答えたページは、画素として読み直す", () => {
    const { img, centers } = page(widths, 0);
    const photo = { width: 1500, height: 2000 };
    const right = centers.map((c, i) => boxAt(c, widths[i]));
    // 画素（1500 × 2000）の値を 1000 で割った答え: 横は 1.5 倍、縦は 2 倍の所を指す
    const asPixels = right.map((b): LineBox => [b![0] * 1.5, b![1] * 2, b![2] * 1.5, b![3] * 2]);
    expect(Math.abs(middle(asPixels[0]) - centers[0])).toBeGreaterThan(PITCH * 5);
    snapLineBoxes(img, lines, asPixels, photo).forEach((b, i) => expect(Math.abs(middle(b) - centers[i])).toBeLessThan(PITCH / 2));
    // 合っている答えは読み直さない。写真の大きさを渡さなければ何もしない
    snapLineBoxes(img, lines, right, photo).forEach((b, i) => expect(Math.abs(middle(b) - centers[i])).toBeLessThan(PITCH / 2));
    expect(Math.abs(middle(snapLineBoxes(img, lines, asPixels)[0]) - centers[0])).toBeGreaterThan(PITCH * 5);
    // 1000 画素に近い写真では区別できないので、そのまま
    expect(rereadPixelAnswer({ xs: new Int32Array(0), ys: new Int32Array(0) }, W, H, asPixels, { width: 1000, height: 1050 })).toBe(asPixels);
  });

  it("画素の答えの枠が、たまたま別の行の字に乗っていても読み直す（半分までなら）", () => {
    const photo = { width: 1500, height: 2000 };
    // 正しい枠 7 つ（ページの上半分・幅は狭い）と、その中の字
    const right: NonNullable<LineBox>[] = Array.from({ length: 7 }, (_, i) => [0.1, 0.05 + i * 0.05, 0.04, 0.03]);
    const asPixels = right.map((b): LineBox => [b[0] * 1.5, b[1] * 2, b[2] * 1.5, b[3] * 2]);
    const dots = (boxes: LineBox[]) =>
      boxes.flatMap((b) => Array.from({ length: 20 }, (_, k) => [Math.round((b![0] + (b![2] * (k + 1)) / 22) * 1000), Math.round((b![1] + b![3] / 2) * 1000)]));
    const ink = (extra: LineBox[]) => {
      const p = [...dots(right), ...dots(extra)];
      return { xs: Int32Array.from(p.map((q) => q[0])), ys: Int32Array.from(p.map((q) => q[1])) };
    };
    // 画素でない読み方の枠 7 つのうち 3 つに、別の字が入っている → 読み直す
    expect(rereadPixelAnswer(ink(asPixels.slice(4)), 1000, 1000, asPixels, photo)[0]![1]).toBeCloseTo(right[0][1]);
    // 5 つに入っているなら、頼んだ単位の答えと見て、そのまま
    expect(rereadPixelAnswer(ink(asPixels.slice(2)), 1000, 1000, asPixels, photo)).toBe(asPixels);
  });
});
