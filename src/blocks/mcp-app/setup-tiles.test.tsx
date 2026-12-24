// @vitest-environment jsdom
// 置いた直後の準備画面（タイル）: 出し分け・開く閉じる・自作の HTML の一覧と検索

import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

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

import { syncLocale, t } from "../../i18n";
import { setMcpAppAskAiCallback, setMcpAppUploadCallback } from "./callbacks";
import { CustomBlockSetupTiles } from "./setup-tiles";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import type { HtmlMaterialItem } from "./html-source";

const byTest = (name: string) => document.querySelector(`[data-test="${name}"]`);
const tile = (name: "Ai" | "Html" | "Tool") => byTest(`customBlockTile${name}`) as HTMLElement;

function setup(opts: { ai?: boolean; materials?: HtmlMaterialItem[]; updateBlock?: any; loadHtml?: any } = {}) {
  const editor = { isEditable: true, updateBlock: opts.updateBlock ?? vi.fn() };
  if (opts.ai !== false) setMcpAppAskAiCallback(editor, vi.fn());
  setMcpAppUploadCallback(editor, async () => ({ fileId: "up1" }) as any);
  render(
    <CustomBlockSetupTiles
      editor={editor}
      blockId="b1"
      toolSetup={<div data-testid="tool-setup" />}
      materials={opts.materials ?? []}
      loadHtml={opts.loadHtml}
    />,
  );
  return editor;
}

const many = (n: number): HtmlMaterialItem[] =>
  Array.from({ length: n }, (_, i) => ({ fileId: `f${i}`, name: i === 2 ? "Dilution Calc" : `素材${i}`, at: "2026-12-08T02:00:00.000Z" }));

afterEach(() => {
  cleanup();
  aiConfigured.value = true;
});

