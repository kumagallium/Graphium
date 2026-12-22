// @vitest-environment jsdom
// 図のブロックの「入力の出どころ」と「描いたサーバーの版」: 残す・読む・表と照らす・描き直す

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../../features/mcp-apps/McpAppPanel", () => ({
  McpAppPanel: () => <div data-testid="panel" />,
  McpAppPanelNotice: () => null,
}));
vi.mock("../../features/asset-browser/media-index", () => ({ getLatestMediaIndex: () => null }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));

import { t } from "../../i18n";
import { sha256Hex } from "../../features/custom-blocks/html-block";
import { parseServerReport, stringifyServerReport, toServerReport } from "../../lib/mcp-server-report";
import { McpAppBlockView } from "./view";
import type { McpAppSetupDeps } from "./setup";
import { checkInputSources, findColumn, makeInputSource, parseInputSources, stringifyInputSources, type InputSource } from "./input-sources";

const cell = (text: string) => [{ type: "text", text, styles: {} }];
/** BlockNote の table ブロック（1 行目が見出し） */
const tableBlock = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
  children: [],
});

const TOOLS = [
  {
    name: "plot",
    title: "散布図",
    readOnly: true,
    resourceUri: "ui://chem/plot.html",
    inputSchema: { type: "object", required: ["xs"], properties: { title: { type: "string" }, xs: { type: "array", items: { type: "number" } } } },
  },
];

afterEach(() => cleanup());

describe("出どころの読み書き", () => {
  it("作って残した出どころは、読み直すと同じになる", async () => {
    const s = await makeInputSource({ field: "xs", block: "t1", column: "x", col: 0, numeric: true, text: "1\n2" });
    expect(s.sha).toBe(await sha256Hex("1\n2"));
    expect(parseInputSources(stringifyInputSources([s]))).toEqual([s]);
  });

  it("空なら \"\"。形が合わない・版が違う・壊れた JSON は捨てる", async () => {
    expect(stringifyInputSources([])).toBe("");
    expect(parseInputSources("")).toEqual([]);
    expect(parseInputSources("{")).toEqual([]);
    expect(parseInputSources(JSON.stringify({ v: 2, sources: [] }))).toEqual([]);
    const good = await makeInputSource({ field: "xs", block: "t1", column: "x", col: 0, numeric: true, text: "1" });
    const bad = [{ ...good, sha: "zz" }, { ...good, field: "" }, { ...good, col: -1 }, { ...good, field: "xs" }];
    expect(parseInputSources(JSON.stringify({ v: 1, sources: [good, ...bad] }))).toEqual([good]);
  });

  it("列は見出しで探し、同じ見出しが複数あれば記録した位置に近いほう。見出しが無ければ位置で探す", () => {
    const data = { headers: ["x", "y", "x"], rows: [] };
    expect(findColumn(data, { column: "x", col: 2 })).toBe(2);
    expect(findColumn(data, { column: "x", col: 0 })).toBe(0);
    expect(findColumn(data, { column: "z", col: 0 })).toBe(-1);
    expect(findColumn(data, { column: "", col: 1 })).toBe(1);
    expect(findColumn(data, { column: "", col: 5 })).toBe(-1);
  });
});

describe("表と照らす", () => {
  const source = (text: string, over: Partial<InputSource> = {}) =>
    makeInputSource({ field: "xs", block: "t1", column: "x", col: 0, numeric: true, text, ...over });

  it("値が同じなら same、変わったら changed と表の今の値、表か列が無ければ missing", async () => {
    const doc = [tableBlock("t1", [["x"], ["1"], ["2"]])];
    expect((await checkInputSources(doc, [await source("1\n2")]))[0].state).toBe("same");
    const changed = (await checkInputSources(doc, [await source("1\n3")]))[0];
    expect(changed).toMatchObject({ state: "changed", text: "1\n2" });
    expect((await checkInputSources([], [await source("1\n2")]))[0].state).toBe("missing");
    expect((await checkInputSources(doc, [await source("1\n2", { column: "y" })]))[0].state).toBe("missing");
  });

  it("入力を渡すと、欄の値が記録のハッシュと合わない出どころは inputMismatch（表と同じでも「同じ」と出さない）", async () => {
    const doc = [tableBlock("t1", [["x"], ["1"], ["2"]])];
    const s = await source("1\n2");
    expect((await checkInputSources(doc, [s], { xs: [1, 2] }))[0].state).toBe("same");
    expect((await checkInputSources(doc, [s], { xs: [9, 9] }))[0].state).toBe("inputMismatch");
    expect((await checkInputSources(doc, [s], {}))[0].state).toBe("inputMismatch");
  });

  it("列を入れ替えても、見出しで同じ列を見つける", async () => {
    const doc = [tableBlock("t1", [["y", "x"], ["9", "1"], ["9", "2"]])];
    expect((await checkInputSources(doc, [await source("1\n2")]))[0].state).toBe("same");
  });
});

