// mcpApp ブロックの静止画の usedIn 走査（media-index v14）
import { describe, expect, it } from "vitest";
import { collectMcpAppSnapshotFileIdsFromBlocks, CURRENT_MEDIA_INDEX_VERSION } from "./media-index";

describe("collectMcpAppSnapshotFileIdsFromBlocks", () => {
  it("子ブロック・カラム内の mcpApp の snapshotFileId を集め、空や別型は無視する", () => {
    const blocks = [
      { type: "mcpApp", props: { snapshotFileId: "s-top" } },
      { type: "mcpApp", props: { snapshotFileId: "" } },
      { type: "paragraph", props: { snapshotFileId: "x" } },
      {
        type: "columnList",
        children: [{ type: "column", children: [{ type: "mcpApp", props: { snapshotFileId: "s-col" } }] }],
      },
    ];
    expect([...collectMcpAppSnapshotFileIdsFromBlocks(blocks as any)].sort()).toEqual(["s-col", "s-top"]);
  });

  it("索引の版は 14 以上（収集の対象を足したので上げた）", () => {
    expect(CURRENT_MEDIA_INDEX_VERSION).toBeGreaterThanOrEqual(14);
  });
});
