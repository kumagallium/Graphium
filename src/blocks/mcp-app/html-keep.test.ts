import { describe, expect, it, vi } from "vitest";
import {
  buildHtmlCustomBlockNoteDocument,
  buildHtmlCustomBlockProps,
  emptyCustomBlockTarget,
  findNamedCustomBlocks,
  htmlCustomBlockFor,
  isCustomBlockHtml,
  replacedHtmlProps,
  sameNameCustomBlockTarget,
} from "./html-keep";
import { HTML_BLOCK_MAX_BYTES, sha256Hex } from "../../features/custom-blocks/html-block";
import { CUSTOM_BLOCK_HTML_PROMPT } from "../../server/services/client-tool-bridge";
import { customBlockBaseCss } from "../../features/custom-blocks/base-style";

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
    // 直すときは修正案の道具を使わせない（HTML はノートの本文ではないので、修正案では差し替えられない）
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("do NOT use read_for_edit or propose_edit");
    // どのボタンを押すかは言わせない（ブロックに下書きで戻るか、コードの下で動くかは場面で変わる）
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("do not say which button to press");
    expect(CUSTOM_BLOCK_HTML_PROMPT).not.toContain("button under the code,");
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("structuredContent:{input:");
  });

  it("表が渡されるときの項目（graphiumTables の届き方・読むだけ・input に入れない）がある", () => {
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("params.arguments.graphiumTables");
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("[{name, columns, rows}]");
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("never put them in structuredContent.input");
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("when there are no tables");
  });

  it("既定の見た目の項目（色・書体を書かせない・使えるクラスと変数）がある", () => {
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("injects default styles");
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("Do NOT set the color, font or background");
    for (const c of [".gb-row", ".gb-result", ".gb-note", "button.gb-primary", "gb-table", "var(--gb-fg)", "var(--gb-muted)", "var(--gb-border)", "var(--gb-surface)", "var(--gb-accent)", "var(--gb-warn)", "var(--gb-danger)"]) {
      expect(CUSTOM_BLOCK_HTML_PROMPT).toContain(c);
    }
    expect(CUSTOM_BLOCK_HTML_PROMPT).toContain("<table> inside .gb-result");
  });

  it("説明に書いたクラス名・変数名が、実際の既定の CSS にある", () => {
    const css = customBlockBaseCss();
    const classes = new Set([...CUSTOM_BLOCK_HTML_PROMPT.matchAll(/(?<![-\w])gb-[a-z]+(?![a-z-])/g)].map((m) => m[0]));
    const vars = new Set([...CUSTOM_BLOCK_HTML_PROMPT.matchAll(/var\((--gb-[a-z-]+)\)/g)].map((m) => m[1]));
    expect([...classes].sort()).toEqual(["gb-note", "gb-primary", "gb-result", "gb-row", "gb-table"]);
    for (const c of classes) expect(css, c).toContain(`.${c}`);
    for (const v of vars) expect(css, v).toContain(`${v}:`);
  });
});

const mcp = (id: string, props: Record<string, unknown>, children: unknown[] = []) => ({ id, type: "mcpApp", props, children });
const htmlBlock = (id: string, tool: string, extra: Record<string, unknown> = {}) =>
  mcp(id, { server: "", source: "html", tool, htmlFileId: "f1", htmlSha256: "old", ...extra });

describe("emptyCustomBlockTarget（チャットから残すときの置き換え先）", () => {
  it("置いたままの空の準備状態のブロックなら、そのブロックを返す（入れ子の中も）", () => {
    const doc = [{ id: "p", type: "paragraph", props: {}, children: [] }, mcp("a", { server: "", source: "" }, [])];
    expect(emptyCustomBlockTarget(doc, "a")?.id).toBe("a");
    const nested = [{ id: "col", type: "paragraph", props: {}, children: [mcp("b", { server: "" })] }];
    expect(emptyCustomBlockTarget(nested, "b")?.id).toBe("b");
  });

  it("覚えが無い・ブロックが消えた・別の種類になった・HTML や道具を選んだあとは null", () => {
    expect(emptyCustomBlockTarget([mcp("a", { server: "" })], null)).toBeNull();
    expect(emptyCustomBlockTarget([mcp("a", { server: "" })], "zzz")).toBeNull();
    expect(emptyCustomBlockTarget([{ id: "a", type: "paragraph", props: {}, children: [] }], "a")).toBeNull();
    expect(emptyCustomBlockTarget([htmlBlock("a", "x")], "a")).toBeNull();
    expect(emptyCustomBlockTarget([mcp("a", { server: "chart", source: "" })], "a")).toBeNull();
  });
});

describe("sameNameCustomBlockTarget（同じ名前のカスタムブロックの置き換え先）", () => {
  it("名前が前後の空白を除いて完全一致する source=html のブロックがちょうど 1 つなら、それを返す", () => {
    const doc = [htmlBlock("a", " 換算表/v1 "), htmlBlock("b", "別の表")];
    expect(sameNameCustomBlockTarget(doc, "換算表/v1")?.id).toBe("a");
    expect(sameNameCustomBlockTarget(doc, "換算表/v1 ")?.id).toBe("a");
  });

  it("入れ子の中（step・columns の子）も探す", () => {
    const doc = [{ id: "s", type: "step", props: {}, children: [{ id: "c", type: "column", props: {}, children: [htmlBlock("a", "換算表")] }] }];
    expect(sameNameCustomBlockTarget(doc, "換算表")?.id).toBe("a");
  });

  it("0 個・2 つ以上・部分一致・MCP の道具のブロックは対象にしない", () => {
    expect(sameNameCustomBlockTarget([htmlBlock("a", "換算表")], "換算")).toBeNull();
    expect(sameNameCustomBlockTarget([], "換算表")).toBeNull();
    const two = [htmlBlock("a", "換算表"), [htmlBlock("b", "換算表")]].flat();
    expect(findNamedCustomBlocks(two, "換算表")).toHaveLength(2);
    expect(sameNameCustomBlockTarget(two, "換算表")).toBeNull();
    expect(sameNameCustomBlockTarget([mcp("a", { server: "chart", tool: "換算表" })], "換算表")).toBeNull();
    expect(sameNameCustomBlockTarget([htmlBlock("a", "換算表")], "  ")).toBeNull();
  });
});

describe("replacedHtmlProps", () => {
  const next = { htmlFileId: "f2", htmlSha256: "new", tool: "換算表" };
  it("結果を残してあるブロックは、ハッシュを今のまま残す（「書き換わっています」の注意が出る）", () => {
    expect(replacedHtmlProps({ result: "{}", htmlSha256: "old" }, next)).toEqual({ htmlFileId: "f2", htmlSha256: "old", tool: "換算表" });
  });
  it("結果が無いブロックは、新しいハッシュにそろえる", () => {
    expect(replacedHtmlProps({ result: "", htmlSha256: "old" }, next).htmlSha256).toBe("new");
  });
});
