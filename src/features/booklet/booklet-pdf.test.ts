import { describe, expect, it } from "vitest";
import { buildBookletPdf, readBookletPdf, readJpegPage } from "./booklet-pdf";

/** 大きさの見出しだけを持つ、ごく小さい JPEG の形。中身に endstream などの紛らわしい語も混ぜる */
const jpeg = (width: number, height: number, seed: number, components = 3) => {
  const noise = [...`endstream endobj startxref ${seed}`].map((c) => c.charCodeAt(0));
  return new Blob([new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0, 4, seed, 0xc0,
    0xff, 0xc0, 0, 8 + components * 3, 8, height >> 8, height & 255, width >> 8, width & 255, components, ...Array(components * 3).fill(1),
    ...noise, 0xff, 0xd9,
  ])], { type: "image/jpeg" });
};
const bytes = async (b: Blob) => [...new Uint8Array(await b.arrayBuffer())];
const pages = (n: number, from = 0) => Promise.all(Array.from({ length: n }, (_, i) => readJpegPage(jpeg(800 + from + i, 600, from + i))));

describe("booklet-pdf", () => {
  it("作った PDF から、同じ写真を同じ順で取り出せる", async () => {
    const made = await pages(12);
    const read = await readBookletPdf(buildBookletPdf(made));
    expect(read.map((p) => [p.width, p.height])).toEqual(made.map((p) => [p.width, p.height]));
    for (const [i, p] of read.entries()) expect(await bytes(p.blob)).toEqual(await bytes(made[i].blob));
  });
  it("続きを足しても、前のページは 1 バイトも変わらない", async () => {
    const first = await pages(3);
    const once = await readBookletPdf(buildBookletPdf(first));
    const twice = await readBookletPdf(buildBookletPdf([...once, ...(await pages(2, 50))]));
    expect(twice).toHaveLength(5);
    for (const [i, p] of first.entries()) expect(await bytes(twice[i].blob)).toEqual(await bytes(p.blob));
  });
  it("目次の位置が、どの部品も正しい場所を指す", async () => {
    const s = new TextDecoder("latin1").decode(await buildBookletPdf(await pages(4)).arrayBuffer());
    const at = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)![1]);
    const rows = s.slice(at).match(/^\d{10} 00000 n $/gm)!;
    expect(rows).toHaveLength(14);
    rows.forEach((row, i) => expect(s.slice(Number(row.slice(0, 10))).startsWith(`${i + 1} 0 obj\n`)).toBe(true));
  });
  it("白黒の写真も入る。色が 4 つの JPEG は断る", async () => {
    const [gray] = await readBookletPdf(buildBookletPdf([await readJpegPage(jpeg(10, 20, 1, 1))]));
    expect(gray.gray).toBe(true);
    await expect(readJpegPage(jpeg(10, 20, 1, 4))).rejects.toThrow();
  });
  it("ほかの PDF・途中で切れた PDF は読まない", async () => {
    await expect(readBookletPdf(new Blob(["%PDF-1.7\n何か"]))).rejects.toThrow();
    const pdf = buildBookletPdf(await pages(2));
    await expect(readBookletPdf(pdf.slice(0, pdf.size - 40))).rejects.toThrow();
  });
});
