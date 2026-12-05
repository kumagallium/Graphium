// 紙の写真・録音（編集履歴の sourceFileId）と、表のセルの中のリンクの使用先（media-index v15）
import { describe, expect, it } from "vitest";
import {
  collectSourceAssetFileIdsFromDoc,
  extractMediaFromBlocks,
  CURRENT_MEDIA_INDEX_VERSION,
} from "./media-index";

describe("collectSourceAssetFileIdsFromDoc: 紙の写真・録音", () => {
  it("編集履歴の paperInputs / voiceInputs の sourceFileId を拾い、空や未設定は無視する", () => {
    const doc = {
      documentProvenance: {
        revisions: [
          { summary: { paperInputs: [{ sourceFileId: "paper-1" }, {}, { sourceFileId: "" }] } },
          { summary: { voiceInputs: [{ sourceFileId: "voice-1" }, {}] } },
          { summary: {} },
        ],
      },
      pages: [{ blocks: [] }],
    };
    expect([...collectSourceAssetFileIdsFromDoc(doc)].sort()).toEqual(["paper-1", "voice-1"]);
  });

  it("documentProvenance が無いノートでも落ちない", () => {
    expect(collectSourceAssetFileIdsFromDoc({ pages: [{ blocks: [] }] }).size).toBe(0);
  });
});

describe("extractMediaFromBlocks: 表のセルの中のリンク", () => {
  const link = (href: string) => ({ type: "link", href, content: [{ type: "text", text: "x", styles: {} }] });

  it("旧形式（配列のセル）と新形式（tableCell）のセルの中のリンクを拾う", () => {
    const blocks = [
      {
        id: "t1",
        type: "table",
        content: {
          type: "tableContent",
          rows: [
            { cells: [[{ type: "text", text: "a", styles: {} }], [link("https://example.com/a")]] },
            { cells: [{ type: "tableCell", content: [link("https://example.com/b")] }, []] },
          ],
        },
      },
    ];
    const map = extractMediaFromBlocks(blocks);
    expect(map.get("https://example.com/a")).toBe("t1");
    expect(map.get("https://example.com/b")).toBe("t1");
  });

  it("段落のリンクは従来どおり拾う", () => {
    const map = extractMediaFromBlocks([{ id: "p1", type: "paragraph", content: [link("https://example.com/p")] }]);
    expect(map.get("https://example.com/p")).toBe("p1");
  });
});

describe("索引の版", () => {
  it("15 以上（拾う場所を足したので上げた）", () => {
    expect(CURRENT_MEDIA_INDEX_VERSION).toBeGreaterThanOrEqual(15);
  });
});
