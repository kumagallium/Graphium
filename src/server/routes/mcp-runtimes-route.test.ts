// GET /api/mcp/runtimes と、POST /api/mcp/test の timeout_ms（上限 180 秒）のテスト。
// 実際には繋がず、testMCPServer に渡った待ち時間だけを見る。

import { beforeEach, describe, expect, it, vi } from "vitest";

const testMCPServer = vi.fn(async (..._args: unknown[]) => ({ ok: true as const, tools: [] as string[] }));
vi.mock("../services/mcp.js", async (orig) => ({
  ...(await orig<typeof import("../services/mcp.js")>()),
  testMCPServer: (...a: unknown[]) => testMCPServer(...a),
}));
vi.mock("../services/mcp-runtimes.js", () => ({ findRuntimes: () => ({ npx: "/x/npx", uvx: null }) }));

import app from "./mcp.js";
import runtimesApp from "./mcp-local-runtimes.js";

const post = (extra: Record<string, unknown>) =>
  app.request("/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ server: { type: "stdio", name: "x", command: "npx" }, ...extra }),
  });

beforeEach(() => testMCPServer.mockClear());

describe("GET /api/mcp/runtimes", () => {
  it("npx / uvx の絶対パス（無ければ null）を返す", async () => {
    const res = await runtimesApp.request("/runtimes");
    expect(await res.json()).toMatchObject({ npx: "/x/npx", uvx: null, uv: { installable: expect.any(Boolean) } });
  });
});

describe("POST /api/mcp/test の timeout_ms", () => {
  it("指定が無ければ既定（undefined）で呼ぶ", async () => {
    await post({});
    expect(testMCPServer.mock.calls[0][1]).toBeUndefined();
  });

  it("180 秒までは指定どおり、超えたら 180 秒に丸める", async () => {
    await post({ timeout_ms: 120_000 });
    await post({ timeout_ms: 999_999 });
    expect(testMCPServer.mock.calls[0][1]).toBe(120_000);
    expect(testMCPServer.mock.calls[1][1]).toBe(180_000);
  });

  it("数でない・0 以下は無視する", async () => {
    await post({ timeout_ms: "60000" });
    await post({ timeout_ms: -5 });
    expect(testMCPServer.mock.calls[0][1]).toBeUndefined();
    expect(testMCPServer.mock.calls[1][1]).toBeUndefined();
  });
});
