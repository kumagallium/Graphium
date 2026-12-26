import { describe, expect, it } from "vitest";
import { mergePageReading, parsePageReadings, readingsOf, unreadPages } from "./page-reading";
import type { MediaIndexEntry } from "../asset-browser/media-index";

describe("ページごとの読み", () => {
  it("読んだ順に関係なくページの順に並び、取り出すと元に戻る", () => {
    const text = mergePageReading(mergePageReading("", 10, "十"), 2, "二\n\n続き");
    expect(text).toBe("[p. 2]\n二\n\n続き\n\n[p. 10]\n十");
    expect([...parsePageReadings(text)]).toEqual([[2, "二\n\n続き"], [10, "十"]]);
  });
  it("同じページは置き換える", () => {
    expect(mergePageReading("[p. 1]\n古い", 1, "新しい")).toBe("[p. 1]\n新しい");
  });
  it("白紙のページも読み終えたと数える", () => {
    const readings = parsePageReadings(mergePageReading("[p. 1]\n文字", 2, ""));
    expect(readings.get(2)).toBe("");
    expect(unreadPages(3, readings)).toEqual([3]);
  });
  it("本文にある印と同じ形の行を、ページの区切りと取り違えない", () => {
    const text = mergePageReading("", 1, "参照\n[p. 7]\n終わり");
    expect([...parsePageReadings(text)]).toEqual([[1, "参照\np. 7\n終わり"]]);
  });
  it("端末の文字認識の結果と、綴じていない PDF は使わない", () => {
    const base = { ocrText: "[p. 1]\n文字" } as MediaIndexEntry;
    expect(readingsOf({ ...base, booklet: { pages: 2 } }).size).toBe(0);
    expect(readingsOf({ ...base, ocrTextBy: "m" }).size).toBe(0);
    expect(readingsOf({ ...base, booklet: { pages: 2 }, ocrTextBy: "m" }).size).toBe(1);
  });
});
