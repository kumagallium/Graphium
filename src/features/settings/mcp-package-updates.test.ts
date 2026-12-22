// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { clearPackageVersionCache, useMcpPackageUpdates } from "./mcp-package-updates";
import type { McpServerEntry } from "./store";

const stdio = (id: string, command: string, args: string[]): McpServerEntry => ({ id, name: id, enabled: true, type: "stdio", command, args });

describe("useMcpPackageUpdates", () => {
  beforeEach(() => clearPackageVersionCache());

  it("版を固定したサーバーだけ聞き、新しい正式版があるものを返す", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      const name = new URL(url, "http://x").searchParams.get("name");
      return new Response(JSON.stringify({ version: name === "huitu-mcp" ? "0.2.1" : "1.0.0" }));
    }) as unknown as typeof fetch;
    const servers = [
      stdio("a", "uvx", ["huitu-mcp==0.1.0"]),
      stdio("b", "npx", ["-y", "same@1.0.0"]),
      stdio("c", "node", ["server.js"]),
    ];
    const { result } = renderHook(() => useMcpPackageUpdates(servers, true, fetchImpl));
    await waitFor(() => expect(Object.keys(result.current)).toEqual(["a"]));
    expect(result.current.a.latest).toBe("0.2.1");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("無効のときは聞かない。同じパッケージは覚えて聞き直さない", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ version: "0.2.1" }))) as unknown as typeof fetch;
    const servers = [stdio("a", "uvx", ["huitu-mcp==0.1.0"])];
    renderHook(() => useMcpPackageUpdates(servers, false, fetchImpl));
    expect(fetchImpl).not.toHaveBeenCalled();
    const first = renderHook(() => useMcpPackageUpdates(servers, true, fetchImpl));
    await waitFor(() => expect(first.result.current.a).toBeTruthy());
    const second = renderHook(() => useMcpPackageUpdates(servers, true, fetchImpl));
    await waitFor(() => expect(second.result.current.a).toBeTruthy());
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("取り先を変える環境変数（社内の index など）があるサーバーには聞かない", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ version: "9.0.0" }))) as unknown as typeof fetch;
    const servers: McpServerEntry[] = [
      { ...stdio("a", "uvx", ["x==1.0"]), env: { UV_INDEX_URL: "https://pypi.example.internal/simple" } } as McpServerEntry,
      { ...stdio("b", "npx", ["-y", "y@1.0.0"]), env: { npm_config_registry: "https://npm.example.internal" } } as McpServerEntry,
    ];
    const { result } = renderHook(() => useMcpPackageUpdates(servers, true, fetchImpl));
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toEqual({});
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("問い合わせの失敗は黙る", async () => {
    const fetchImpl = vi.fn(async () => new Response("x", { status: 502 })) as unknown as typeof fetch;
    const { result } = renderHook(() => useMcpPackageUpdates([stdio("a", "uvx", ["x==1.0"])], true, fetchImpl));
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toEqual({});
  });
});
