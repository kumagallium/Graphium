// 接続テストが時間切れになったあとに、遅れて起動が成立したクライアントを閉じることのテスト
// （stdio の子プロセスを残さない）。

import { describe, expect, it, vi } from "vitest";

const close = vi.fn(async () => {});
vi.mock("@ai-sdk/mcp", () => ({
  createMCPClient: vi.fn(
    () => new Promise((resolve) => setTimeout(() => resolve({ close, tools: async () => ({}) }), 80)),
  ),
}));

import { testMCPServer } from "./mcp.js";

describe("testMCPServer の時間切れ", () => {
  it("時間切れの後に起動が成立したら、そのクライアントを閉じる", async () => {
    const r = await testMCPServer({ id: "a", type: "remote", name: "a", url: "https://x.example/mcp", transport: "streamable-http" }, 10);
    expect(r).toEqual({ ok: false, error: "Connection timeout" });
    expect(close).not.toHaveBeenCalled();
    await new Promise((res) => setTimeout(res, 200));
    expect(close).toHaveBeenCalledTimes(1);
  });
});
