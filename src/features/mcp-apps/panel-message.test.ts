import { describe, expect, it } from "vitest";
import {
  CONTEXT_MAX_CHARS,
  INPUT_MAX_CHARS,
  MESSAGE_MAX_CHARS,
  composeIntoInput,
  contextTextFrom,
  extractText,
  formatContextNote,
  messageTextFrom,
  sanitizeText,
  withContext,
} from "./panel-message";

describe("panel-message", () => {
  it("text 部分だけをつなぐ（画像などは捨てる）", () => {
    expect(
      extractText([
        { type: "text", text: "a" },
        { type: "image", data: "xxx", mimeType: "image/png" },
        { type: "text", text: "b" },
      ]),
    ).toBe("a\nb");
    expect(extractText(undefined)).toBe("");
    expect(extractText([{ type: "text", text: 1 }])).toBe("");
  });

  it("制御文字を除き、改行とタブは残す", () => {
    expect(sanitizeText("a\u0000b\u001b[31mc\u0007\td\ne", 100)).toBe("ab[31mc\td\ne");
  });

  it("本文は 4,000 文字、文脈は 2,000 文字までに切る", () => {
    const long = [{ type: "text", text: "あ".repeat(5000) }];
    expect(Array.from(messageTextFrom(long)).length).toBe(MESSAGE_MAX_CHARS);
    expect(Array.from(contextTextFrom(long)).length).toBe(CONTEXT_MAX_CHARS);
  });

  it("サロゲートペアの途中で切らない", () => {
    expect(sanitizeText("😀😀😀", 2)).toBe("😀😀");
  });

  it("空の入力欄ならそのまま、空でなければ改行を挟んで足す", () => {
    expect(composeIntoInput("", "x")).toBe("x");
    expect(composeIntoInput("  \n", "x")).toBe("x");
    expect(composeIntoInput("前", "x")).toBe("前\nx");
  });

  it("入力欄の合計は 8,000 文字までに切る", () => {
    const out = composeIntoInput("あ".repeat(7990), "い".repeat(100));
    expect(Array.from(out).length).toBe(INPUT_MAX_CHARS);
  });

  it("見えない文字を除く（双方向制御・ゼロ幅・区切り・タグ・変体セレクタ）", () => {
    const invisibles = [
      "\u061C", "\u200E", "\u200F", "\u202A", "\u202B", "\u202C", "\u202D", "\u202E",
      "\u2066", "\u2067", "\u2068", "\u2069", "\u00AD", "\u180E", "\u200B", "\u200C", "\u200D",
      "\u2060", "\u2061", "\u2062", "\u2063", "\u2064", "\uFEFF", "\u2028", "\u2029",
      "\uFE00", "\uFE0F", "\u{E0000}", "\u{E0041}", "\u{E007F}", "\u{E0100}", "\u{E01EF}",
    ];
    for (const ch of invisibles) {
      expect(sanitizeText(`a${ch}b`, 100), `U+${ch.codePointAt(0)!.toString(16)}`).toBe("ab");
    }
    expect(sanitizeText("a\tb\nc", 100)).toBe("a\tb\nc");
  });

  it("文脈は見える 1 行にして本文の後ろに添える", () => {
    const note = formatContextNote("OH\n  pinned", (s) => `（パネルの状態: ${s}）`);
    expect(note).toBe("（パネルの状態: OH pinned）");
    expect(withContext("本文", note)).toBe("本文\n（パネルの状態: OH pinned）");
    expect(withContext("本文", "")).toBe("本文");
    expect(formatContextNote("  ", (s) => s)).toBe("");
  });
});
