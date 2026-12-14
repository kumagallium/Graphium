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

  it("npx・uvx などはパッケージ名（版は外す）とその後の引数。実行役が違っても同じパッケージは同じ", () => {
    expect(serverIdentityKey(stdio("a", "npx", ["-y", "@modelcontextprotocol/server-pdf@1.2.3", "--port", "1"]))).toBe(
      "pkg\u0000@modelcontextprotocol/server-pdf\u0000--port\u00001",
    );
    expect(serverIdentityKey(stdio("b", "C:\\Program Files\\nodejs\\npx.cmd", ["@modelcontextprotocol/server-pdf"]))).toBe(
      "pkg\u0000@modelcontextprotocol/server-pdf",
    );
    expect(serverIdentityKey(stdio("c", "uvx", ["mcp-server-fetch==0.6"]))).toBe("pkg\u0000mcp-server-fetch");
    expect(serverIdentityKey(stdio("d", "pnpm", ["dlx", "some-mcp"]))).toBe(serverIdentityKey(stdio("e", "npx", ["some-mcp"])));
  });

  it("中継役（mcp-remote など）は宛先が違えば別の相手", () => {
    expect(serverIdentityKey(stdio("a", "npx", ["mcp-remote", "https://a.test/mcp"]))).not.toBe(
      serverIdentityKey(stdio("b", "npx", ["mcp-remote", "https://b.test/mcp"])),
    );
  });

  it("それ以外のコマンドは名前と引数を全部入れる（docker・スクリプトの取り違えを起こさない）", () => {
    expect(serverIdentityKey(stdio("a", "docker", ["run", "-i", "img/a"]))).not.toBe(
      serverIdentityKey(stdio("b", "docker", ["run", "-i", "img/b"])),
    );
    expect(serverIdentityKey(stdio("a", "node", ["/x/a/server.js"]))).not.toBe(serverIdentityKey(stdio("b", "node", ["/x/b/server.js"])));
    expect(serverIdentityKey(stdio("a", "uv", ["run", "--with", "mcp", "server.py"]))).toBe("cmd\u0000uv\u0000run\u0000--with\u0000mcp\u0000server.py");
    expect(serverIdentityKey(stdio("a", "npm", ["run", "start"]))).toBe("cmd\u0000npm\u0000run\u0000start");
  });

  it("パッケージ名にならないもの（パス・git の URL・値付きのフラグ）は見分けない", () => {
    expect(serverIdentityKey(stdio("a", "npx", ["./local/pkg"]))).toBeNull();
    expect(serverIdentityKey(stdio("a", "uvx", ["--from", "git+https://x/y", "tool"]))).toBeNull();
    expect(serverIdentityKey(stdio("a", "npx", ["--package", "x", "y"]))).toBeNull();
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

  it("自動を許さないとき（他人のノート）は、一意に一致しても選ばせる（一致を上に）", () => {
    expect(resolvePanelServer({ name: "pdf", hint: H }, [{ name: "y", hint: H2 }, { name: "p", hint: H }], false)).toEqual({
      kind: "choose",
      candidates: ["p", "y"],
      matched: ["p"],
    });
  });

  it("確認を省く設定の接続は、手掛かりが一意に一致しても自動では選ばない", () => {
    expect(resolvePanelServer({ name: "pdf", hint: H }, [{ name: "p", hint: H, noAuto: true }])).toEqual({
      kind: "choose",
      candidates: ["p"],
      matched: ["p"],
    });
  });

  it("同じ名前の 2 件目だけが一致しても一致としない（サーバー側は先頭の 1 件を使う）", () => {
    expect(resolvePanelServer({ name: "pdf", hint: H }, [{ name: "a", hint: H2 }, { name: "a", hint: H }]).kind).toBe("choose");
  });

  it("同じ名前の接続が複数あっても、候補の名前は 1 つ", () => {
    expect(resolvePanelServer({ name: "pdf" }, [{ name: "a", hint: H }, { name: "a", hint: H2 }])).toEqual({
      kind: "choose",
      candidates: ["a"],
      matched: [],
    });
  });

  it("有効な接続が無ければ none", () => {
    expect(resolvePanelServer({ name: "pdf", hint: H }, [])).toEqual({ kind: "none" });
  });
});
