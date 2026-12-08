// @vitest-environment jsdom
// カスタムブロック（自作の HTML）: 読み込み・結果を残す・共有の門・HTML の書き換わり

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

type Out = { input: Record<string, unknown>; result: unknown };
const panelSpy = vi.hoisted(() => ({ onOutput: null as null | ((o: Out) => void), html: "" }));
vi.mock("../../features/mcp-apps/McpAppPanel", () => ({
  McpAppPanel: ({ htmlSource }: { htmlSource?: { html: string; onOutput?: (o: Out) => void } }) => {
    panelSpy.onOutput = htmlSource?.onOutput ?? null;
    panelSpy.html = htmlSource?.html ?? "";
    return <div data-testid="panel" />;
  },
  McpAppPanelNotice: () => null,
}));
vi.mock("../../features/asset-browser/media-index", () => ({ getLatestMediaIndex: () => null }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));

import { t } from "../../i18n";
import { McpAppAutoLoadContext } from "./auto-load";
import { HtmlBlockView } from "./html-source";
import { sha256Hex } from "../../features/custom-blocks/html-block";

const HTML = '<html><script type="application/json" id="graphium-block">{"name":"秤量表"}</script></html>';
const base = { source: "html", htmlFileId: "f1", htmlSha256: "", tool: "", input: "{}", result: "" };

afterEach(() => {
  cleanup();
  panelSpy.onOutput = null;
});

describe("HtmlBlockView", () => {
  it("素材の HTML を読み、書き置きの名前を見出しに出して枠に渡す", async () => {
    render(<HtmlBlockView props={base} canEdit loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(panelSpy.html).toBe(HTML);
    expect(screen.getByText(/秤量表/)).toBeTruthy();
  });

  it("画面が結果を知らせたら「この結果を残す」で input・result・ハッシュを保存する", async () => {
    const updateBlock = vi.fn();
    render(<HtmlBlockView props={base} canEdit editor={{ updateBlock }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(screen.queryByText(t("customBlock.html.keep"))).toBeNull();
    act(() => panelSpy.onOutput?.({ input: { a: 1 }, result: [{ x: 1 }] }));
    fireEvent.click(screen.getByText(t("customBlock.html.keep")));
    expect(updateBlock).toHaveBeenCalledTimes(1);
    const props = updateBlock.mock.calls[0][1].props;
    expect(JSON.parse(props.input)).toEqual({ a: 1 });
    expect(JSON.parse(props.result).structuredContent).toEqual({ rows: [{ x: 1 }] });
    expect(props.htmlSha256).toBe(await sha256Hex(HTML));
  });

  it("残してあるものと同じ中身なら「この結果を残す」は出さない", async () => {
    const props = {
      ...base,
      input: '{"a":1}',
      result: JSON.stringify({ content: [], structuredContent: { rows: [{ x: 1 }] } }),
    };
    render(<HtmlBlockView props={props} canEdit editor={{ updateBlock: vi.fn() }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    act(() => panelSpy.onOutput?.({ input: { a: 1 }, result: [{ x: 1 }] }));
    expect(screen.queryByText(t("customBlock.html.keep"))).toBeNull();
  });

  it("書き換えられない（他人のノート・読み取り専用）では「この結果を残す」を出さない", async () => {
    render(<HtmlBlockView props={base} canEdit={false} loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    act(() => panelSpy.onOutput?.({ input: { a: 1 }, result: [] }));
    expect(screen.queryByText(t("customBlock.html.keep"))).toBeNull();
  });

  it("共有の画面では、押すまで HTML を読まない", async () => {
    const loadHtml = vi.fn(async () => HTML);
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <HtmlBlockView props={base} canEdit={false} loadHtml={loadHtml} />
      </McpAppAutoLoadContext.Provider>,
    );
    expect(loadHtml).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    await screen.findByTestId("panel");
    expect(loadHtml).toHaveBeenCalledWith("f1");
  });

  it("HTML が結果を残したときから書き換わっていたら知らせる", async () => {
    render(<HtmlBlockView props={{ ...base, htmlSha256: "0".repeat(64) }} canEdit loadHtml={async () => HTML} />);
    await waitFor(() => expect(screen.getByText(t("customBlock.html.changed"))).toBeTruthy());
  });

  it("読めないときは説明 1 行で、枠は出さない", async () => {
    render(<HtmlBlockView props={base} canEdit loadHtml={async () => { throw new Error("x"); }} />);
    await waitFor(() => expect(screen.getByText(t("customBlock.html.loadFailed"))).toBeTruthy());
    expect(screen.queryByTestId("panel")).toBeNull();
  });

  it("見出し: アイコン・名前・「自作の HTML」のラベル。残していない結果があれば「この結果を残す」が文字つきで出る", async () => {
    render(<HtmlBlockView props={base} canEdit editor={{ updateBlock: vi.fn() }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    const caption = document.querySelector('[data-test="customBlockCaption"]')!;
    expect(caption.textContent).toContain("秤量表");
    expect(caption.textContent).toContain(t("customBlock.html.label"));
    act(() => panelSpy.onOutput?.({ input: { a: 1 }, result: [{ x: 1 }] }));
    const keep = screen.getByText(t("customBlock.html.keep")).closest("button")!;
    expect(keep.getAttribute("title")).toBe(t("customBlock.html.keepHint"));
    fireEvent.click(keep);
    expect(screen.getByRole("status").textContent).toBe(t("customBlock.html.kept"));
  });

  it("結果を残してあれば「表をノートに取り出す」が丸いアイコンで出る。書き換えられないと出ない", async () => {
    const result = JSON.stringify({ content: [], structuredContent: { rows: [{ x: 1 }] } });
    render(<HtmlBlockView props={{ ...base, result }} canEdit editor={{ insertBlocks: vi.fn() }} blockId="b1" loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    const btn = screen.getByLabelText(t("mcpApp.extract.table"));
    expect(btn.getAttribute("data-tooltip")).toBe(t("mcpApp.extract.table"));
    cleanup();
    render(<HtmlBlockView props={{ ...base, result }} canEdit={false} loadHtml={async () => HTML} />);
    await screen.findByTestId("panel");
    expect(screen.queryByLabelText(t("mcpApp.extract.table"))).toBeNull();
  });

  it("HTML が変わった注意は、見出しの行の中の小さなラベル（role=note）", async () => {
    render(<HtmlBlockView props={{ ...base, htmlSha256: "0".repeat(64) }} canEdit loadHtml={async () => HTML} />);
    const note = await screen.findByRole("note");
    expect(note.textContent).toBe(t("customBlock.html.changed"));
    expect(document.querySelector('[data-test="customBlockCaption"]')!.contains(note)).toBe(true);
  });
});
