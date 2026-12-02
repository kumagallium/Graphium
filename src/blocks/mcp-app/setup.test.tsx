// @vitest-environment jsdom
// mcpApp ブロックの設定の状態: サーバー・道具の選び、必須、表の列から入れる、呼び出しと書き込み

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../../features/mcp-apps/McpAppPanel", () => ({
  McpAppPanel: () => <div data-testid="panel" />,
  McpAppPanelNotice: () => null,
}));
vi.mock("../../features/asset-browser/media-index", () => ({ getLatestMediaIndex: () => null }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));

import { t } from "../../i18n";
import { McpAppBlockView } from "./view";
import type { McpAppSetupDeps } from "./setup";

const emptyProps = { server: "", tool: "", resourceUri: "", input: "{}", result: "", resultOmitted: false, snapshotFileId: "" };

const TOOLS = [
  {
    name: "plot",
    title: "散布図",
    description: "数を描く",
    readOnly: true,
    resourceUri: "ui://chem/plot.html",
    inputSchema: { type: "object", required: ["title", "xs"], properties: { title: { type: "string" }, xs: { type: "array", items: { type: "number" } } } },
  },
];
const cell = (text: string) => [{ type: "text", text, styles: {} }];
const TABLE = { id: "t1", type: "table", content: { type: "tableContent", rows: [{ cells: [cell("x")] }, { cells: [cell("1")] }, { cells: [cell("2,5")] }] }, children: [] };

function setup(over: Partial<McpAppSetupDeps> = {}) {
  const updateBlock = vi.fn();
  const editor = { document: [TABLE], updateBlock };
  const callTool = vi.fn(async () => ({ content: [{ type: "text", text: "ok" }] }) as Record<string, unknown>);
  const deps: McpAppSetupDeps = {
    servers: ["chem"],
    loadTools: async () => TOOLS,
    callTool,
    getTables: () => [],
    ...over,
  };
  render(<McpAppBlockView props={emptyProps} editor={editor} blockId="b1" setupDeps={deps} />);
  return { updateBlock, callTool };
}

afterEach(() => cleanup());

/** サーバーを選ぶ（選ぶまで道具の一覧は読まない） */
async function pickServer() {
  fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "chem" } });
  await screen.findByRole("option", { name: "散布図" });
}

