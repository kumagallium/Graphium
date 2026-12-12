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
import { mcpAppCwdProblem, type McpAppSetupDeps } from "./setup";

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
  // 置いた直後は作り方を選ぶタイル。「つないだツール」を開くと設定の欄が出る
  fireEvent.click(document.querySelector('[data-test="customBlockTileTool"]')!);
  return { updateBlock, callTool };
}

afterEach(() => cleanup());

describe("サーバーを選ぶ前", () => {
  it("「ツールを読み込んでいます」は出さない（まだ何も読んでいない）", () => {
    const loadTools = vi.fn(async () => TOOLS);
    setup({ loadTools });
    expect(screen.queryByText(t("mcpApp.setup.toolsLoading"))).toBeNull();
    expect(loadTools).not.toHaveBeenCalled();
  });
});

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
    expect(screen.queryByLabelText(t("mcpApp.changeInput"))).toBeNull();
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
    fireEvent.click(screen.getByLabelText(t("mcpApp.changeInput")));
    await waitFor(() => expect((screen.getAllByRole("textbox")[0] as HTMLInputElement).value).toBe("T"));
    cleanup();
    const { McpAppAutoLoadContext } = await import("./auto-load");
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={props} editor={{ document: [] }} blockId="b1" />
      </McpAppAutoLoadContext.Provider>,
    );
    expect(screen.queryByLabelText(t("mcpApp.changeInput"))).toBeNull();
  });
});

describe("McpAppBlockView の「AI に頼む」", () => {
  const askBox = () => screen.getByRole("textbox", { name: t("mcpApp.ask.label") });

  async function pickTool() {
    await pickServer();
    fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "plot" } });
    await screen.findByText(t("mcpApp.setup.draw"));
  }

  it("AI のモデルが無い（fillArgs を渡さない）ときは出さない", async () => {
    setup();
    await pickTool();
    expect(screen.queryByRole("textbox", { name: t("mcpApp.ask.label") })).toBeNull();
  });

  it("一言で欄を埋めるだけで呼ばない。「描く」で呼び、どの一言・モデル・引数かをブロックに残す", async () => {
    const fillArgs = vi.fn(async () => ({ args: { title: "温度", xs: [1, 2] }, missing: [], model: "light" }));
    const { updateBlock, callTool } = setup({ fillArgs, askModel: "light" });
    await pickTool();
    fireEvent.change(askBox(), { target: { value: "温度を 1 と 2 で" } });
    fireEvent.click(screen.getByText(t("mcpApp.ask.fill")));
    await screen.findByText(t("mcpApp.ask.filled", { model: "light" }));
    expect(fillArgs).toHaveBeenCalledWith("chem", "plot", "温度を 1 と 2 で");
    expect(callTool).not.toHaveBeenCalled();
    expect(JSON.parse(document.querySelector("pre")!.textContent!)).toEqual({ title: "温度", xs: [1, 2] });
    fireEvent.click(screen.getByText(t("mcpApp.setup.draw")));
    await waitFor(() => expect(updateBlock).toHaveBeenCalled());
    expect(callTool).toHaveBeenCalledWith("chem", "plot", { title: "温度", xs: [1, 2] });
    const props = (updateBlock.mock.calls[0] as [string, { props: Record<string, unknown> }])[1].props;
    expect(JSON.parse(String(props.aiFill))).toMatchObject({ request: "温度を 1 と 2 で", model: "light", args: { title: "温度", xs: [1, 2] } });
  });

  it("AI に頼まずに描いたら記録は空にする", async () => {
    const { updateBlock } = setup({ fillArgs: vi.fn(), askModel: "light" });
    await pickTool();
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "T" } });
    fireEvent.change(screen.getAllByRole("textbox")[2], { target: { value: "1" } });
    fireEvent.click(screen.getByText(t("mcpApp.setup.draw")));
    await waitFor(() => expect(updateBlock).toHaveBeenCalled());
    expect((updateBlock.mock.calls[0] as [string, { props: Record<string, unknown> }])[1].props.aiFill).toBe("");
  });

  it("schema に合わない値が返っても欄に入れない", async () => {
    const fillArgs = vi.fn(async () => ({ args: { title: "T", secret: "x" }, missing: [], model: "light" }));
    setup({ fillArgs });
    await pickTool();
    fireEvent.change(askBox(), { target: { value: "x" } });
    fireEvent.click(screen.getByText(t("mcpApp.ask.fill")));
    expect((await screen.findByRole("alert")).textContent).toBe(t("mcpApp.ask.mismatch"));
    expect((screen.getAllByRole("textbox")[1] as HTMLInputElement).value).toBe("");
  });

  it("サーバーが FILL_MISMATCH を返したら、その文言を出す。必須の欠けは名前を添える", async () => {
    const err = Object.assign(new Error("x"), { code: "FILL_MISMATCH" });
    const fillArgs = vi.fn().mockRejectedValueOnce(err).mockResolvedValueOnce({ args: { title: "T" }, missing: ["xs"], model: "light" });
    setup({ fillArgs });
    await pickTool();
    fireEvent.change(askBox(), { target: { value: "x" } });
    fireEvent.click(screen.getByText(t("mcpApp.ask.fill")));
    expect((await screen.findByRole("alert")).textContent).toBe(t("mcpApp.ask.mismatch"));
    fireEvent.click(screen.getByText(t("mcpApp.ask.fill")));
    await screen.findByText(t("mcpApp.ask.missing", { names: "xs" }));
    expect((screen.getByText(t("mcpApp.setup.draw")) as HTMLButtonElement).disabled).toBe(true);
  });

  it("パネルの見出しの下に、どの一言からどのモデルが埋めたかを 1 行出す（壊れた記録は出さない）", () => {
    const base = { ...emptyProps, server: "chem", tool: "plot", resourceUri: "ui://chem/plot.html", input: '{"title":"T","xs":[1]}' };
    const aiFill = JSON.stringify({ request: "温度を描いて", model: "light", args: { title: "T" }, at: "2026-12-07T00:00:00.000Z" });
    render(<McpAppBlockView props={{ ...base, aiFill }} editor={{ document: [] }} blockId="b1" setupDeps={{ servers: [], loadTools: async () => [], callTool: vi.fn(), getTables: () => [] }} />);
    expect(screen.getByText(t("mcpApp.aiFillNote", { request: "温度を描いて", model: "light" }))).toBeTruthy();
    cleanup();
    render(<McpAppBlockView props={{ ...base, aiFill: '{"request":1}' }} editor={{ document: [] }} blockId="b1" />);
    expect(document.querySelector('[data-test="mcpAppAiFillNote"]')).toBeNull();
  });
});

