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

describe("Python ブロックの結果の図（素材の使用先）", () => {
  const out = (...ids: string[]) => JSON.stringify({ v: 1, ranAt: "2026-12-11T00:00:00.000Z", codeSha256: "a".repeat(64), runtime: "pyodide 314.0.8", packages: [], stdout: "", stderr: "", repr: "", error: "", images: ids.map((fileId) => ({ fileId, width: 10, height: 10 })) });

  it("python ブロックの output が指す図の fileId を集める（子ブロック・カラム内も。shared-blob: と壊れた output は数えない）", () => {
    const blocks = [
      { type: "python", props: { code: "x", output: out("fig-1", "fig-2") } },
      { type: "python", props: { output: out("shared-blob:sha256:aa") } },
      { type: "python", props: { output: "{" } },
      { type: "python", props: {} },
      { type: "columnList", children: [{ type: "column", children: [{ type: "python", props: { output: out("fig-col") } }] }] },
    ];
    expect([...collectMcpAppSnapshotFileIdsFromBlocks(blocks as any)].sort()).toEqual(["fig-1", "fig-2", "fig-col"]);
  });
});