describe("McpAppBlockView の設定の状態", () => {
  it("サーバーが 1 つも無ければ登録の案内 1 行を出す", () => {
    setup({ servers: [] });
    expect(screen.getByText(t("mcpApp.setup.noServers"))).toBeTruthy();
  });

  it("サーバーを選ぶまで道具の一覧を読まない（1 つだけでも選ぶ操作を要る）", async () => {
    const loadTools = vi.fn(async () => TOOLS);
    setup({ loadTools });
    await new Promise((r) => setTimeout(r, 20));
    expect(loadTools).not.toHaveBeenCalled();
    await pickServer();
    expect(loadTools).toHaveBeenCalledWith("chem");
  });

  it("送る arguments を全文の JSON で見せ、書き換える道具には印を出す", async () => {
    setup({ loadTools: async () => [{ ...TOOLS[0], readOnly: false }] });
    await pickServer();
    fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "plot" } });
    fireEvent.change((await screen.findAllByRole("textbox"))[0], { target: { value: "T" } });
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "1\n2" } });
    const pre = document.querySelector("pre")!;
    expect(JSON.parse(pre.textContent!)).toEqual({ title: "T", xs: [1, 2] });
    expect(screen.getByText(t("mcpApp.setup.mayWrite"))).toBeTruthy();
  });

  it("入力が 256 KB を超えるなら押せず「大きすぎます」を出す", async () => {
    setup();
    await pickServer();
    fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "plot" } });
    fireEvent.change((await screen.findAllByRole("textbox"))[0], { target: { value: "a".repeat(300 * 1024) } });
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "1" } });
    expect(screen.getByText(t("mcpApp.setup.tooLarge"))).toBeTruthy();
    expect((screen.getByText(t("mcpApp.setup.draw")) as HTMLButtonElement).disabled).toBe(true);
  });

  it("書き込みに失敗したら、道具は呼び直さずに書き込みだけやり直せる", async () => {
    const { updateBlock, callTool } = setup();
    updateBlock.mockImplementationOnce(() => {
      throw new Error("write failed");
    });
    await pickServer();
    fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "plot" } });
    fireEvent.change((await screen.findAllByRole("textbox"))[0], { target: { value: "T" } });
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "1" } });
    fireEvent.click(screen.getByText(t("mcpApp.setup.draw")));
    expect((await screen.findByRole("alert")).textContent).toBe(t("mcpApp.setup.applyFailed"));
    fireEvent.click(screen.getByText(t("mcpApp.setup.retryWrite")));
    await waitFor(() => expect(updateBlock).toHaveBeenCalledTimes(2));
    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it("読み取り専用のエディタでは設定も「入力を変える」も出さない", () => {
    const deps: McpAppSetupDeps = { servers: ["chem"], loadTools: async () => TOOLS, callTool: vi.fn(), getTables: () => [] };
    render(<McpAppBlockView props={emptyProps} editor={{ document: [], isEditable: false }} blockId="b1" setupDeps={deps} />);
    expect(screen.getByText(t("mcpApp.setup.emptyShared"))).toBeTruthy();
    cleanup();
    const props = { ...emptyProps, server: "chem", tool: "plot", resourceUri: "ui://chem/plot.html", input: "{}" };
    render(<McpAppBlockView props={props} editor={{ document: [], isEditable: false }} blockId="b1" setupDeps={deps} />);
    expect(screen.queryByText(t("mcpApp.changeInput"))).toBeNull();
  });

  it("必須が空の間は「描く」を押せない。埋めて押すと呼んで、ブロックの props を書く", async () => {
    const { updateBlock, callTool } = setup();
    const draw = (await screen.findByText(t("mcpApp.setup.draw"))) as HTMLButtonElement;
    await pickServer();
    fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "plot" } });
    const [title] = (await screen.findAllByRole("textbox")) as HTMLInputElement[];
    expect(draw.disabled).toBe(true);
    fireEvent.change(title, { target: { value: "T" } });
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "1\n2.5" } });
    expect(screen.getByText(t("mcpApp.setup.willSend", { server: "chem" }))).toBeTruthy();
    expect(draw.disabled).toBe(false);
    fireEvent.click(draw);
    await waitFor(() => expect(updateBlock).toHaveBeenCalled());
    expect(callTool).toHaveBeenCalledWith("chem", "plot", { title: "T", xs: [1, 2.5] });
    const [id, patch] = updateBlock.mock.calls[0] as [string, { type: string; props: Record<string, unknown> }];
    expect(id).toBe("b1");
    expect(patch.type).toBe("mcpApp");
    expect(patch.props).toMatchObject({ server: "chem", tool: "plot", resourceUri: "ui://chem/plot.html", resultOmitted: false });
    expect(JSON.parse(String(patch.props.input))).toEqual({ title: "T", xs: [1, 2.5] });
  });

  it("結果が isError ならその文を出して、ブロックは書き換えない", async () => {
    const { updateBlock } = setup({ callTool: async () => ({ isError: true, content: [{ type: "text", text: "boom" }] }) });
    await pickServer();
    fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "plot" } });
    fireEvent.change((await screen.findAllByRole("textbox"))[0], { target: { value: "T" } });
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "1" } });
    fireEvent.click(screen.getByText(t("mcpApp.setup.draw")));
    expect((await screen.findByRole("alert")).textContent).toContain("boom");
    expect(updateBlock).not.toHaveBeenCalled();
  });

  it("「表の列から」で、同じノートの表の列（見出し行を除く）を欄に入れる", async () => {
    setup({ getTables: () => [{ id: "t1", kind: "table", label: "", ordinal: 1, data: { headers: ["x"], rows: [["1"], ["2,5"]] } }] });
    await pickServer();
    fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "plot" } });
    fireEvent.click(await screen.findByText(t("mcpApp.setup.fromTable")));
    fireEvent.click(screen.getByText(t("mcpApp.setup.pickApply")));
    expect((screen.getAllByRole("textbox")[1] as HTMLTextAreaElement).value).toBe("1\n25");
  });

  it("共有フォルダの他人のノート（読み込み門が閉じた画面）では設定を出さない", async () => {
    const { McpAppAutoLoadContext } = await import("./auto-load");
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={emptyProps} editor={{ document: [] }} blockId="b1" />
      </McpAppAutoLoadContext.Provider>,
    );
    expect(screen.getByText(t("mcpApp.setup.emptyShared"))).toBeTruthy();
    expect(screen.queryByText(t("mcpApp.setup.draw"))).toBeNull();
  });

  it("パネル表示中は「入力を変える」が出て、押すと設定の状態に戻る（他人のノートでは出ない）", async () => {
    const props = { ...emptyProps, server: "chem", tool: "plot", resourceUri: "ui://chem/plot.html", input: '{"title":"T","xs":[1]}' };
    const deps: McpAppSetupDeps = { servers: ["chem"], loadTools: async () => TOOLS, callTool: vi.fn(), getTables: () => [] };
    render(<McpAppBlockView props={props} editor={{ document: [], updateBlock: vi.fn() }} blockId="b1" setupDeps={deps} />);
    fireEvent.click(screen.getByText(t("mcpApp.changeInput")));
    await waitFor(() => expect((screen.getAllByRole("textbox")[0] as HTMLInputElement).value).toBe("T"));
    cleanup();
    const { McpAppAutoLoadContext } = await import("./auto-load");
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={props} editor={{ document: [] }} blockId="b1" />
      </McpAppAutoLoadContext.Provider>,
    );
    expect(screen.queryByText(t("mcpApp.changeInput"))).toBeNull();
  });
});
