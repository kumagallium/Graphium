import { describe, it, expect } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { topicLeadOf } from "./topic-lead";

const text = (t: string) => ({ type: "text", text: t, styles: {} });
const cite = (t: string) => ({ type: "text", text: `@${t}`, styles: { textColor: "blue" } });
const h = (t: string) => ({ type: "heading", content: [text(t)], children: [] });
const p = (...content: unknown[]) => ({ type: "paragraph", content, children: [] });
const doc = (blocks: unknown[], kind = "topic") =>
  ({ title: "t", pages: [{ blocks }], wikiMeta: { kind } }) as unknown as GraphiumDocument;

describe("topicLeadOf", () => {
  it("定義の節の最初の文を返し、出典の @ は含めない", () => {
    const d = doc([p(text("前置き。")), h("定義"), p(text("糖が褐色になる反応である"), cite("試作 3"), text("。続き。")), h("要点")]);
    expect(topicLeadOf(d)).toBe("糖が褐色になる反応である。");
  });

  it("定義の節が無い・空のときは、本文の最初の文を返す", () => {
    expect(topicLeadOf(doc([h("要点"), p(text("一つ目。")), p(text("二つ目。"))]))).toBe("一つ目。");
    expect(topicLeadOf(doc([h("定義"), p(cite("試作 3"), text("。")), h("要点"), p(text("一つ目。"))]))).toBe("一つ目。");
  });

  it("小数点では切らない", () => {
    expect(topicLeadOf(doc([h("Definition"), p(text("A 3.5 mm pellet is pressed. Then it is fired."))]))).toBe(
      "A 3.5 mm pellet is pressed.",
    );
  });

  it("英語の略語では切らない", () => {
    for (const s of ["Shown in Fig. 3 of the paper.", "Oils, e.g. Butter and lard.", "Reported by Sato et al. In 2020 only.", "Salt, sugar, etc. are mixed."])
      expect(topicLeadOf(doc([p(text(`${s} Next one.`))]))).toBe(s);
  });

  it("上付き・下付きはタグでなく文字で出す", () => {
    const sub = { type: "text", text: "2", styles: { subscript: true } };
    const sup = { type: "text", text: "-3", styles: { superscript: true } };
    const subX = { type: "text", text: "x", styles: { subscript: true } };
    expect(topicLeadOf(doc([p(text("H"), sub, text("O は 10"), sup, text("、T"), subX, text("。"))]))).toBe("H₂O は 10⁻³、Tx。");
  });

  it("引用の後ろの注記と、URL そのもののリンクは含めない", () => {
    const note = { type: "text", text: "（AI が写した一節が資料に見つからない）", styles: { textColor: "gray" } };
    const url = { type: "link", href: "https://example.com/a", content: [text("https://example.com/a")] };
    expect(topicLeadOf(doc([p(text("層状の酸化物である"), cite("論文"), note, url, text("。"))]))).toBe("層状の酸化物である。");
  });

  it("文の終わりが無い長い本文は切る", () => {
    expect(topicLeadOf(doc([p(text("あ".repeat(500)))]))).toHaveLength(201);
  });

  it("文が無いページと、トピック以外は undefined", () => {
    expect(topicLeadOf(doc([h("定義")]))).toBeUndefined();
    expect(topicLeadOf(doc([p(text("本文。"))], "claim"))).toBeUndefined();
  });
});
