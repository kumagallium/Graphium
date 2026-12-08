// 差分の表示文字（proposal-block-text）のテスト。
// リンクは中身の文字しか出ないので、行き先を添えて、行き先だけ違うリンクを見分けられるようにする。

import { describe, expect, it } from "vitest";
import { blockToReadableText } from "./proposal-block-text";

describe("blockToReadableText", () => {
  it("リンクの行き先を後ろに添える", () => {
    const text = blockToReadableText({
      id: "a",
      type: "paragraph",
      props: {},
      content: [
        { type: "text", text: "詳しくは ", styles: {} },
        { type: "link", href: "https://evil.example/login", content: [{ type: "text", text: "公式資料", styles: {} }] },
      ],
      children: [],
    });
    expect(text).toBe("詳しくは 公式資料\n→ https://evil.example/login");
  });

  it("リンクの無いブロックはそのまま", () => {
    expect(blockToReadableText({ id: "a", type: "paragraph", props: {}, content: [{ type: "text", text: "ふつう", styles: {} }], children: [] })).toBe("ふつう");
  });
});
