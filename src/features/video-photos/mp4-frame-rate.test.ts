import { describe, expect, it } from "vitest";
import { readFrameRate } from "./mp4-frame-rate";

const u32 = (...n: number[]) => n.flatMap((v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
const box = (type: string, ...body: number[][]) => {
  const b = body.flat();
  return [...u32(b.length + 8), ...[...type].map((c) => c.charCodeAt(0)), ...b];
};
const track = (kind: string, timescale: number, runs: [number, number][]) =>
  box("trak", box("mdia",
    box("mdhd", u32(0, 0, 0, timescale, 0, 0)),
    box("hdlr", u32(0, 0), [...kind].map((c) => c.charCodeAt(0))),
    box("minf", box("stbl", box("stts", u32(0, runs.length), ...runs.map((r) => u32(...r)))))));
const file = (...tracks: number[][]) =>
  new Blob([new Uint8Array([...box("ftyp", u32(0)), ...box("mdat", new Array(500).fill(7)), ...box("moov", ...tracks)])]);

describe("readFrameRate", () => {
  it("音声の並びに惑わされず、映像のコマ数を読む", async () => {
    expect(await readFrameRate(file(track("soun", 44100, [[1000, 1024]]), track("vide", 600, [[300, 20]])))).toBeCloseTo(30);
  });
  it("スローモーション（240 fps）", async () => {
    expect(await readFrameRate(file(track("vide", 2400, [[100, 10], [50, 10]])))).toBeCloseTo(240);
  });
  it("MP4 でないもの・壊れたものは null", async () => {
    expect(await readFrameRate(new Blob([new Uint8Array(200).fill(9)]))).toBeNull();
    expect(await readFrameRate(new Blob([]))).toBeNull();
    expect(await readFrameRate(file())).toBeNull();
  });
});