describe("サーバーの名乗り", () => {
  it("版が無ければ残さない。制御文字を落とし、長さを切る", () => {
    expect(toServerReport({ name: "huitu-mcp" })).toBeNull();
    expect(toServerReport({ name: "a\u0007b", version: "0.2.1" })).toEqual({ name: "ab", version: "0.2.1" });
    // 表示の順を変える文字・幅のない文字・C1 制御文字も落とす
    expect(toServerReport({ name: "\u202eevil\u200b\u0085x", version: "1\u2066" })).toEqual({ name: "evilx", version: "1" });
    expect(toServerReport({ name: "x".repeat(300), version: "1" })?.name.length).toBe(100);
    expect(parseServerReport(stringifyServerReport({ name: "huitu-mcp", version: "0.2.1" }))).toEqual({ name: "huitu-mcp", version: "0.2.1" });
    expect(parseServerReport("{")).toBeNull();
    expect(stringifyServerReport(null)).toBe("");
  });
});

/** 置いた直後のブロックで「つないだツール」を開き、サーバーと道具を選ぶ */
async function openSetup(deps: McpAppSetupDeps, doc: unknown[]) {
  const updateBlock = vi.fn();
  const emptyProps = { server: "", tool: "", resourceUri: "", input: "{}", result: "", resultOmitted: false, snapshotFileId: "" };
  render(<McpAppBlockView props={emptyProps} editor={{ document: doc, updateBlock }} blockId="b1" setupDeps={deps} />);
  fireEvent.click(document.querySelector('[data-test="customBlockTileTool"]')!);
  fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "chem" } });
  await screen.findByRole("option", { name: "散布図" });
  fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "plot" } });
  await screen.findByText(t("mcpApp.setup.fromTable"));
  return updateBlock;
}

describe("「描く」で残すもの", () => {
  const doc = [tableBlock("t1", [["x"], ["1"], ["2"]])];
  const deps = (over: Partial<McpAppSetupDeps> = {}): McpAppSetupDeps => ({
    servers: ["chem"],
    loadTools: async () => TOOLS,
    callTool: vi.fn(async () => ({ content: [] })),
    getTables: () => [{ id: "t1", kind: "table", label: "", ordinal: 1, data: { headers: ["x"], rows: [["1"], ["2"]] } }],
    ...over,
  });

  it("表の列から入れてそのまま描くと、出どころと名乗りを残す", async () => {
    const callToolWithServer = vi.fn(async () => ({ result: { content: [] }, serverReport: { name: "huitu-mcp", version: "0.2.1" } }));
    const updateBlock = await openSetup(deps({ callToolWithServer }), doc);
    fireEvent.click(screen.getByText(t("mcpApp.setup.fromTable")));
    fireEvent.click(screen.getByText(t("mcpApp.setup.pickApply")));
    fireEvent.click(screen.getByText(t("mcpApp.setup.draw")));
    await waitFor(() => expect(updateBlock).toHaveBeenCalled());
    expect(callToolWithServer).toHaveBeenCalledWith("chem", "plot", { xs: [1, 2] });
    const props = (updateBlock.mock.calls[0][1] as { props: Record<string, unknown> }).props;
    expect(parseInputSources(props.inputSources)).toEqual([
      { field: "xs", block: "t1", column: "x", col: 0, numeric: true, sha: await sha256Hex("1\n2") },
    ]);
    expect(parseServerReport(props.serverReport)).toEqual({ name: "huitu-mcp", version: "0.2.1" });
  });

  it("表から入れたあとで欄を手で直したら、出どころは残さない（名乗りが無ければ版も残さない）", async () => {
    const updateBlock = await openSetup(deps(), doc);
    fireEvent.click(screen.getByText(t("mcpApp.setup.fromTable")));
    fireEvent.click(screen.getByText(t("mcpApp.setup.pickApply")));
    const area = screen.getAllByRole("textbox").find((x) => (x as HTMLTextAreaElement).value === "1\n2") as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: "1\n2\n3" } });
    fireEvent.click(screen.getByText(t("mcpApp.setup.draw")));
    await waitFor(() => expect(updateBlock).toHaveBeenCalled());
    const props = (updateBlock.mock.calls[0][1] as { props: Record<string, unknown> }).props;
    expect(props.inputSources).toBe("");
    expect(props.serverReport).toBe("");
  });
});

