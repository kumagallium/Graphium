import { describe, it, expect } from "vitest";
import { buildIndexEntry, INDEX_SCHEMA_VERSION, type GraphiumIndex } from "./index-file";
import { IndexFileNoteListSource } from "./note-list-source";
import type { GraphiumDocument } from "../../lib/document-types";

// 画像の注釈（page.imageAnnotations）とチャートの注釈（config.annotations）を持つ最小ドキュメント
function makeDoc(title = "注釈ノート"): GraphiumDocument {
  const chartConfig = JSON.stringify({
    annotations: [
      { id: "c1", kind: "text", color: "black", at: { x: 5, y: 6 }, text: "ピーク 96 °C", size: "m" },
      { id: "c2", kind: "arrow", color: "blue", from: { x: 1, y: 1 }, to: { x: 2, y: 2 } },
    ],
  });
  return {
    version: 2,
    title,
    createdAt: "2026-07-01T00:00:00.000Z",
    modifiedAt: "2026-07-02T00:00:00.000Z",
    pages: [
      {
        id: "p1",
        title,
        blocks: [
          { id: "img1", type: "image", props: { url: "local-media://abc", name: "scan.png" }, children: [] },
          {
            id: "col",
            type: "paragraph",
            props: {},
            content: [],
            // 入れ子の子ブロックのチャートも拾う
            children: [{ id: "ch1", type: "chart", props: { config: chartConfig }, children: [] }],
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
        imageAnnotations: {
          img1: [
            { id: "a1", kind: "text", color: "vermillion", x: 0.1, y: 0.1, text: "粒界のクラック", size: "m" },
            { id: "a2", kind: "arrow", color: "blue", x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.5 },
          ],
        },
      },
    ],
  } as unknown as GraphiumDocument;
}

describe("注釈の文字の索引化", () => {
  it("版は 41 以上（annotationText を足した版）", () => {
    expect(INDEX_SCHEMA_VERSION).toBeGreaterThanOrEqual(41);
  });

  it("画像の文字の注釈とチャートの文字の注釈を集める（矢印などの文字の無い注釈は入らない）", () => {
    const entry = buildIndexEntry("n1", makeDoc());
    expect(entry.annotationText).toBe("粒界のクラック\nピーク 96 °C");
  });

  it("注釈が無いノートは annotationText 未設定（後方互換）", () => {
    const doc = makeDoc();
    delete (doc.pages[0] as { imageAnnotations?: unknown }).imageAnnotations;
    doc.pages[0].blocks = [];
    expect(buildIndexEntry("n1", doc).annotationText).toBeUndefined();
  });

  it("形の壊れた注釈（他人のノート）は捨て、例外にしない", () => {
    const doc = makeDoc();
    (doc.pages[0] as { imageAnnotations?: unknown }).imageAnnotations = {
      img1: "壊れている",
      img2: [null, 1, { kind: "text", x: "a", text: 5 }],
    };
    doc.pages[0].blocks = [{ id: "ch", type: "chart", props: { config: "{壊れた JSON annotations" }, children: [] }] as never;
    expect(buildIndexEntry("n1", doc).annotationText).toBeUndefined();
  });

  it("ノート一覧の検索が注釈の文字で当たり、一覧エントリにも引き継がれる", async () => {
    const index: GraphiumIndex = {
      version: 1,
      updatedAt: "2026-07-02T00:00:00.000Z",
      notes: [buildIndexEntry("n1", makeDoc("A")), buildIndexEntry("n2", { ...makeDoc("B"), pages: [{ ...makeDoc("B").pages[0], imageAnnotations: undefined, blocks: [] }] })],
    };
    const src = new IndexFileNoteListSource(index);
    expect(src.searchNotes("クラック").map((n) => n.noteId)).toEqual(["n1"]);
    expect(src.searchNotes("96 °c").map((n) => n.noteId)).toEqual(["n1"]);
    expect(src.searchNotes("存在しない語")).toHaveLength(0);
    const list = await src.loadNoteList();
    expect(list.find((e) => e.noteId === "n1")?.annotationText).toContain("クラック");
  });
});
