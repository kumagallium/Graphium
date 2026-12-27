// iPad: MCP の接続先を保存する前に、秘密が画面の側に残らない形になることを確かめる

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServerEntry } from "../features/settings/store";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  confirm: vi.fn(),
  known: [] as unknown[],
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../ui/confirm-dialog", () => ({ confirmAction: mocks.confirm }));
vi.mock("./host-tauri", () => ({ TICKET_PREFIX: "ticket:", refreshCredentials: async () => mocks.known }));

import { t } from "../i18n";
import { __resetKeyUrlNoticeForTest, secureRemoteEntry } from "./key-prompt";
import { __resetSendConsentForTest } from "./send-consent";

const entry = (url: string, headers?: Record<string, string>): McpServerEntry => ({
  type: "remote",
  id: "1",
  name: "s",
  url,
  transport: "streamable-http",
  enabled: true,
  ...(headers ? { headers } : {}),
});

/** 入力シートに出たヘッダー名（鍵なし・Bearer は undefined） */
const askedHeaders = () => mocks.invoke.mock.calls.map((c) => c[1].target.header);
const urlNotices = () => mocks.confirm.mock.calls.filter((c) => c[0] === t("ipad.urlKey.message"));

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.invoke.mockImplementation(async () => `ticket:${mocks.invoke.mock.calls.length}`);
  mocks.confirm.mockReset();
  mocks.confirm.mockResolvedValue(true);
  mocks.known = [];
  __resetSendConsentForTest();
  __resetKeyUrlNoticeForTest();
});

describe("secureRemoteEntry: ヘッダー", () => {
  it("名前に key や token が無いヘッダーも秘密として扱う", async () => {
    const out = await secureRemoteEntry(entry("https://example.com/mcp", { "x-api-sid": "SIDSECRET" }));
    expect(askedHeaders()).toContain("x-api-sid");
    expect(JSON.stringify(out)).not.toContain("SIDSECRET");
  });
  it("秘密でないと分かっている名前は平文のまま", async () => {
    const headers = { "Content-Type": "application/json", Accept: "application/json", "User-Agent": "me" };
    const out = await secureRemoteEntry(entry("https://example.com/mcp", headers));
    expect(askedHeaders()).toEqual([undefined]); // 鍵なしの登録だけ
    expect(out).toMatchObject({ headers });
  });
  it("送られない cookie は保存しない", async () => {
    const out = await secureRemoteEntry(entry("https://example.com/mcp", { Cookie: "sid=COOKIESECRET" }));
    expect(JSON.stringify(out)).not.toContain("COOKIESECRET");
  });
});

describe("secureRemoteEntry: 鍵でない値", () => {
  it("真偽値・日付・版番号・短い語は、引換券にしない（応答が伏せ字にならない）", async () => {
    const headers = { "X-Read-Only": "true", "Notion-Version": "2022-06-28", "X-Api-Version": "2", "X-Locale": "ja" };
    const out = await secureRemoteEntry(entry("https://example.com/mcp", headers));
    expect(askedHeaders()).toEqual([undefined]);
    expect(out).toMatchObject({ headers });
  });
  it("名前が鍵らしいヘッダーは、短い値でも秘密のまま", async () => {
    const out = await secureRemoteEntry(entry("https://example.com/mcp", { "X-Token": "true" }));
    expect(askedHeaders()).toContain("X-Token");
    expect(out).not.toMatchObject({ headers: { "X-Token": "true" } });
  });
  it("公開の一覧が決めた値は平文のまま。違う値や鍵らしい名前は秘密", async () => {
    const fixed = { "X-Toolsets": "repos,issues" };
    const out = await secureRemoteEntry(entry("https://example.com/mcp", fixed), fixed);
    expect(askedHeaders()).toEqual([undefined]);
    expect(out).toMatchObject({ headers: fixed });
    mocks.invoke.mockClear();
    await secureRemoteEntry(entry("https://example.com/mcp", { "X-Toolsets": "other-value", "X-Key": "abcdefgh" }), {
      ...fixed,
      "X-Key": "abcdefgh",
    });
    expect(askedHeaders()).toEqual(["X-Toolsets", "X-Key"]);
  });
  it("送られないヘッダーは、シートを出さずに捨てる", async () => {
    const out = await secureRemoteEntry(entry("https://example.com/mcp", { "Proxy-Connection": "keep-this-value" }));
    expect(askedHeaders()).toEqual([undefined]);
    expect(JSON.stringify(out)).not.toContain("keep-this-value");
  });
});

