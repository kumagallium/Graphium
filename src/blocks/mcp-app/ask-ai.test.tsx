// @vitest-environment jsdom
// 置いた直後の準備画面の「AI に作ってもらう」の段: AI が使えて、ホストの受け口があるときだけ出る

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const aiConfigured = vi.hoisted(() => ({ value: true }));
vi.mock("../../features/settings/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../features/settings/store")>()),
  isAgentConfigured: () => aiConfigured.value,
}));
vi.mock("../../features/mcp-apps/McpAppPanel", () => ({
  McpAppPanel: () => null,
  McpAppPanelNotice: () => null,
}));
vi.mock("../../features/asset-browser/media-index", () => ({ getLatestMediaIndex: () => null }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));

import { t } from "../../i18n";
import { setMcpAppAskAiCallback } from "./callbacks";
import { McpAppBlockView } from "./view";

const empty = { server: "", tool: "", resourceUri: "", input: "{}", result: "", resultOmitted: false, snapshotFileId: "" };
const deps = { servers: [], loadTools: async () => [], callTool: async () => ({ content: [] }), getTables: () => [] };
const byTest = (name: string) => document.querySelector(`[data-test="${name}"]`);
const editorWith = (cb: ((id: string) => void) | null) => {
  const editor = { isEditable: true, updateBlock: vi.fn() };
  setMcpAppAskAiCallback(editor, cb);
  return editor;
};

afterEach(() => {
  cleanup();
  aiConfigured.value = true;
});

describe("「AI に作ってもらう」の段", () => {
  it("AI が使えて受け口があれば、いちばん上に出る。押すと blockId で受け口が呼ばれる", () => {
    const ask = vi.fn();
    render(<McpAppBlockView props={empty} editor={editorWith(ask)} blockId="b1" setupDeps={deps} />);
    expect(screen.getByText(t("customBlock.askAi.title"))).toBeTruthy();
    expect(screen.getByText(t("customBlock.askAi.note"))).toBeTruthy();
    const section = byTest("customBlockAskAi")!;
    // 「自作の HTML を使う」の段より上
    expect(section.compareDocumentPosition(byTest("customBlockHtmlPicker")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByText(t("customBlock.askAi.button")));
    expect(ask).toHaveBeenCalledWith("b1");
  });

  it("AI が使えないときは段ごと出さない", () => {
    aiConfigured.value = false;
    render(<McpAppBlockView props={empty} editor={editorWith(vi.fn())} blockId="b1" setupDeps={deps} />);
    expect(byTest("customBlockAskAi")).toBeNull();
  });

  it("ホストの受け口が無いエディタ（SidePeek など）では出さない", () => {
    render(<McpAppBlockView props={empty} editor={editorWith(null)} blockId="b1" setupDeps={deps} />);
    expect(byTest("customBlockAskAi")).toBeNull();
    expect(byTest("customBlockHtmlPicker")).not.toBeNull();
  });

  it("ブロックが先に描かれ、受け口があとで登録されても出る（ノートを開いた直後の順序）。解除されたら消える", () => {
    const editor = editorWith(null);
    render(<McpAppBlockView props={empty} editor={editor} blockId="b1" setupDeps={deps} />);
    expect(byTest("customBlockAskAi")).toBeNull();
    act(() => setMcpAppAskAiCallback(editor, vi.fn()));
    expect(byTest("customBlockAskAi")).not.toBeNull();
    act(() => setMcpAppAskAiCallback(editor, null));
    expect(byTest("customBlockAskAi")).toBeNull();
  });

  it("server が空でないブロック（入力を変えるとき）では出さない", () => {
    const props = { ...empty, server: "chart-server", tool: "show_chart", resourceUri: "ui://chart/view.html" };
    render(<McpAppBlockView props={props} editor={editorWith(vi.fn())} blockId="b1" setupDeps={deps} />);
    fireEvent.click(screen.getByText(t("mcpApp.changeInput")));
    expect(byTest("customBlockAskAi")).toBeNull();
  });
});
