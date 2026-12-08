import { describe, expect, it, vi } from "vitest";
import { buildHtmlCustomBlockNoteDocument, buildHtmlCustomBlockProps, htmlCustomBlockFor, isCustomBlockHtml } from "./html-keep";
import { HTML_BLOCK_MAX_BYTES, sha256Hex } from "../../features/custom-blocks/html-block";
import { CUSTOM_BLOCK_HTML_PROMPT } from "../../server/services/client-tool-bridge";

const BLOCK = '<html><head><script type="application/json" id="graphium-block">{"name":"換算表/v1"}</script></head></html>';

describe("isCustomBlockHtml", () => {
  it("名前の書き置きがあればカスタムブロック、無ければ普通の HTML", () => {
    expect(isCustomBlockHtml(BLOCK)).toBe(true);
    expect(isCustomBlockHtml("<html><title>x</title></html>")).toBe(false);
  });

  it("上限を超える HTML はカスタムブロックにしない", () => {
    expect(isCustomBlockHtml(BLOCK + "x".repeat(HTML_BLOCK_MAX_BYTES))).toBe(false);
  });
});

describe("buildHtmlCustomBlockProps", () => {
  it("素材に保存し、source=html・素材の id・ハッシュ・名前を入れる", async () => {
    const upload = vi.fn(async (_file: File) => ({ fileId: "f9" }));
    const props = await buildHtmlCustomBlockProps(BLOCK, upload);
    const file = upload.mock.calls[0][0];
    expect(file.type).toBe("text/html");
    expect(file.name).toBe("換算表_v1.html");
    expect(await file.text()).toBe(BLOCK);
    expect(props).toMatchObject({ source: "html", htmlFileId: "f9", tool: "換算表/v1", server: "", input: "{}", result: "" });
    expect(props.htmlSha256).toBe(await sha256Hex(BLOCK));
    expect(htmlCustomBlockFor(props, "b1")).toMatchObject({ id: "b1", type: "mcpApp", props: { htmlFileId: "f9" } });
    const doc = buildHtmlCustomBlockNoteDocument(props, "2026-12-08T00:00:00.000Z");
    expect(doc.title).toBe("換算表/v1");
    expect(doc.pages[0].blocks[0]).toMatchObject({ type: "mcpApp", props: { source: "html" } });
  });

  it("書き置きの無い HTML は保存せずに断る", async () => {
    const upload = vi.fn();
    await expect(buildHtmlCustomBlockProps("<p>x</p>", upload)).rejects.toThrow();
    expect(upload).not.toHaveBeenCalled();
  });
});

describe("CUSTOM_BLOCK_HTML_PROMPT", () => {
  it("書き置きの id と結果を返すメッセージの名前が、ホストの読み方と合っている", () => {
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain('id=\\"graphium-block\\"'.replace(/\\/g, ""));
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("ui/update-model-context");
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("structuredContent:{input:");
  });
});
