import { describe, expect, it } from "vitest";
import { encodeUriPart } from "./encode-uri";

describe("encodeUriPart", () => {
  it("壊れていない文字列は encodeURIComponent と同じ", () => {
    for (const text of ["", "note-1", "焼成 1000 ℃ / 2 回", "🍞と𠮷野", "a%b#c?d&e"]) {
      expect(encodeUriPart(text)).toBe(encodeURIComponent(text));
    }
  });

  it("片方だけ残った文字は U+FFFD にして、例外を投げない", () => {
    const [high, low] = ["🍞"[0], "🍞"[1]];
    for (const text of [high, low, `a${high}`, `${low}b`, `${low}${high}`, `${high}🍞${low}`]) {
      expect(() => encodeURIComponent(text)).toThrow(URIError);
    }
    expect(decodeURIComponent(encodeUriPart(`a${high}`))).toBe("a\uFFFD");
    expect(decodeURIComponent(encodeUriPart(`${high}🍞${low}`))).toBe("\uFFFD🍞\uFFFD");
  });

  it("文字列でない値も、encodeURIComponent と同じに扱う", () => {
    for (const value of [5, undefined, null, true, { a: 1 }] as unknown as string[]) {
      expect(encodeUriPart(value)).toBe(encodeURIComponent(value));
    }
  });
});
