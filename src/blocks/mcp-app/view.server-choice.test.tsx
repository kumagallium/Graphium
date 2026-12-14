// @vitest-environment jsdom
// mcpApp ブロックが描く接続: 名前 → 手掛かりが一意 → 利用者が選ぶ（自動で別の接続へ向かない）

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// サーバー側が画面を返せる接続の名前（それ以外は「読めない」）
const reachable = vi.hoisted(() => ({ names: new Set<string>() }));
const drawnWith = vi.hoisted(() => vi.fn());
vi.mock("../../features/mcp-apps/McpAppPanel", () => ({
  McpAppPanel: ({ panel, renderUnavailable }: any) => {
    drawnWith(panel.server);
    if (!reachable.names.has(panel.server)) return <>{renderUnavailable?.("resource-failed")}</>;
    return <div data-testid="panel">{panel.server}</div>;
  },
  McpAppPanelNotice: () => <div data-testid="notice" />,
}));
vi.mock("../../features/asset-browser/media-index", () => ({ getLatestMediaIndex: () => null }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));
const servers = vi.hoisted(() => ({ list: [] as any[] }));
vi.mock("../../features/settings/store", async (orig) => {
  const actual = await orig<typeof import("../../features/settings/store")>();
  return { ...actual, getEnabledMcpServers: () => servers.list, getMcpServers: () => servers.list };
});

import { t } from "../../i18n";
import { McpAppAutoLoadContext } from "./auto-load";
import { McpAppBlockView } from "./view";
import { serverHintOf } from "../../features/mcp-apps/server-identity";
import type { McpServerEntry } from "../../features/settings/store";

const remote = (name: string, url: string): McpServerEntry => ({ id: name, name, enabled: true, type: "remote", url, transport: "streamable-http" });
const base = {
  server: "pdf-server",
  tool: "show_pdf",
  resourceUri: "ui://pdf/view.html",
  input: '{"url":"https://example.test/a.pdf"}',
  result: "",
  resultOmitted: false,
  snapshotFileId: "",
};

beforeEach(() => {
  reachable.names = new Set();
  servers.list = [];
});
afterEach(() => {
  cleanup();
  drawnWith.mockClear();
});

