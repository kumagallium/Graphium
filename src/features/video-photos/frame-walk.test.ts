import { describe, expect, it } from "vitest";
import { walkFrames } from "./frame-walk";

const px = (v: number) => new Uint8ClampedArray([v, v, v, 255]);

/** truth: 本当の絵。stuck: 何回目に開いた動画が、どのコマから古い絵を出し続けるか（until で自然に直る） */
async function walk(truth: number[], stuck: { from: number; until?: number }[] = []) {
  let opened = 0;
  const seen: number[] = [];
  const order: number[] = [];
  await walkFrames({
    count: truth.length,
    read: async (n) => {
      const s = stuck[opened];
      return px(truth[s && n >= s.from && n < (s.until ?? Infinity) ? s.from - 1 : n]);
    },
    reopen: async () => { opened++; },
    visit: (p, n) => { seen.push(p[0]); order.push(n); },
  });
  return { seen, order, opened };
}

const moving = Array.from({ length: 40 }, (_, i) => i + 1);
const inOrder = moving.map((_, i) => i);

describe("walkFrames", () => {
  it("ふつうの動画は、開き直さずに全部のコマを順に見る", async () => {
    const r = await walk(moving);
    expect(r.seen).toEqual(moving);
    expect(r.opened).toBe(0);
  });

  it("古い絵が出続けたら、開き直して止まった所から見直す", async () => {
    const r = await walk(moving, [{ from: 10 }]);
    expect(r.seen).toEqual(moving);
    expect(r.order).toEqual(inOrder);
  });

  it("最後の数コマだけ止まっても落とさない", async () => {
    expect((await walk(moving, [{ from: 38 }])).seen).toEqual(moving);
  });

  it("少しだけ止まって自然に直ったときも、その間を見直す", async () => {
    // 見直すときは直っている動画で読む
    let reads = 0;
    const seen: number[] = [];
    await walkFrames({
      count: 10,
      read: async (n) => px(++reads === 5 || reads === 6 ? 4 : n + 1),
      reopen: async () => {},
      visit: (p) => seen.push(p[0]),
    });
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("本当に止まっている動画（画面の録画など）も、何度も開き直さずに見終える", async () => {
    const still = [1, 2, ...Array(200).fill(3), 4];
    const r = await walk(still);
    expect(r.seen).toEqual(still);
    expect(r.opened).toBeLessThanOrEqual(7);
  });

  it("開き直しても進まなければ、見終えたことにせず失敗にする", async () => {
    // 開き直した直後の 1 コマだけ正しく、あとはまた古い絵に戻る動画
    let fresh = false;
    const read = async (n: number) => {
      const ok = n < 5 || fresh;
      fresh = false;
      return px(ok ? n : 4);
    };
    await expect(walkFrames({ count: 40, read, reopen: async () => { fresh = true; }, visit: () => {} })).rejects.toThrow("stuck");
  });
});
