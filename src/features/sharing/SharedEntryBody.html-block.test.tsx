// @vitest-environment jsdom
// 共有ノートの表示: 解決できなかったカスタムブロックの HTML は案内の 1 行に置き換える

import { describe, expect, it, vi } from "vitest";

vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));
vi.mock("../../lib/pdfjs-config", () => ({}));

import { replaceUnresolvableHtmlBlocks } from "./SharedEntryBody";

const html = (htmlFileId: string, children: any[] = []) => ({
  id: "m",
  type: "mcpApp",
  props: { source: "html", htmlFileId, tool: "秤量表" },
  children,
});

describe("replaceUnresolvableHtmlBlocks", () => {
  it("解決できなかった shared-blob: の HTML は案内の段落にする（入れ子も）", () => {
    const out = replaceUnresolvableHtmlBlocks(
      [{ id: "c", type: "column", props: {}, children: [html("shared-blob:sha256:aa")] }],
      new Set(),
    );
    const p = out[0].children[0];
    expect(p.type).toBe("paragraph");
    expect(p.content[0].text).toContain("秤量表");
  });

  it("解決できたもの・手元の fileId・MCP アプリのブロックはそのまま", () => {
    const a = html("shared-blob:sha256:aa");
    const b = html("local-file-id");
    const c = { id: "x", type: "mcpApp", props: { source: "mcp", tool: "plot" }, children: [] };
    const out = replaceUnresolvableHtmlBlocks([a, b, c], new Set(["sha256:aa"]));
    expect(out).toEqual([a, b, c]);
  });
});