describe("McpAppBlockView の接続の引き当て", () => {
  it("名前を変えた接続でも、手掛かりが一意に一致すれば自動で描く（書き換えはしない）", async () => {
    const renamed = remote("pdf", "https://pdf.example.test/mcp");
    servers.list = [renamed, remote("other", "https://other.example.test/mcp")];
    reachable.names = new Set(["pdf"]);
    const serverHint = await serverHintOf(renamed);
    const editor = { isEditable: true, updateBlock: vi.fn() };
    render(<McpAppBlockView props={{ ...base, serverHint }} editor={editor} blockId="b1" />);
    expect((await screen.findByTestId("panel")).textContent).toBe("pdf");
    expect(screen.getByText(t("mcpApp.server.openedByHint", { saved: "pdf-server", current: "pdf" }))).toBeTruthy();
    expect(drawnWith).not.toHaveBeenCalledWith("other");
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });

  it("手掛かりが 2 つに一致したら自動で選ばず、選んだ接続で描く。自分のノートでは名前と手掛かりを書き戻す", async () => {
    const a = remote("pdf-a", "https://pdf.example.test/mcp");
    const b = remote("pdf-b", "https://pdf.example.test/mcp?profile=2");
    servers.list = [a, b];
    reachable.names = new Set(["pdf-a", "pdf-b"]);
    const serverHint = await serverHintOf(a);
    const editor = { isEditable: true, updateBlock: vi.fn(), getBlock: () => ({ props: { server: "pdf-server" } }) };
    render(<McpAppBlockView props={{ ...base, serverHint }} editor={editor} blockId="b1" />);
    await waitFor(() => expect(screen.getByText(t("mcpApp.server.chooseSeveral", { server: "pdf-server" }))).toBeTruthy());
    // 保存した名前で試しただけで、ほかの接続へは向いていない
    expect(drawnWith).not.toHaveBeenCalledWith("pdf-a");
    expect(drawnWith).not.toHaveBeenCalledWith("pdf-b");
    fireEvent.click(screen.getByLabelText("pdf-b"));
    fireEvent.click(screen.getByText(t("mcpApp.server.open")));
    expect((await screen.findByTestId("panel")).textContent).toBe("pdf-b");
    await waitFor(() =>
      expect(editor.updateBlock).toHaveBeenCalledWith("b1", { type: "mcpApp", props: { server: "pdf-b", serverHint } }),
    );
  });

  it("手掛かりの無い前からのブロックも、読めなければ選べる。他人のノートでは書き戻さない", async () => {
    servers.list = [remote("mine", "https://mine.example.test/mcp")];
    reachable.names = new Set(["mine"]);
    const editor = { isEditable: false, updateBlock: vi.fn() };
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={base} editor={editor} blockId="b1" />
      </McpAppAutoLoadContext.Provider>,
    );
    // 共有のノートは押すまで何もしない
    expect(drawnWith).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    await waitFor(() => expect(screen.getByText(t("mcpApp.server.chooseMissing", { server: "pdf-server" }))).toBeTruthy());
    expect(screen.getByText(t("mcpApp.server.sessionNote"))).toBeTruthy();
    // 何も押さずに描いたのは保存した名前だけ
    expect(drawnWith).not.toHaveBeenCalledWith("mine");
    fireEvent.click(screen.getByLabelText("mine"));
    fireEvent.click(screen.getByText(t("mcpApp.server.open")));
    expect((await screen.findByTestId("panel")).textContent).toBe("mine");
    expect(editor.updateBlock).not.toHaveBeenCalled();
  });

  it("他人のノートでは、手掛かりが一意に一致しても自動では向かず、印を付けて選ばせる", async () => {
    const mine = remote("mine", "https://pdf.example.test/mcp");
    servers.list = [mine, remote("other", "https://other.example.test/mcp")];
    reachable.names = new Set(["mine", "other"]);
    const serverHint = await serverHintOf(mine);
    render(
      <McpAppAutoLoadContext.Provider value={false}>
        <McpAppBlockView props={{ ...base, serverHint }} editor={{ isEditable: false, updateBlock: vi.fn() }} blockId="b1" />
      </McpAppAutoLoadContext.Provider>,
    );
    fireEvent.click(screen.getByText(t("mcpApp.gateOpen")));
    await waitFor(() => expect(screen.getByText(t("mcpApp.server.chooseSeveral", { server: "pdf-server" }))).toBeTruthy());
    expect(drawnWith).not.toHaveBeenCalledWith("mine");
    expect(screen.queryByTestId("panel")).toBeNull();
  });

  it("選んだあとで保存名が変わったら（入力を変える等）、前の選択は使わず名前の一致に従う", async () => {
    servers.list = [remote("a", "https://a.example.test/mcp"), remote("b", "https://b.example.test/mcp")];
    reachable.names = new Set(["a", "b"]);
    const editor = { isEditable: false, updateBlock: vi.fn() };
    const view = render(<McpAppBlockView props={base} editor={editor} blockId="b1" />);
    await waitFor(() => expect(screen.getByText(t("mcpApp.server.open"))).toBeTruthy());
    fireEvent.click(screen.getByLabelText("a"));
    fireEvent.click(screen.getByText(t("mcpApp.server.open")));
    expect((await screen.findByTestId("panel")).textContent).toBe("a");
    view.rerender(<McpAppBlockView props={{ ...base, server: "b" }} editor={editor} blockId="b1" />);
    expect((await screen.findByTestId("panel")).textContent).toBe("b");
  });

  it("名前が一致すれば今までどおり（手掛かりは計算しない）", async () => {
    servers.list = [remote("pdf-server", "https://pdf.example.test/mcp")];
    reachable.names = new Set(["pdf-server"]);
    render(<McpAppBlockView props={base} />);
    expect((await screen.findByTestId("panel")).textContent).toBe("pdf-server");
    expect(document.querySelector("[data-test=mcpAppServerOpenedAs]")).toBeNull();
  });

  it("サーバー側だけが知る接続（設定に無い名前）は、まず保存した名前で描く", async () => {
    servers.list = [remote("mine", "https://mine.example.test/mcp")];
    reachable.names = new Set(["pdf-server"]);
    render(<McpAppBlockView props={base} />);
    expect((await screen.findByTestId("panel")).textContent).toBe("pdf-server");
  });
});
