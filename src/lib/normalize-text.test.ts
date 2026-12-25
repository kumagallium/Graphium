import { describe, expect, it } from "vitest";
import { clipText, normalizeNfc, normalizeNfkc } from "./normalize-text";

const ACUTE = "\u0301";
const DOT_BELOW = "\u0323";
const CGJ = "\u034F";

describe("normalizeNfkc / normalizeNfc", () => {
  it("ふつうの文は、素の normalize と同じ", () => {
    const samples = [
      "",
      "加水率 65 % の生地",
      "か\u3099き\u3099 の NFD",
      "ﾊﾞｹﾞｯﾄ ㎏ ⅔ ﬁ ＡＢＣ",
      "e" + ACUTE.repeat(30),
      "क्षि नि ที่ ệ 👩‍🔬",
      ACUTE.repeat(30) + "a" + ACUTE.repeat(30),
    ];
    for (const s of samples) {
      expect(normalizeNfkc(s), JSON.stringify(s)).toBe(s.normalize("NFKC"));
      expect(normalizeNfc(s), JSON.stringify(s)).toBe(s.normalize("NFC"));
    }
  });

  it("31 字以上続く結合文字は、30 字ごとに区切ってから並べ替える", () => {
    expect(normalizeNfkc("x" + ACUTE.repeat(31))).toBe("x" + ACUTE.repeat(30) + CGJ + ACUTE);
    expect(normalizeNfkc("ﾊ" + "ﾞ".repeat(31))).toContain(CGJ);
  });

  it("結合文字が何十万字続いても、すぐ終わる", () => {
    const long = "a" + (ACUTE + DOT_BELOW).repeat(250_000);
    const t = performance.now();
    const nfkc = normalizeNfkc(long);
    const nfc = normalizeNfc(long);
    expect(performance.now() - t).toBeLessThan(3_000);
    expect(nfkc.length).toBeGreaterThan(500_000);
    expect(nfc.length).toBe(nfkc.length);
  });
});

describe("clipText", () => {
  it("短い文はそのまま、長い文は先頭から切る", () => {
    expect(clipText("abc", 3)).toBe("abc");
    expect(clipText("abcd", 3)).toBe("abc");
  });

  it("2 つ組の文字の途中では切らない", () => {
    expect(clipText("ab🍞c", 3)).toBe("ab");
    expect(clipText("ab🍞c", 4)).toBe("ab🍞");
  });
});
