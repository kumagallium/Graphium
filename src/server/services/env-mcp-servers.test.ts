// getManualMcpServers が確認の免除（approvalFreeTools）を読むことのテスト

import { describe, expect, it } from "vitest";
import type { Context } from "hono";

import { getManualMcpServers } from "./env";

const ctxWith = (servers: unknown) => ({ req: { header: (n: string) => (n === "X-MCP-Servers" ? JSON.stringify(servers) : undefined) } }) as unknown as Context;

describe("getManualMcpServers", () => {
  it("approvalFreeTools は文字列だけを読む", () => {
    const [s] = getManualMcpServers(
      ctxWith([{ id: "t", type: "remote", name: "tavily", url: "https://mcp.tavily.com/mcp/", approvalFreeTools: ["tavily-search", 3, ""] }]),
    );
    expect(s.approvalFreeTools).toEqual(["tavily-search"]);
    expect(s.skipApproval).toBeUndefined();
  });
  it("無ければ付けない", () => {
    const [s] = getManualMcpServers(ctxWith([{ id: "t", type: "remote", name: "x", url: "https://x.example/mcp" }]));
    expect(s.approvalFreeTools).toBeUndefined();
  });
});

describe("getManualMcpServers: 作業フォルダ（cwd）", () => {
  it("stdio の cwd を読む（前後の空白は除く）。空・文字列でないものは捨てる", () => {
    const servers = getManualMcpServers(
      ctxWith([
        { id: "a", type: "stdio", name: "a", command: "uv", args: ["run"], cwd: " /Users/me/e4m " },
        { id: "b", type: "stdio", name: "b", command: "uv", args: [], cwd: "" },
        { id: "c", type: "stdio", name: "c", command: "uv", args: [], cwd: ["/x"] },
      ]),
    );
    expect(servers[0]).toMatchObject({ type: "stdio", cwd: "/Users/me/e4m" });
    expect(servers[1]).not.toHaveProperty("cwd");
    expect(servers[2]).not.toHaveProperty("cwd");
  });
});
