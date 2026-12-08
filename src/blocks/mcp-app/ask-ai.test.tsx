// @vitest-environment jsdom
// 準備画面の「AI に作ってもらう」タイルと、自作の HTML のブロックの「AI に直してもらう」:
// AI が使えて、ホストの受け口があるときだけ出る

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const aiConfigured = vi.hoisted(() => ({ value: true }));
vi.mock("../../features/settings/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../features/settings/store")>()),
  isAgentConfigured: () => aiConfigured.value,
}));
vi.mock("../../features/mcp-apps/McpAppPanel", () => ({
  McpAppPanel: () => <div data-testid="panel" />,
  McpAppPanelNotice: () => null,
}));
vi.mock("../../features/asset-browser/media-index", () => ({ getLatestMediaIndex: () => null }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));

import { t } from "../../i18n";
import { setMcpAppAskAiCallback, type AskAiForBlock } from "./callbacks";
import { HtmlBlockView } from "./html-source";
import { McpAppBlockView } from "./view";

const empty = { server: "", tool: "", resourceUri: "", input: "{}", result: "", resultOmitted: false, snapshotFileId: "" };
const deps = { servers: [], loadTools: async () => [], callTool: async () => ({ content: [] }), getTables: () => [] };
const byTest = (name: string) => document.querySelector(`[data-test="${name}"]`);
const editorWith = (cb: AskAiForBlock | null) => {
  const editor = { isEditable: true, updateBlock: vi.fn() };
  setMcpAppAskAiCallback(editor, cb);
  return editor;
};

afterEach(() => {
  cleanup();
  aiConfigured.value = true;
});

describe("「AI に作ってもらう」タイル", () => {
  it("AI が使えて受け口があれば、いちばん左に出る。押すと blockId で受け口が呼ばれる（中身は開かない）", () => {
    const ask = vi.fn();
    render(<McpAppBlockView props={empty} editor={editorWith(ask)} blockId="b1" setupDeps={deps} />);
    const ai = byTest("customBlockTileAi")!;
    expect(ai.textContent).toContain(t("customBlock.tile.ai.title"));
    expect(ai.textContent).toContain(t("customBlock.tile.ai.note"));
    // 「自作の HTML」より前
    expect(ai.compareDocumentPosition(byTest("customBlockTileHtml")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(ai);
    expect(ask).toHaveBeenCalledWith("b1");
    expect(byTest("customBlockHtmlPicker")).toBeNull();
  });

  it("AI が使えないときはタイルごと出さない", () => {
    aiConfigured.value = false;
    render(<McpAppBlockView props={empty} editor={editorWith(vi.fn())} blockId="b1" setupDeps={deps} />);
    expect(byTest("customBlockTileAi")).toBeNull();
  });

  it("ホストの受け口が無いエディタ（SidePeek など）では出さない", () => {
    render(<McpAppBlockView props={empty} editor={editorWith(null)} blockId="b1" setupDeps={deps} />);
    expect(byTest("customBlockTileAi")).toBeNull();
    expect(byTest("customBlockTileHtml")).not.toBeNull();
  });

  it("ブロックが先に描かれ、受け口があとで登録されても出る（ノートを開いた直後の順序）。解除されたら消える", () => {
    const editor = editorWith(null);
    render(<McpAppBlockView props={empty} editor={editor} blockId="b1" setupDeps={deps} />);
    expect(byTest("customBlockTileAi")).toBeNull();
    act(() => setMcpAppAskAiCallback(editor, vi.fn()));
    expect(byTest("customBlockTileAi")).not.toBeNull();
    act(() => setMcpAppAskAiCallback(editor, null));
    expect(byTest("customBlockTileAi")).toBeNull();
  });

  it("server が空でないブロック（入力を変えるとき）では、タイルを出さない", () => {
    const props = { ...empty, server: "chart-server", tool: "show_chart", resourceUri: "ui://chart/view.html" };
    render(<McpAppBlockView props={props} editor={editorWith(vi.fn())} blockId="b1" setupDeps={deps} />);
    fireEvent.click(screen.getByLabelText(t("mcpApp.changeInput")));
    expect(byTest("customBlockTileAi")).toBeNull();
    expect(byTest("customBlockSetup")).toBeNull();
  });
});

describe("「AI に直してもらう」（自作の HTML のブロックの見出し）", () => {
  const props = { source: "html", htmlFileId: "f1", htmlSha256: "", tool: "秤量表", input: "{}", result: "" };
  const HTML = '<html><script type="application/json" id="graphium-block">{"name":"秤量表"}</script></html>';
  const renderBlock = (editor: any, canEdit = true) =>
    render(<HtmlBlockView props={props} editor={editor} blockId="b1" canEdit={canEdit} loadHtml={async () => HTML} />);

  it("押すと、blockId と HTML の素材の id・名前で受け口が呼ばれる", async () => {
    const ask = vi.fn();
    renderBlock(editorWith(ask));
    fireEvent.click(await screen.findByLabelText(t("customBlock.askAi.fix")));
    expect(ask).toHaveBeenCalledWith("b1", { htmlFileId: "f1", name: "秤量表" });
  });

  it("HTML を読み込めるまでは出さない。ツールチップの 2 行目に送られるものを書く", async () => {
    renderBlock(editorWith(vi.fn()));
    expect(screen.queryByLabelText(t("customBlock.askAi.fix"))).toBeNull();
    const btn = await screen.findByLabelText(t("customBlock.askAi.fix"));
    expect(btn.getAttribute("data-tooltip-usage")).toBe(t("customBlock.askAi.fixHint"));
  });

  it("AI が使えない・受け口が無い・書き換えられないときは出さない", async () => {
    aiConfigured.value = false;
    renderBlock(editorWith(vi.fn()));
    await screen.findByTestId("panel");
    expect(screen.queryByLabelText(t("customBlock.askAi.fix"))).toBeNull();
    cleanup();
    aiConfigured.value = true;
    renderBlock(editorWith(null));
    await screen.findByTestId("panel");
    expect(screen.queryByLabelText(t("customBlock.askAi.fix"))).toBeNull();
    cleanup();
    renderBlock(editorWith(vi.fn()), false);
    await screen.findByTestId("panel");
    expect(screen.queryByLabelText(t("customBlock.askAi.fix"))).toBeNull();
  });
});
