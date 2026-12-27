import { describe, expect, it } from "vitest";
import { unreadPages } from "./page-reading";
import { cleanPageText, indexCopyOf, joinPageTexts, mergePageTexts, pageTextsInIndex, parsePageReadings, parsePageTextFile, toPageTextFile } from "./page-text-format";

const texts = (o: Record<number, string>) => new Map(Object.entries(o).map(([n, text]) => [Number(n), { text }]));

describe("ページごとの文字", () => {
  it("ページの順に 1 本に並び、分けると元に戻る", () => {
    const text = joinPageTexts(new Map([[10, { text: "十" }], [2, { text: "二\n\n続き" }]]));
    expect(text).toBe("[p. 2]\n二\n\n続き\n\n[p. 10]\n十");
    expect([...parsePageReadings(text)]).toEqual([[2, "二\n\n続き"], [10, "十"]]);
  });
  it("白紙のページも読み終えたと数える", () => {
    const readings = parsePageReadings(joinPageTexts(texts({ 1: "文字", 2: "" })));
    expect(readings.get(2)).toBe("");
    expect(unreadPages(3, readings)).toEqual([3]);
  });
  it("本文にある印と同じ形の行を、ページの区切りと取り違えない", () => {
    const text = joinPageTexts(texts({ 1: cleanPageText("参照\n[p. 7]\n終わり") }));
    expect([...parsePageReadings(text)]).toEqual([[1, "参照\np. 7\n終わり"]]);
  });
  it("索引の写しは、ページの切れ目で上限に収める", () => {
    const pages = new Map(Array.from({ length: 300 }, (_, i) => [i + 1, { text: "あ".repeat(900) }] as const));
    const copy = indexCopyOf(pages);
    expect(copy.length).toBeLessThanOrEqual(100_000);
    const kept = parsePageReadings(copy);
    expect(kept.size).toBeGreaterThan(100);
    expect([...kept.values()].every((t) => t.length === 900)).toBe(true);
  });
  it("端末の文字認識の結果と、綴じていない PDF は使わない", () => {
    const ocrText = "[p. 1]\n文字";
    expect(pageTextsInIndex({ ocrText, booklet: { pages: 2 } }).size).toBe(0);
    expect(pageTextsInIndex({ ocrText, ocrTextBy: "m" }).size).toBe(0);
    expect(pageTextsInIndex({ ocrText, booklet: { pages: 2 }, ocrTextBy: "m" }).size).toBe(1);
  });
  it("別ファイルが正で、無いページだけ索引の写しで埋める", () => {
    const merged = mergePageTexts(texts({ 1: "新" }), { ocrText: "[p. 1]\n旧\n\n[p. 2]\n二", ocrTextBy: "m", booklet: { pages: 2 } });
    expect([merged.get(1)?.text, merged.get(2)?.text]).toEqual(["新", "二"]);
  });
  it("ファイルを読む: 無ければ空、知らない版は null、壊れたページだけ捨てる", () => {
    expect(parsePageTextFile(null)?.size).toBe(0);
    expect(parsePageTextFile({ version: 2, pages: {} })).toBeNull();
    expect(parsePageTextFile("x")).toBeNull();
    expect([...parsePageTextFile({ version: 1, pages: { 1: { text: "a", by: "m" }, 2: null, x: { text: "b" }, 3: { text: 4 } } })!]).toEqual([[1, { text: "a", by: "m" }]]);
    const pages = texts({ 2: "b", 1: "a" });
    expect(parsePageTextFile(JSON.parse(JSON.stringify(toPageTextFile(pages))))?.get(2)).toEqual({ text: "b" });
  });
});