describe("道具の一覧が作業フォルダ（cwd）で失敗したとき", () => {
  it("cwd が原因なら、その旨とサーバーの理由を出す（一般の「読み込めませんでした」は出さない）", async () => {
    const detail = 'The working folder (cwd) was not found: "/path/to/e4m-mcp/e4m-materials"';
    setup({ loadTools: async () => Promise.reject(Object.assign(new Error("MCP Apps API error 500"), { detail })) });
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "chem" } });
    const box = await screen.findByText(t("mcpApp.setup.toolsFailedCwd", { server: "chem" }));
    expect(box).toBeTruthy();
    expect(screen.getByText(detail)).toBeTruthy();
    expect(screen.queryByText(t("mcpApp.setup.toolsFailed", { server: "chem" }))).toBeNull();
  });

  it("ほかの理由なら、その理由（サーバーの言葉）を出す", async () => {
    const detail = "Connection closed. The server's last output: python: No module named e4m_materials";
    setup({ loadTools: async () => Promise.reject(Object.assign(new Error("x"), { detail })) });
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "chem" } });
    expect(await screen.findByText(t("mcpApp.setup.toolsFailedReason", { server: "chem" }))).toBeTruthy();
    expect(screen.getByText(detail)).toBeTruthy();
  });

  it("理由が無ければ、これまでどおりの 1 行", async () => {
    setup({ loadTools: async () => Promise.reject(new Error("x")) });
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "chem" } });
    expect(await screen.findByText(t("mcpApp.setup.toolsFailed", { server: "chem" }))).toBeTruthy();
  });

  it("「もう一度読み込む」で、サーバーを選び直さずに読み直せる（設定を直したあと）", async () => {
    let calls = 0;
    const loadTools = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error("x"), { detail: "Connection closed" });
      return [];
    });
    setup({ loadTools });
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "chem" } });
    fireEvent.click(await screen.findByText(t("mcpApp.setup.reloadTools")));
    expect(await screen.findByText(t("mcpApp.setup.noTools"))).toBeTruthy();
    expect(loadTools).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(t("mcpApp.setup.reloadTools"))).toBeNull();
  });

  it("mcpAppCwdProblem は detail が cwd の文のときだけ返す", () => {
    expect(mcpAppCwdProblem({ detail: "The working folder (cwd) is not a folder: \"/a\"" })).toContain("cwd");
    expect(mcpAppCwdProblem({ detail: "Connection closed" })).toBeNull();
    expect(mcpAppCwdProblem(new Error("The working folder (cwd) was not found"))).toBeNull();
    expect(mcpAppCwdProblem(null)).toBeNull();
  });
});

describe("複数行の入力（楽譜などの長い文字列）", () => {
  const SHEET_TOOL = {
    name: "play",
    title: "Play Sheet Music",
    description: "",
    readOnly: true,
    resourceUri: "ui://music/play.html",
    inputSchema: {
      type: "object",
      required: ["abcNotation"],
      properties: { abcNotation: { type: "string" }, voice: { type: "string", format: "uri" } },
    },
  };
  const ABC = "X:1\nT:Scale\nM:4/4\nK:C\nCDEF|GABc|";

  it("文字列の欄は複数行の欄になり、format 付きは 1 行のまま。改行を保って道具へ渡る", async () => {
    const { callTool } = setup({ loadTools: async () => [SHEET_TOOL] });
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "chem" } });
    fireEvent.change(await screen.findByDisplayValue(t("mcpApp.setup.choose")), { target: { value: "play" } });
    await waitFor(() => expect(document.querySelector('[data-test="mcpAppMultilineField"]')).toBeTruthy());
    const area = document.querySelector('[data-test="mcpAppMultilineField"]');
    expect(area?.tagName).toBe("TEXTAREA");
    expect(document.querySelectorAll('[data-test="mcpAppMultilineField"]').length).toBe(1);
    fireEvent.change(area!, { target: { value: ABC } });
    // Enter は欄の中で改行のまま（描かない）。⌘Enter で描く
    fireEvent.keyDown(area!, { key: "Enter" });
    expect(callTool).not.toHaveBeenCalled();
    fireEvent.keyDown(area!, { key: "Enter", metaKey: true });
    await waitFor(() => expect(callTool).toHaveBeenCalledWith("chem", "play", { abcNotation: ABC }));
  });
});
