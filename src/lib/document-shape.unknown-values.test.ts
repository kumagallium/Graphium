// 値が決まっている文字列の欄は、型だけを直す。今の版が知らない文字列は残す
// （新しい版が足した値を、古い版が保存で消さないため）。会話の role だけは例外

import { describe, expect, it } from "vitest";
import { assertNotePages, repairDocumentShape } from "./document-shape";

const doc = (extra: Record<string, unknown> = {}, page: Record<string, unknown> = {}) => ({
  version: 6,
  title: "t",
  createdAt: "",
  modifiedAt: "",
  pages: [{ id: "p", title: "t", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [], ...page }],
  ...extra,
});

describe("repairDocumentShape: 値が決まっている文字列の欄", () => {
  it("今の版が知らない文字列は残す", () => {
    const d = repairDocumentShape(
      doc(
        { source: "import", kind: "protocol", paperSize: "letter", sourceDateKind: "accessed" },
        {
          blockAlignments: { b1: "justify", b2: "center" },
          mediaInlineLabels: { m1: { label: "sample", entityId: "e1" }, m2: { label: "tool", entityId: "e2" } },
        },
      ),
    ) as any;
    expect([d.source, d.kind, d.paperSize, d.sourceDateKind]).toEqual(["import", "protocol", "letter", "accessed"]);
    expect(d.pages[0].blockAlignments).toEqual({ b1: "justify", b2: "center" });
    expect(d.pages[0].mediaInlineLabels).toEqual({
      m1: { label: "sample", entityId: "e1" },
      m2: { label: "tool", entityId: "e2" },
    });
  });

  it("文字列でない値は消す", () => {
    const d = repairDocumentShape(
      doc(
        { source: 5, kind: ["plan"], paperSize: { a: 1 }, sourceDateKind: true },
        {
          blockAlignments: { b1: 5, b2: "right" },
          mediaInlineLabels: { m1: { label: 5, entityId: "e" }, m2: { label: "tool", entityId: 5 }, m3: "x" },
        },
      ),
    ) as any;
    for (const key of ["source", "kind", "paperSize", "sourceDateKind"]) expect(key in d).toBe(false);
    expect(d.pages[0].blockAlignments).toEqual({ b2: "right" });
    expect(d.pages[0].mediaInlineLabels).toEqual({});
  });

  it("版の履歴の差分: 知らない種類は残し、種類やブロックの id が文字列でない差分は落とす", () => {
    const d = repairDocumentShape(
      doc({
        documentProvenance: {
          revisions: [
            {
              id: "r",
              savedAt: "t",
              summary: {
                contentDiff: [
                  { blockId: "b1", type: "move" },
                  { blockId: "b2", type: "add", after: "x" },
                  { blockId: "b3", type: 5 },
                  { blockId: 5, type: "add" },
                  "x",
                ],
              },
            },
          ],
          activities: [],
          agents: [],
        },
      }),
    ) as any;
    expect(d.documentProvenance.revisions[0].summary.contentDiff).toEqual([
      { blockId: "b1", type: "move" },
      { blockId: "b2", type: "add", after: "x" },
    ]);
  });

  it("会話の role は例外: user 以外はすべて assistant にする", () => {
    const d = repairDocumentShape(
      doc({
        chats: [
          {
            id: "c",
            messages: [
              { role: "user", content: "q", timestamp: "t" },
              { role: "system", content: "s", timestamp: "t" },
              { role: "tool", content: "x", timestamp: "t" },
              { role: "developer", content: "x", timestamp: "t" },
              { role: 5, content: "x", timestamp: "t" },
              { content: "x", timestamp: "t" },
              { role: "assistant", content: "a", timestamp: "t" },
            ],
          },
          { id: "empty" },
        ],
      }),
    ) as any;
    expect(d.chats[0].messages.map((m: any) => m.role)).toEqual([
      "user",
      "assistant",
      "assistant",
      "assistant",
      "assistant",
      "assistant",
      "assistant",
    ]);
    expect(d.chats[0].messages[1].content).toBe("s");
    // messages の無い会話は、空の会話にする
    expect(d.chats[1].messages).toEqual([]);
  });
});

describe("repairDocumentShape: 出典照合の一覧", () => {
  // 読み手（出典照合の欄）は entry.sourceId を文字列として読む。文字列でない要素が残ると、
  // そのページを開いたときに画面が落ちる
  const entry = (extra: Record<string, unknown>) => ({ sourceKind: "note", verdict: "supported", rationale: "r", ...extra });
  const repaired = (entries: unknown) =>
    (repairDocumentShape(doc({ wikiMeta: { kind: "claim", sourceCheck: { verdict: "supported", entries } } })) as any)
      .wikiMeta.sourceCheck;

  it("どの資料との照合かを指せない要素（sourceId が文字列でない）は落とす", () => {
    const good = entry({ sourceId: "n1" });
    const out = repaired([{}, { a: 1 }, entry({ sourceId: 5 }), entry({ sourceId: null }), good, null, "x"]);
    expect(out.entries).toEqual([good]);
  });

  it("正しい一覧は同じ配列のまま返す（知らない verdict・知らない欄も残す）", () => {
    const entries = [entry({ sourceId: "n1", verdict: "future-verdict", futureField: { a: 1 } }), entry({ sourceId: "" })];
    const out = repaired(entries);
    expect(out.entries).toBe(entries);
    expect(out.entries[0]).toEqual(entry({ sourceId: "n1", verdict: "future-verdict", futureField: { a: 1 } }));
  });

  it("entries が無い・配列でないときは空の配列にする", () => {
    expect(repaired(undefined).entries).toEqual([]);
    expect(repaired(5).entries).toEqual([]);
  });
});

describe("読めないと画面が落ちる形", () => {
  it("リンクの欠けた端・型の違う端は空文字にして、リンクは残す", () => {
    const d = doc({}, {
      provLinks: [{ id: "a", sourceBlockId: 5, targetBlockId: "t" }, { id: "b", sourceBlockId: "s" }],
      knowledgeLinks: [{ id: "c", targetBlockId: { toString: 1 } }],
    });
    repairDocumentShape(d);
    const page = d.pages[0] as any;
    expect(page.provLinks).toEqual([
      { id: "a", sourceBlockId: "", targetBlockId: "t" },
      { id: "b", sourceBlockId: "s", targetBlockId: "" },
    ]);
    expect(page.knowledgeLinks).toEqual([{ id: "c", sourceBlockId: "", targetBlockId: "" }]);
  });

  it("pages が配列でないノートは断り、書き換えない", () => {
    for (const pages of [null, undefined]) {
      const raw = { version: 6, pages };
      expect(() => assertNotePages(raw)).toThrow();
      expect(raw.pages).toBe(pages);
    }
    const ok = doc();
    expect(assertNotePages(ok)).toBe(ok);
  });
});