describe("描いたあとの照合と描き直し", () => {
  it("表が変わったら印を出し、「描き直す」で表の今の値が入った欄を開く", async () => {
    const src = await makeInputSource({ field: "xs", block: "t1", column: "x", col: 0, numeric: true, text: "1\n2" });
    const props = {
      server: "chem",
      tool: "plot",
      resourceUri: "ui://chem/plot.html",
      input: '{"xs":[1,2]}',
      result: "",
      resultOmitted: false,
      snapshotFileId: "",
      inputSources: stringifyInputSources([src]),
      serverReport: stringifyServerReport({ name: "huitu-mcp", version: "0.2.1" }),
    };
    let listener: (() => void) | null = null;
    const editor = {
      document: [tableBlock("t1", [["x"], ["1"], ["2"]])] as unknown[],
      updateBlock: vi.fn(),
      onChange: (cb: () => void) => {
        listener = cb;
        return () => (listener = null);
      },
    };
    const deps: McpAppSetupDeps = { servers: ["chem"], loadTools: async () => TOOLS, callTool: vi.fn(), getTables: () => [] };
    render(<McpAppBlockView props={props} editor={editor} blockId="b1" setupDeps={deps} />);
    expect((await screen.findByTestId("panel")) && document.querySelector('[data-test="mcpAppSourceNote"]')).toBeTruthy();
    // 表は同じ: 印は出ない
    // 名乗りはすぐ出る。出どころは照らし終えてから足される（確かめる前には出さない）
    await waitFor(() => {
      const line = document.querySelector('[data-test="mcpAppSourceLine"]')?.textContent ?? "";
      expect(line).toContain("huitu-mcp 0.2.1");
      expect(line).toContain("xs ←");
    });
    expect(document.querySelector('[data-test="mcpAppSourceChanged"]')).toBeNull();

    // 表を直す → 間を置いて照らし直し、印が出る
    vi.useFakeTimers();
    editor.document = [tableBlock("t1", [["x"], ["1"], ["5"]])];
    act(() => listener?.());
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    vi.useRealTimers();
    await waitFor(() => expect(document.querySelector('[data-test="mcpAppSourceChanged"]')).not.toBeNull());

    fireEvent.click(screen.getByText(t("mcpApp.source.redraw")));
    await waitFor(() => expect(screen.queryAllByRole("textbox").some((x) => (x as HTMLTextAreaElement).value === "1\n5")).toBe(true), { timeout: 3000 });
  });

  it("他人のノート（読み込み門が閉じた画面）では照らさない", async () => {
    const { McpAppAutoLoadContext } = await import("./auto-load");
    const src = await makeInputSource({ field: "xs", block: "t1", column: "x", col: 0, numeric: true, text: "9" });
    const props = { server: "chem", tool: "plot", resourceUri: "ui://chem/plot.html", input: '{"xs":[9]}', result: "", resultOmitted: false, snapshotFileId: "", inputSources: stringifyInputSources([src]) };
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={props} editor={{ document: [tableBlock("t1", [["x"], ["1"]])] }} blockId="b1" />
      </McpAppAutoLoadContext.Provider>,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector('[data-test="mcpAppSourceChanged"]')).toBeNull();
  });
});
