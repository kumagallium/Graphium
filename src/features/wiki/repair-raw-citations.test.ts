import { describe, it, expect } from "vitest";
import { repairRawTitleCitations } from "./repair-raw-citations";
import { migrateToLatest } from "../../lib/document-migration";

const TITLE = "[第三部] ループのボトルネックは、人間だ ｜稲見 昌彦";

/** v0.173.8 までに作られた、題に [ ] を含む資料を引く要約ページの形 */
function brokenSummary(extraText?: string): any {
  return {
    version: 6,
    title: "要約",
    source: "ai",
    wikiMeta: { kind: "summary" },
    pages: [
      {
        id: "p",
        title: "要約",
        blocks: [
          { id: "h1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "概要", styles: {} }], children: [] },
          {
            id: "b1",
            type: "paragraph",
            props: {},
            content: [{ type: "text", text: `考察する資料である[[${TITLE}]]。${extraText ?? ""}`, styles: {} }],
            children: [],
          },
          { id: "h2", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "References", styles: {} }], children: [] },
          {
            id: "r1",
            type: "bulletListItem",
            props: {},
            content: [{ type: "text", text: `@${TITLE}`, styles: { textColor: "blue" } }],
            children: [],
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [
          { id: "k1", sourceBlockId: "r1", targetBlockId: "", targetNoteId: "note-42", type: "reference", layer: "knowledge", createdBy: "ai" },
        ],
      },
    ],
  };
}

describe("repairRawTitleCitations", () => {
  it("生の [[題]] を References の資料への @リンクに戻し、リンク記録を足す", () => {
    const doc = brokenSummary();
    repairRawTitleCitations(doc);
    const para = doc.pages[0].blocks[1];
    expect(para.content).toEqual([
      { type: "text", text: "考察する資料である", styles: {} },
      { type: "text", text: `@${TITLE}`, styles: { textColor: "blue" } },
      { type: "text", text: "。", styles: {} },
    ]);
    const added = doc.pages[0].knowledgeLinks.filter((l: any) => l.sourceBlockId === "b1");
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ targetNoteId: "note-42", type: "reference", layer: "knowledge", createdBy: "ai" });
  });

  it("2 度目は何もしない（冪等）", () => {
    const doc = brokenSummary();
    repairRawTitleCitations(doc);
    const once = JSON.stringify(doc);
    repairRawTitleCitations(doc);
    expect(JSON.stringify(doc)).toBe(once);
  });

  it("References に無い題の引用と、一節の目印つきの引用", () => {
    const doc = brokenSummary(`別の資料[[知らない資料]]。目印つき[[${TITLE}⟦P:0⟧]]`);
    repairRawTitleCitations(doc);
    const texts = doc.pages[0].blocks[1].content.map((c: any) => c.text);
    expect(texts.join("")).toContain("[[知らない資料]]");
    expect(texts.filter((t: string) => t === `@${TITLE}`)).toHaveLength(2);
    expect(texts.join("")).not.toContain("⟦P:");
  });

  it("普通のノート（wikiMeta なし）には触らない", () => {
    const doc = brokenSummary();
    delete doc.wikiMeta;
    const before = JSON.stringify(doc);
    repairRawTitleCitations(doc);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("[[題]]・[題]・【題】が並んでいれば、本文の順のまま 1 つずつ直す（閉じが足りないものは残す）", () => {
    const doc = brokenSummary();
    const [, para, , row] = doc.pages[0].blocks;
    row.content[0].text = "@資料";
    para.content[0].text = "a[資料]b【資料】c[[資料]]d[[資料]";
    repairRawTitleCitations(doc);
    expect(para.content.map((c: any) => c.text)).toEqual(["a", "@資料", "b", "@資料", "c", "@資料", "d[[資料]"]);
  });

  it("引用と参照の行が数万個あるページも、落ちずにすぐ直る", () => {
    const doc = brokenSummary(`[[${TITLE}]]`.repeat(60_000));
    const page = doc.pages[0];
    for (let i = 0; i < 20_000; i++) {
      page.blocks.push({ id: `x${i}`, type: "bulletListItem", props: {}, content: [{ type: "text", text: `@資料${i}`, styles: { textColor: "blue" } }], children: [] });
      page.knowledgeLinks.push({ id: `kx${i}`, sourceBlockId: `x${i}`, targetBlockId: "", targetNoteId: `n${i}`, type: "reference", layer: "knowledge" });
    }
    const start = performance.now();
    repairRawTitleCitations(doc);
    expect(performance.now() - start).toBeLessThan(5_000);
    const para = page.blocks[1].content;
    expect(para.filter((c: any) => c.text === `@${TITLE}`)).toHaveLength(60_001);
  });

  it("読み込み（migrateToLatest）で直る", () => {
    const doc = migrateToLatest(brokenSummary(), "self-id");
    expect(doc.pages[0].blocks[1].content.some((c: any) => c.text === `@${TITLE}`)).toBe(true);
  });
});
