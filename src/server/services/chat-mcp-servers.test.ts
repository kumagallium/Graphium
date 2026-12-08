// 接続先の一覧の絞り込み: disabled_tools は Registry 由来にだけ効き、同名の手動登録は隠さない

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context } from "hono";

const manual = vi.fn();
const registry = vi.fn();

vi.mock("./env.js", () => ({
  getManualMcpServers: () => manual(),
  getRegistryUrl: () => "http://registry.example",
  getRegistryKey: () => "",
}));
vi.mock("./registry.js", () => ({
  fetchRegistryServers: async () => registry(),
  buildMCPUrl: (s: { name: string }) => `http://registry.example/${s.name}`,
  detectTransport: () => "sse",
}));

const { buildChatMcpServers } = await import("./chat-mcp-servers.js");
const c = {} as Context;

beforeEach(() => {
  manual.mockReturnValue([{ id: "m1", type: "stdio", name: "e4m-materials", command: "uv", args: [] }]);
  registry.mockReturnValue([
    { name: "old-tool", tool_type: "mcp_server", status: "running" },
    { name: "kept", tool_type: "mcp_server", status: "running" },
  ]);
});

describe("buildChatMcpServers の disabled_tools", () => {
  it("Registry 由来のサーバーは外す", async () => {
    const { servers } = await buildChatMcpServers(c, { disabledTools: ["old-tool"] });
    expect(servers.map((s) => s.name).sort()).toEqual(["e4m-materials", "kept"]);
  });

  it("同名の手動登録は外さない（切り替えの画面が無い名残で、設定ではオンなのに使えなくなるため）", async () => {
    const { servers } = await buildChatMcpServers(c, { disabledTools: ["e4m-materials"] });
    expect(servers.some((s) => s.name === "e4m-materials" && s.type === "stdio")).toBe(true);
  });

  it("server_names（許可リスト）と none は手動登録にも効く", async () => {
    expect((await buildChatMcpServers(c, { serverNames: ["kept"] })).servers.map((s) => s.name)).toEqual(["kept"]);
    expect((await buildChatMcpServers(c, { none: true })).servers).toEqual([]);
  });
});
