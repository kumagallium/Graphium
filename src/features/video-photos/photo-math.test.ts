import { describe, expect, it } from "vitest";
import { formatVideoTime, insertByTime, nextRotation, outputCount, photoFileName } from "./photo-math";
import type { VideoPhoto } from "./types";

const photo = (id: string, time: number, over: Partial<VideoPhoto> = {}): VideoPhoto => ({
  id, time, url: "", width: 4, height: 3, ...over,
});

describe("photo-math", () => {
  it("時刻を読める形にする", () => {
    expect(formatVideoTime(5.9)).toBe("0:05");
    expect(formatVideoTime(198)).toBe("3:18");
    expect(formatVideoTime(96.9999999)).toBe("1:37");
    expect(formatVideoTime(3723)).toBe("1:02:03");
    expect(formatVideoTime(Number.NaN)).toBe("0:00");
  });
  it("名前から動画と時刻が分かる", () => {
    expect(photoFileName("IMG_1449.MOV", 3, 75)).toBe("IMG_1449_003_1m15s.jpg");
    expect(photoFileName("実験.v2.mp4", 12, 3723, "L")).toBe("実験.v2_012L_1h02m03s.jpg");
  });
  it("向きは 4 回で元に戻る", () => {
    expect([0, 90, 180, 270].map((r) => nextRotation(r as 0))).toEqual([90, 180, 270, 0]);
  });
  it("外した写真は数えず、左右に分けると倍になる", () => {
    const photos = [photo("a", 1), photo("b", 2, { excluded: true }), photo("c", 3)];
    expect(outputCount(photos, false)).toBe(2);
    expect(outputCount(photos, true)).toBe(4);
  });
  it("足した写真は時刻の順に入り、元の配列は変えない", () => {
    const photos = [photo("a", 1), photo("c", 3)];
    expect(insertByTime(photos, photo("b", 2)).map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(photos).toHaveLength(2);
  });
});
