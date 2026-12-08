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

  it("shared-blob: の参照（共有の置き場の blob）は手元の素材ではないので数えない", () => {
    const blocks = [{ type: "mcpApp", props: { source: "html", snapshotFileId: "shared-blob:sha256:aa", htmlFileId: "shared-blob:sha256:bb" } }];
    expect([...collectMcpAppSnapshotFileIdsFromBlocks(blocks as any)]).toEqual([]);
  });

  it("自作 HTML の htmlFileId も集める（静止画と両方あれば両方、空や別型は無視）", () => {
    const blocks = [
      { type: "mcpApp", props: { snapshotFileId: "s-1", htmlFileId: "h-1" } },
      { type: "mcpApp", props: { htmlFileId: "h-2" } },
      { type: "mcpApp", props: { htmlFileId: "" } },
      { type: "paragraph", props: { htmlFileId: "x" } },
      {
        type: "columnList",
        children: [{ type: "column", children: [{ type: "mcpApp", props: { htmlFileId: "h-col" } }] }],
      },
    ];
    expect([...collectMcpAppSnapshotFileIdsFromBlocks(blocks as any)].sort()).toEqual(["h-1", "h-2", "h-col", "s-1"]);
  });

  it("索引の版は 16 以上（htmlFileId を数えるようにしたので上げた）", () => {
    expect(CURRENT_MEDIA_INDEX_VERSION).toBeGreaterThanOrEqual(16);
  });
});
