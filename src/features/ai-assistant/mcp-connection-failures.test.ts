// @vitest-environment jsdom
// チャットでつながらなかった MCP サーバーの記録（端末ごと）のテスト

import { beforeEach, describe, expect, it } from "vitest";
import {
  clearMcpConnectionFailure,
  mcpConnectionFailure,
  mcpConnectionFailures,
  recordMcpConnectionResults,
} from "./mcp-connection-failures";

const NOW = new Date("2026-12-28T00:00:00.000Z");

describe("mcp-connection-failures", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("つながらなかったサーバーを理由つきで覚える", () => {
    recordMcpConnectionResults(["a", "b"], [{ name: "a", message: "ECONNREFUSED" }], NOW);
    expect(mcpConnectionFailures()).toEqual({ a: { message: "ECONNREFUSED", at: NOW.toISOString() } });
  });

  it("試してつながったサーバーの記録は消える", () => {
    recordMcpConnectionResults(["a"], [{ name: "a", message: "x" }], NOW);
    recordMcpConnectionResults(["a"], [], NOW);
    expect(mcpConnectionFailure("a")).toBeUndefined();
    expect(localStorage.length).toBe(0);
  });

  it("試していないサーバーの記録はそのまま残る", () => {
    recordMcpConnectionResults(["a", "b"], [{ name: "a", message: "x" }], NOW);
    // 使い方の質問（どのサーバーも試さない）・そのサーバーを外したチャット
    recordMcpConnectionResults([], [], NOW);
    recordMcpConnectionResults(["b"], [], NOW);
    expect(mcpConnectionFailure("a")?.message).toBe("x");
  });

  it("試した名前が返らない古いサーバー側でも、失敗は覚える", () => {
    recordMcpConnectionResults(undefined, [{ name: "a", message: "x" }], NOW);
    recordMcpConnectionResults(undefined, [], NOW);
    expect(mcpConnectionFailure("a")?.message).toBe("x");
  });

  it("名前の無い失敗は覚えず、長い理由は切る", () => {
    recordMcpConnectionResults(["a"], [{ name: "", message: "x" }, { name: "a", message: "y".repeat(1000) }], NOW);
    expect(Object.keys(mcpConnectionFailures())).toEqual(["a"]);
    expect(mcpConnectionFailure("a")?.message.length).toBe(300);
  });

  it("__proto__ という名前でも表を壊さない", () => {
    recordMcpConnectionResults(["__proto__"], [{ name: "__proto__", message: "x" }], NOW);
    expect(mcpConnectionFailure("__proto__")?.message).toBe("x");
    expect(({} as Record<string, unknown>).message).toBeUndefined();
    recordMcpConnectionResults(["__proto__"], [], NOW);
    expect(mcpConnectionFailure("__proto__")).toBeUndefined();
  });

  it("消すと引けなくなる", () => {
    recordMcpConnectionResults(["a"], [{ name: "a", message: "x" }], NOW);
    clearMcpConnectionFailure("a");
    expect(mcpConnectionFailure("a")).toBeUndefined();
  });
});
