// @vitest-environment jsdom
// mcpApp ブロックの読み込みの門: 共有フォルダの他人のノートでは、押すまでパネルを読み込まない

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const panelMounted = vi.hoisted(() => vi.fn());
vi.mock("../../features/mcp-apps/McpAppPanel", () => ({
  McpAppPanel: () => {
    panelMounted();
    return <div data-testid="panel" />;
  },
  McpAppPanelNotice: () => null,
}));
vi.mock("../../features/asset-browser/media-index", () => ({ getLatestMediaIndex: () => null }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));

import { t } from "../../i18n";
import { McpAppAutoLoadContext } from "./auto-load";
import { McpAppBlockView } from "./view";

const props = {
  server: "chart-server",
  tool: "show_chart",
  resourceUri: "ui://chart/view.html",
  input: '{"q":"abc"}',
  result: "",
  resultOmitted: false,
  snapshotFileId: "",
};

afterEach(() => {
  cleanup();
  panelMounted.mockClear();
});

describe("McpAppBlockView の自動読み込み", () => {
  it("既定（自分のノート）は開くとすぐパネルを描く", () => {
    render(<McpAppBlockView props={props} />);
    expect(screen.getByTestId("panel")).toBeTruthy();
  });

  it("共有の画面では、押すまでパネルを描かない。押したら描く", () => {
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={props} />
      </McpAppAutoLoadContext.Provider>,
    );
    expect(panelMounted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    expect(screen.getByTestId("panel")).toBeTruthy();
  });

  it("外の AI が MCP で置いたパネル（openGate: ai）は、自分のノートでも押すまで描かない。押したら印を消して描く", () => {
    const updateBlock = vi.fn();
    const editor = { isEditable: true, updateBlock };
    render(<McpAppBlockView props={{ ...props, openGate: "ai" }} editor={editor} blockId="b1" />);
    expect(panelMounted).not.toHaveBeenCalled();
    expect(screen.getByText(t("mcpApp.gateNoteAi"))).toBeTruthy();
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    expect(screen.getByTestId("panel")).toBeTruthy();
    expect(updateBlock).toHaveBeenCalledWith("b1", { type: "mcpApp", props: { openGate: "" } });
  });

  it("読むだけのノートの AI が置いたパネルは、押して描くが印は消さない", () => {
    const updateBlock = vi.fn();
    render(<McpAppBlockView props={{ ...props, openGate: "ai" }} editor={{ isEditable: false, updateBlock }} blockId="b1" />);
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    expect(screen.getByTestId("panel")).toBeTruthy();
    expect(updateBlock).not.toHaveBeenCalled();
  });

  it("印の付いた自作の HTML は、自分のノートでも押すまで描かない。押したら印を消す", () => {
    const updateBlock = vi.fn();
    const htmlProps = { source: "html", htmlFileId: "f1", tool: "秤量表", input: "{}", openGate: "ai" };
    render(<McpAppBlockView props={htmlProps} editor={{ isEditable: true, updateBlock }} blockId="b1" />);
    expect(screen.getByText(t("mcpApp.gateNoteAiHtml"))).toBeTruthy();
    expect(screen.queryByTestId("panel")).toBeNull();
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    expect(updateBlock).toHaveBeenCalledWith("b1", { type: "mcpApp", props: { openGate: "" } });
  });

  it("壊れた props は共有の画面でも説明 1 行（ボタンは出さない）", () => {
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={{ ...props, resourceUri: "https://x" }} />
      </McpAppAutoLoadContext.Provider>,
    );
    expect(screen.queryByText(t("mcpApp.gateOpen"))).toBeNull();
  });
});

describe("McpAppBlockView の「ノートに取り出す」", () => {
  const weigh = {
    content: [],
    structuredContent: { result: [{ element: "Bi", value: 2.6 }, { element: "Te", value: 2.4 }] },
  };
  const fakeEditor = () => {
    const insertBlocks = vi.fn((blocks: any[], _anchor?: string, _where?: string) =>
      blocks.map((b, i) => ({ ...b, id: `new${i}` })),
    );
    return { isEditable: true, insertBlocks };
  };

  it("表の結果なら「表をノートに取り出す」を出し、押すとブロックの下に表を置いて名前を付ける", async () => {
    const { setMcpAppTableCaptionCallback } = await import("./callbacks");
    const editor = fakeEditor();
    const setCaption = vi.fn();
    setMcpAppTableCaptionCallback(editor, setCaption);
    render(<McpAppBlockView props={{ ...props, result: JSON.stringify(weigh) }} editor={editor} blockId="b1" />);
    fireEvent.click(screen.getByLabelText(t("mcpApp.extract.table")));
    expect(editor.insertBlocks).toHaveBeenCalledTimes(1);
    const [blocks, anchor, where] = editor.insertBlocks.mock.calls[0];
    expect(anchor).toBe("b1");
    expect(where).toBe("after");
    expect(blocks.map((b: any) => b.type)).toEqual(["table"]);
    expect(setCaption).toHaveBeenCalledWith("new0", "show_chart");
    expect(screen.getByText(t("mcpApp.extract.done"))).toBeTruthy();
    // 置いたあとは押せない（二重に入れない）
    fireEvent.click(screen.getByLabelText(t("mcpApp.extract.table")));
    expect(editor.insertBlocks).toHaveBeenCalledTimes(1);
    setMcpAppTableCaptionCallback(editor, null);
  });

  it("見出しに名前・サーバー名のラベル・丸いアイコンの操作が並ぶ（入力を変えるも同じ形）", () => {
    const editor = fakeEditor();
    render(<McpAppBlockView props={{ ...props, result: JSON.stringify(weigh) }} editor={editor} blockId="b1" />);
    const caption = document.querySelector('[data-test="customBlockCaption"]')!;
    expect(caption.textContent).toContain("show_chart");
    expect(caption.textContent).toContain("chart-server");
    const change = screen.getByLabelText(t("mcpApp.changeInput"));
    expect(change.getAttribute("data-tooltip")).toBe(t("mcpApp.changeInput"));
    expect(screen.getByLabelText(t("mcpApp.extract.table")).getAttribute("data-tooltip")).toBe(t("mcpApp.extract.table"));
  });

  it("読み取り専用のエディタでは、見出しの操作を出さない", () => {
    render(
      <McpAppBlockView
        props={{ ...props, result: JSON.stringify(weigh) }}
        editor={{ ...fakeEditor(), isEditable: false }}
        blockId="b1"
      />,
    );
    expect(screen.queryByLabelText(t("mcpApp.changeInput"))).toBeNull();
    expect(screen.queryByLabelText(t("mcpApp.extract.table"))).toBeNull();
  });

  it("取り出せるものが無い結果（未保存・エラー）ではボタンを出さない", () => {
    const editor = fakeEditor();
    render(<McpAppBlockView props={props} editor={editor} blockId="b1" />);
    expect(screen.queryByTestId("mcpAppExtract")).toBeNull();
    cleanup();
    render(
      <McpAppBlockView
        props={{ ...props, result: JSON.stringify({ isError: true, content: [{ type: "text", text: "x" }] }) }}
        editor={editor}
        blockId="b1"
      />,
    );
    expect(screen.queryByTestId("mcpAppExtract")).toBeNull();
  });

  it("共有フォルダの他人のノート（書き込めない）ではボタンを出さない", () => {
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={{ ...props, result: JSON.stringify(weigh) }} editor={fakeEditor()} blockId="b1" />
      </McpAppAutoLoadContext.Provider>,
    );
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    expect(screen.queryByTestId("mcpAppExtract")).toBeNull();
  });
});
