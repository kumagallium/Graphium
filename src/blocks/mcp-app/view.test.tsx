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

  it("壊れた props は共有の画面でも説明 1 行（ボタンは出さない）", () => {
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={{ ...props, resourceUri: "https://x" }} />
      </McpAppAutoLoadContext.Provider>,
    );
    expect(screen.queryByText(t("mcpApp.gateOpen"))).toBeNull();
  });
});
