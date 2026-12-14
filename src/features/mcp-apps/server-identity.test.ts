// 相手のサーバーの手掛かりと、描く接続の引き当て
import { describe, expect, it } from "vitest";
import type { McpServerEntry } from "../settings/store";
import { isServerHint, resolvePanelServer, serverHintOf, serverIdentityKey } from "./server-identity";

const remote = (name: string, url: string, extra: Partial<McpServerEntry> = {}): McpServerEntry =>
  ({ id: name, name, enabled: true, type: "remote", url, transport: "streamable-http", ...extra }) as McpServerEntry;
const stdio = (name: string, command: string, args: string[], extra: Partial<McpServerEntry> = {}): McpServerEntry =>
  ({ id: name, name, enabled: true, type: "stdio", command, args, ...extra }) as McpServerEntry;

describe("serverIdentityKey", () => {
  it("URL は資格情報・クエリ・#・末尾の / を外し、ホストを小文字にする", () => {
    expect(serverIdentityKey(remote("a", "https://user:pw@Example.COM:443/mcp/?token=x#y"))).toBe("url:https://example.com/mcp");
    expect(serverIdentityKey(remote("b", "http://localhost:8100/sse"))).toBe("url:http://localhost:8100/sse");
  });

  it("http・https 以外・壊れた URL は見分けない", () => {
    expect(serverIdentityKey(remote("a", "ftp://x/y"))).toBeNull();
    expect(serverIdentityKey(remote("a", "not a url"))).toBeNull();
  });

  it("API キー・ヘッダーは手掛かりに入らない（同じ URL なら同じ）", () => {
    expect(serverIdentityKey(remote("a", "https://x.test/mcp", { apiKey: "k1" } as never))).toBe(
      serverIdentityKey(remote("b", "https://x.test/mcp", { apiKey: "k2", headers: { "x-api-key": "z" } } as never)),
    );
  });

  it("npx・uvx などはパッケージ名（版は外す）。実行役が違っても同じパッケージは同じ", () => {
    expect(serverIdentityKey(stdio("a", "npx", ["-y", "@modelcontextprotocol/server-pdf@1.2.3", "--port", "1"]))).toBe(
      "pkg:@modelcontextprotocol/server-pdf",
    );
    expect(serverIdentityKey(stdio("b", "C:\\Program Files\\nodejs\\npx.cmd", ["@modelcontextprotocol/server-pdf"]))).toBe(
      "pkg:@modelcontextprotocol/server-pdf",
    );
    expect(serverIdentityKey(stdio("c", "uvx", ["mcp-server-fetch==0.6"]))).toBe("pkg:mcp-server-fetch");
    expect(serverIdentityKey(stdio("d", "pnpm", ["dlx", "some-mcp"]))).toBe("pkg:some-mcp");
  });

  it("node・python はスクリプトの名前だけ（手元のパスは入れない）。それ以外は実行ファイルの名前", () => {
    expect(serverIdentityKey(stdio("a", "node", ["/Users/someone/mcp/server.js"]))).toBe("script:server.js");
    expect(serverIdentityKey(stdio("b", "/opt/bin/my-mcp", ["--flag"]))).toBe("bin:my-mcp");
  });

  it("パッケージ名にならないもの（パス・git の URL）は見分けない", () => {
    expect(serverIdentityKey(stdio("a", "npx", ["./local/pkg"]))).toBeNull();
    expect(serverIdentityKey(stdio("a", "uvx", ["--from", "git+https://x/y", "tool"]))).toBeNull();
  });
});

describe("serverHintOf", () => {
  it("h1: + 32 桁の 16 進。元の URL は含まない", async () => {
    const hint = await serverHintOf(remote("a", "https://internal.example.test/mcp"));
    expect(isServerHint(hint)).toBe(true);
    expect(hint).not.toContain("internal");
  });

  it("同じ相手なら名前が違っても同じ。見分けられないときは空", async () => {
    expect(await serverHintOf(remote("a", "https://x.test/mcp?k=1"))).toBe(await serverHintOf(remote("b", "https://x.test/mcp")));
    expect(await serverHintOf(remote("a", "nope"))).toBe("");
    expect(await serverHintOf(undefined)).toBe("");
  });
});

describe("resolvePanelServer", () => {
  const H = "h1:" + "a".repeat(32);
  const H2 = "h1:" + "b".repeat(32);

  it("名前が一致すれば、手掛かりが違ってもそれ（今までどおり）", () => {
    expect(resolvePanelServer({ name: "pdf", hint: H }, [{ name: "pdf", hint: H2 }, { name: "x", hint: H }])).toEqual({
      kind: "name",
      name: "pdf",
    });
  });

  it("名前が無く、手掛かりがちょうど 1 つに一致すれば自動でそれ", () => {
    expect(resolvePanelServer({ name: "pdf", hint: H }, [{ name: "pdf-server", hint: H }, { name: "y", hint: H2 }])).toEqual({
      kind: "hint",
      name: "pdf-server",
    });
  });

  it("手掛かりが 2 つ以上に一致したら自動で選ばない（一致したものを上に）", () => {
    expect(
      resolvePanelServer({ name: "pdf", hint: H }, [{ name: "y", hint: H2 }, { name: "p1", hint: H }, { name: "p2", hint: H }]),
    ).toEqual({ kind: "choose", candidates: ["p1", "p2", "y"], matched: ["p1", "p2"] });
  });

  it("手掛かりが無い・形が違う・一致しないときは選ばせる", () => {
    const servers = [{ name: "y", hint: H2 }];
    expect(resolvePanelServer({ name: "pdf" }, servers)).toEqual({ kind: "choose", candidates: ["y"], matched: [] });
    expect(resolvePanelServer({ name: "pdf", hint: "url:https://x" }, servers).kind).toBe("choose");
    expect(resolvePanelServer({ name: "pdf", hint: H }, servers).kind).toBe("choose");
  });

  it("手掛かりの無い接続どうしは一致しない（空の手掛かりで自動に選ばない）", () => {
    expect(resolvePanelServer({ name: "pdf", hint: "" }, [{ name: "a", hint: "" }]).kind).toBe("choose");
  });

  it("有効な接続が無ければ none", () => {
    expect(resolvePanelServer({ name: "pdf", hint: H }, [])).toEqual({ kind: "none" });
  });
});
