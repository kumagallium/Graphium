import { describe, expect, it } from "vitest";
import { extractWikiSections } from "./section-extract";
import type { GraphiumDocument } from "../../lib/document-types";

function wikiDoc(blocks: any[]): GraphiumDocument {
  return {
    version: 2,
    title: "焼結の知見",
    pages: [{ id: "p1", title: "Main", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    wikiMeta: {
      kind: "claim",
      derivedFromNotes: [],
      derivedFromChats: [],
      generatedAt: "2026-01-01T00:00:00Z",
      generatedBy: { model: "m", version: "1.0.0" },
    },
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as GraphiumDocument;
}

const link = (text: string) => ({
  type: "link",
  href: "https://example.com/paper",
  content: [{ type: "text", text, styles: {} }],
});

const t = (text: string, styles: Record<string, unknown> = {}) => ({ type: "text", text, styles });

// BlockNote 0.47 からの表のセル
const cell = (...content: unknown[]) => ({ type: "tableCell", props: {}, content });

describe("extractWikiSections", () => {
  it("リンクは中身の文字にする（[object Object] にしない）", () => {
    const sections = extractWikiSections(
      "w1",
      wikiDoc([
        { id: "lead", type: "paragraph", content: [{ type: "text", text: "詳細は ", styles: {} }, link("原論文"), { type: "text", text: " を参照。", styles: {} }] },
        { id: "h", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "根拠", styles: {} }] },
        { id: "b", type: "paragraph", content: [link("Smith 2020")] },
      ]),
    );
    expect(sections).toEqual([
      { documentId: "w1", sectionId: "lead", text: "claim: 焼結の知見: 詳細は 原論文 を参照。" },
      { documentId: "w1", sectionId: "h", text: "claim: 焼結の知見 > 根拠: Smith 2020" },
    ]);
  });

  it("インライン数式は $…$ で残し、上付き・下付きはタグを入れない（索引のキーなので平文）", () => {
    const sections = extractWikiSections(
      "w1",
      wikiDoc([
        {
          id: "lead",
          type: "paragraph",
          content: [
            { type: "text", text: "10", styles: {} },
            { type: "text", text: "5", styles: { superscript: true } },
            { type: "text", text: " Pa で ", styles: {} },
            { type: "inlineMath", props: { latex: "\\Delta G < 0" } },
          ],
        },
      ]),
    );
    expect(sections.map((s) => s.text)).toEqual(["claim: 焼結の知見: 105 Pa で $\\Delta G < 0$"]);
  });

  it("表（セルが inline 配列の形）の中のリンクも文字にする", () => {
    const sections = extractWikiSections(
      "w1",
      wikiDoc([
        {
          id: "t",
          type: "table",
          content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "出典", styles: {} }], [link("DOI")]] }] },
        },
      ]),
    );
    expect(sections.map((s) => s.text)).toEqual(["claim: 焼結の知見: 出典 | DOI"]);
  });

  it("BlockNote 0.47 のセル（tableCell）の表も読み（リンクは中身の文字）、表の行は / で繋いでセクションの 1 行に収める", () => {
    const sections = extractWikiSections(
      "w1",
      wikiDoc([
        { id: "h", type: "heading", props: { level: 2 }, content: [t("条件")] },
        { id: "p1", type: "paragraph", content: [t("焼結条件は次のとおり。")] },
        {
          id: "tb",
          type: "table",
          content: {
            type: "tableContent",
            rows: [
              { cells: [cell(t("温度")), cell(t("時間")), cell(t("出典"))] },
              { cells: [cell(t("1200 ℃")), cell(t("2 h")), cell(link("Smith 2020"))] },
            ],
          },
        },
        { id: "p2", type: "paragraph", content: [t("緻密化した。")] },
      ]),
    );
    expect(sections.map((s) => s.text)).toEqual([
      "claim: 焼結の知見 > 条件: 焼結条件は次のとおり。 温度 | 時間 | 出典 / 1200 ℃ | 2 h | Smith 2020 緻密化した。",
    ]);
  });

  it("表だけのセクションも残す。空のセルしか無い行は出さず、セル内の改行は空白、上付きはタグなし", () => {
    const sections = extractWikiSections(
      "w1",
      wikiDoc([
        { id: "h", type: "heading", props: { level: 2 }, content: [t("測定値")] },
        {
          id: "tb",
          type: "table",
          content: {
            type: "tableContent",
            rows: [
              { cells: [cell(t("圧力")), cell(t("相"))] },
              { cells: [cell(), cell()] },
              { cells: [cell(t("10"), t("5", { superscript: true }), t(" Pa")), cell(t("α\n相"))] },
            ],
          },
        },
      ]),
    );
    expect(sections).toEqual([{ documentId: "w1", sectionId: "h", text: "claim: 焼結の知見 > 測定値: 圧力 | 相 / 105 Pa | α 相" }]);
  });
});

describe("長い題の文書", () => {
  it("節の前に付ける題は先頭 500 字まで", () => {
    const blocks = [
      { id: "lead", type: "paragraph", content: "前置き" },
      ...Array.from({ length: 3000 }, (_, i) => [
        { id: "h" + i, type: "heading", props: { level: 2 }, content: "見出し" },
        { id: "b" + i, type: "paragraph", content: "本文" },
      ]).flat(),
    ];
    const doc = wikiDoc(blocks);
    doc.title = "題".repeat(200_000);
    const t = performance.now();
    const sections = extractWikiSections("w", doc);
    const total = sections.reduce((n, s) => n + s.text.length, 0);
    expect(performance.now() - t).toBeLessThan(3_000);
    expect(sections).toHaveLength(3001);
    expect(sections[1].text).toBe(`claim: ${"題".repeat(500)} > 見出し: 本文`);
    expect(total).toBeLessThan(3001 * 600);
  });
});
