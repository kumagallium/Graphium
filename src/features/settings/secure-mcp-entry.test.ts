// iPad: 公開の値と分かっているヘッダーは、入力し直してもらわず平文のまま保存する

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServerEntry } from "./store";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../../ui/confirm-dialog", () => ({ confirmAction: async () => true }));
vi.mock("../../in-process/host-tauri", () => ({ TICKET_PREFIX: "graphium-credential:", refreshCredentials: async () => [] }));
vi.mock("../../lib/in-process-backend", () => ({ getInProcessBackend: () => ({}) }));

import { __resetSendConsentForTest } from "../../in-process/send-consent";
import { savedPublicValues, secureMcpEntries, secureMcpEntry } from "./secure-mcp-entry";

const entry = (headers: Record<string, string>, url = "https://example.com/mcp"): McpServerEntry => ({
  type: "remote",
  id: "1",
  name: "s",
  url,
  transport: "streamable-http",
  enabled: true,
  headers,
});

const askedHeaders = () => mocks.invoke.mock.calls.map((c) => c[1].target.header);
const headersOf = (e: McpServerEntry | null) => (e?.type === "remote" ? e.headers : undefined);

beforeEach(() => {
  vi.stubGlobal("__GRAPHIUM_IN_PROCESS_CORE__", true);
  mocks.invoke.mockReset();
  mocks.invoke.mockImplementation(async () => `graphium-credential:${mocks.invoke.mock.calls.length}`);
  __resetSendConsentForTest();
});
afterEach(() => vi.unstubAllGlobals());

describe("secureMcpEntry: 公開の値", () => {
  it("渡した公開の値は平文のまま", async () => {
    const headers = { "X-Toolsets": "repos,issues" };
    expect(headersOf(await secureMcpEntry(entry(headers), headers))).toEqual(headers);
    expect(askedHeaders()).toEqual([undefined]);
  });
  it("渡さなければ、これまでどおり秘密", async () => {
    await secureMcpEntry(entry({ "X-Toolsets": "repos,issues" }));
    expect(askedHeaders()).toContain("X-Toolsets");
  });
});

describe("保存済みの平文のヘッダー", () => {
  const saved = entry({ "X-Toolsets": "repos,issues", "X-Token": "graphium-credential:9" });

  it("同じ接続先の、同じ名前・同じ値だけを公開の値として扱う", () => {
    expect(savedPublicValues(saved, entry({ "X-Toolsets": "repos,issues" }))).toEqual({ "X-Toolsets": "repos,issues" });
    expect(savedPublicValues(saved, entry({ "X-Toolsets": "other-value" }))).toEqual({});
    expect(savedPublicValues(saved, entry({ "x-other": "repos,issues" }))).toEqual({});
    expect(savedPublicValues(saved, entry({ "X-Toolsets": "repos,issues" }, "https://other.example.com/mcp"))).toEqual({});
    expect(savedPublicValues(saved, entry({ "X-Token": "graphium-credential:9" }))).toEqual({});
    expect(savedPublicValues(undefined, entry({ "X-Toolsets": "repos,issues" }))).toEqual({});
  });
  it("保存済みでも、値が鍵らしいものは公開の値にせず、入力シートに回す", async () => {
    const headers = { "x-api-sid": "a1b2c3d4e5f6g7h8i9" };
    expect(savedPublicValues(entry(headers), entry(headers))).toEqual({});
    const out = await secureMcpEntries([entry(headers)], () => entry(headers));
    expect(askedHeaders()).toContain("x-api-sid");
    expect(JSON.stringify(out)).not.toContain("a1b2c3d4e5f6g7h8i9");
  });
  it("取り込み直しで、入力し直させない", async () => {
    const out = await secureMcpEntries([entry({ "X-Toolsets": "repos,issues" })], () => saved);
    expect(headersOf(out?.[0] ?? null)).toEqual({ "X-Toolsets": "repos,issues" });
    expect(askedHeaders()).toEqual([undefined]);
  });
});
