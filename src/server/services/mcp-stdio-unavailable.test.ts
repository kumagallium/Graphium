// 子プロセスを起こせない土台（Node.js が無い場所）で、stdio の MCP サーバーがどう扱われるかのテスト。
// 「この端末では使えない」という理由で、そのサーバーへの接続だけが失敗する（握りつぶさない・落ちない）。

import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryHost } from "../host/memory.js";

afterEach(() => {
  vi.doUnmock("../host/index.js");
  vi.resetModules();
});

async function loadWithMemoryHost() {
  vi.resetModules();
  vi.doMock("../host/index.js", () => ({ host: createMemoryHost() }));
  return import("./mcp.js");
}

describe("stdio を動かせない土台", () => {
  it("接続テストは、使えない理由を返す", async () => {
    const { testMCPServer } = await loadWithMemoryHost();
    const r = await testMCPServer({ id: "s", type: "stdio", name: "s", command: "npx", args: ["-y", "x"] }, 2000);
    expect(r).toEqual({ ok: false, error: "Local (stdio) MCP servers are not available on this device." });
  });

  it("道具の一覧も同じ理由で失敗する", async () => {
    const { listMcpToolDefinitions } = await loadWithMemoryHost();
    await expect(
      listMcpToolDefinitions({ id: "s2", type: "stdio", name: "s", command: "npx", args: [] }),
    ).rejects.toThrow(/not available on this device/);
  });
});