describe("タイルの出し分け", () => {
  it("AI が使えて受け口があれば 3 つ、無ければ 2 つ", () => {
    setup();
    expect(screen.getAllByRole("button")).toHaveLength(3);
    cleanup();
    setup({ ai: false });
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(tile("Ai")).toBeNull();
    cleanup();
    aiConfigured.value = false;
    setup();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("エディタの中では AI の入口のゲートに従い、モデル無しと分かったら描き直して AI のタイルを消す", () => {
    // 設定の値は「あり」のまま（起動直後の楽観値）。ゲートだけが変わっても追従することを確かめる
    const editor = { isEditable: true, updateBlock: vi.fn() };
    setMcpAppAskAiCallback(editor, vi.fn());
    const tiles = (ai: boolean) => (
      <AiAssistantProvider aiAvailable={ai}>
        <CustomBlockSetupTiles editor={editor} blockId="b1" toolSetup={<div />} materials={[]} />
      </AiAssistantProvider>
    );
    const { rerender } = render(tiles(true));
    expect(tile("Ai")).not.toBeNull();
    rerender(tiles(false));
    expect(tile("Ai")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });

  it("最初はどれも開いていない。押すと中身が開き、もう一度押すと閉じる", () => {
    setup();
    expect(tile("Html").getAttribute("aria-pressed")).toBe("false");
    expect(byTest("customBlockHtmlPicker")).toBeNull();
    fireEvent.click(tile("Html"));
    expect(tile("Html").getAttribute("aria-pressed")).toBe("true");
    expect(byTest("customBlockHtmlPicker")).not.toBeNull();
    fireEvent.click(tile("Html"));
    expect(byTest("customBlockHtmlPicker")).toBeNull();
    fireEvent.click(tile("Tool"));
    expect(screen.getByTestId("tool-setup")).toBeTruthy();
    // 別のタイルを押すと切り替わる
    fireEvent.click(tile("Html"));
    expect(byTest("customBlockToolSetup")!.hasAttribute("hidden")).toBe(true);
    expect(byTest("customBlockHtmlPicker")).not.toBeNull();
  });
});

describe("自作の HTML の一覧", () => {
  it("素材が無ければ「まだありません」の一文と、ファイルを選ぶボタン", () => {
    setup();
    fireEvent.click(tile("Html"));
    expect(screen.getByText(t("customBlock.picker.none"))).toBeTruthy();
    expect(screen.getByText(t("customBlock.picker.upload"))).toBeTruthy();
    expect(byTest("customBlockHtmlSearch")).toBeNull();
  });

  it("5 件までは検索欄を出さない。6 件からは検索欄と件数を出す", () => {
    setup({ materials: many(5) });
    fireEvent.click(tile("Html"));
    expect(byTest("customBlockHtmlSearch")).toBeNull();
    cleanup();
    setup({ materials: many(6) });
    fireEvent.click(tile("Html"));
    expect(byTest("customBlockHtmlSearch")).not.toBeNull();
    expect(byTest("customBlockHtmlCount")!.textContent).toBe(t("customBlock.picker.count", { n: "6" }));
  });

  it("名前の部分一致（大文字小文字を区別しない）で絞れる。当たらなければ「見つかりません」", () => {
    setup({ materials: many(8) });
    fireEvent.click(tile("Html"));
    const search = byTest("customBlockHtmlSearch") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "dilution" } });
    expect(byTest("customBlockHtmlList")!.querySelectorAll("button")).toHaveLength(1);
    expect(byTest("customBlockHtmlCount")!.textContent).toBe(t("customBlock.picker.count.one", { n: "1" }));
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText(t("customBlock.picker.noMatch"))).toBeTruthy();
  });

  it("英語では、絞り込みで 1 件になったら単数で出す", () => {
    syncLocale("en");
    try {
      setup({ materials: many(8) });
      fireEvent.click(tile("Html"));
      expect(byTest("customBlockHtmlCount")!.textContent).toBe("8 items");
      fireEvent.change(byTest("customBlockHtmlSearch")!, { target: { value: "dilution" } });
      expect(byTest("customBlockHtmlCount")!.textContent).toBe("1 item");
    } finally {
      syncLocale("ja");
    }
  });

  it("描くのは絞り込み後の先頭 200 件まで", () => {
    setup({ materials: many(250) });
    fireEvent.click(tile("Html"));
    expect(byTest("customBlockHtmlList")!.querySelectorAll("button")).toHaveLength(200);
  });

  it("素材を押すと、ブロックを自作の HTML にする", async () => {
    const updateBlock = vi.fn();
    setup({ materials: many(2), updateBlock, loadHtml: async () => "<html><title>希釈</title></html>" });
    fireEvent.click(tile("Html"));
    fireEvent.click(byTest("customBlockHtmlList")!.querySelectorAll("button")[0]);
    await vi.waitFor(() => expect(updateBlock).toHaveBeenCalled());
    const props = updateBlock.mock.calls[0][1].props;
    expect(props).toMatchObject({ source: "html", htmlFileId: "f0", tool: "希釈" });
  });
});

describe("つないだツールの欄", () => {
  it("開く前は描かない。閉じても、開き直せば入力途中の状態が残る", () => {
    const editor = { isEditable: true, updateBlock: vi.fn() };
    function Probe() {
      const [v, setV] = useState("");
      return <input data-testid="probe" value={v} onChange={(e) => setV(e.target.value)} />;
    }
    render(<CustomBlockSetupTiles editor={editor} blockId="b1" aiAvailable={false} toolSetup={<Probe />} materials={[]} />);
    expect(screen.queryByTestId("probe")).toBeNull();
    fireEvent.click(tile("Tool"));
    fireEvent.change(screen.getByTestId("probe"), { target: { value: "途中" } });
    fireEvent.click(tile("Tool"));
    expect(byTest("customBlockToolSetup")!.hasAttribute("hidden")).toBe(true);
    fireEvent.click(tile("Tool"));
    expect(byTest("customBlockToolSetup")!.hasAttribute("hidden")).toBe(false);
    expect((screen.getByTestId("probe") as HTMLInputElement).value).toBe("途中");
  });
});

describe("一覧の 200 件の上限", () => {
  it("超えたぶんは「ほか n 件」で知らせる。超えなければ出さない", () => {
    setup({ materials: many(250) });
    fireEvent.click(tile("Html"));
    expect(byTest("customBlockHtmlMore")!.textContent).toBe(t("customBlock.picker.more", { n: "50" }));
    cleanup();
    setup({ materials: many(200) });
    fireEvent.click(tile("Html"));
    expect(byTest("customBlockHtmlMore")).toBeNull();
  });
});