describe("secureRemoteEntry: 鍵らしいヘッダー名（core_host.rs の key_like_header と同じ一覧）", () => {
  it.each([
    "X-API-Key", "x-token", "client-secret", "x-password", "x-auth", "x-credential", "x-signature", "sig", "X-Session", "x-jwt",
  ])("短い値でも、公開の値として渡されても秘密: %s", async (name) => {
    const out = await secureRemoteEntry(entry("https://example.com/mcp", { [name]: "true" }), { [name]: "true" });
    expect(askedHeaders()).toContain(name);
    expect(out).not.toMatchObject({ headers: { [name]: "true" } });
  });
  it("mcp- で始まる名前は、session を含んでも平文のまま通る", async () => {
    const headers = { "Mcp-Session-Id": "abc123-session-value", "mcp-protocol-version": "2025-06-18" };
    const out = await secureRemoteEntry(entry("https://example.com/mcp", headers));
    expect(askedHeaders()).toEqual([undefined]);
    expect(out).toMatchObject({ headers });
  });
  it("mcp- で始まらない session の名前は、今までどおり入力シートに回る", async () => {
    const out = await secureRemoteEntry(entry("https://example.com/mcp", { "X-Session-Token": "abc123" }));
    expect(askedHeaders()).toContain("X-Session-Token");
    expect(JSON.stringify(out)).not.toContain("abc123");
  });
  it("ドットを含むヘッダー名も、名前を変えずに入力シートへ渡す", async () => {
    const out = await secureRemoteEntry(entry("https://example.com/mcp", { "x.api.key": "DOTTEDSECRET" }));
    expect(askedHeaders()).toContain("x.api.key");
    expect(JSON.stringify(out)).not.toContain("DOTTEDSECRET");
  });
});

describe("secureRemoteEntry: URL の中の鍵", () => {
  it.each([
    "https://example.com/api/mcp/s/SECRETPATHTOKEN123/mcp",
    "https://example.com/s/3f2b8c1e-9a4d-4f6b-8e21-0c7d5a9b1e44/mcp",
    "https://example.com/mcp?k=Zx81kQpLm3Vt7RbN9cYd",
    "https://example.com/mcp;token=abc",
  ])("鍵らしい文字列があれば、登録の前に知らせる: %s", async (url) => {
    expect(await secureRemoteEntry(entry(url))).not.toBeNull();
    expect(urlNotices()).toHaveLength(1);
    expect(mocks.confirm.mock.calls[0][0]).toBe(t("ipad.urlKey.message"));
  });
  it("登録済みの接続のクエリに鍵を足したとき、入力シートが無くても知らせる", async () => {
    const first = await secureRemoteEntry(entry("https://example.com/mcp"));
    mocks.known = [{ ticket: (first as { apiKey: string }).apiKey, kind: "mcp", hasSecret: true, base: "https://example.com/mcp", sse: false, header: null }];
    mocks.invoke.mockClear();
    mocks.confirm.mockClear();
    const url = "https://example.com/mcp?k=Zx81kQpLm3Vt7RbN9cYd";
    mocks.confirm.mockResolvedValue(false);
    expect(await secureRemoteEntry({ ...(first as McpServerEntry), url } as McpServerEntry)).toBeNull();
    expect(urlNotices()).toHaveLength(1);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it("やめたら、入力シートを出さずに null", async () => {
    mocks.confirm.mockResolvedValue(false);
    expect(await secureRemoteEntry(entry("https://example.com/s/SECRETPATHTOKEN123/mcp"))).toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it.each([
    "https://example.com/mcp",
    "https://mcp.example.com/api/my-research-server-2024/v1/mcp",
    "https://example.com/mcp?version=2024-11-05&lang=ja",
  ])("ふつうの URL では知らせない: %s", async (url) => {
    expect(await secureRemoteEntry(entry(url))).not.toBeNull();
    expect(urlNotices()).toHaveLength(0);
  });
});
