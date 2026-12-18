// POST /api/mcp/test のリクエスト検証テスト。
//
// 実接続そのもの（握手が通るか）は e2e/mcp-smoke.mjs が Graphium 自身の MCP サーバーで
// 担保している。ここで押さえるのは「壊れたリクエストを 400 で弾く」「接続失敗は 500 では
// なく 200 + ok:false で返す」という境界のほう。後者が崩れると、UI 側が「サーバーが落ちた」
// と「設定が間違っている」を区別できなくなる。

import { describe, it, expect, vi, afterEach } from "vitest";
import app, { registrySearchTerms } from "./mcp.js";

async function post(body: unknown) {
  const res = await app.request("/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("POST /api/mcp/test の入力検証", () => {
  it("JSON として壊れていれば 400", async () => {
    const res = await app.request("/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ not json",
    });
    expect(res.status).toBe(400);
  });

  it("name が無ければ 400", async () => {
    const { status, body } = await post({ server: { type: "stdio", command: "npx" } });
    expect(status).toBe(400);
    expect(String(body.error)).toContain("name");
  });

  it("stdio で command が無ければ 400", async () => {
    const { status, body } = await post({ server: { type: "stdio", name: "x" } });
    expect(status).toBe(400);
    expect(String(body.error)).toContain("command");
  });

  it("remote で url が無ければ 400", async () => {
    const { status, body } = await post({ server: { type: "remote", name: "x" } });
    expect(status).toBe(400);
    expect(String(body.error)).toContain("url");
  });

  it("type が stdio / remote 以外なら 400", async () => {
    const { status, body } = await post({ server: { type: "carrier-pigeon", name: "x" } });
    expect(status).toBe(400);
    expect(String(body.error)).toContain("type");
  });

  it("server ラッパー無しの素の設定も受け付ける", async () => {
    // ラッパーの有無で 400 になると、呼び出し側の些細な違いで「設定が悪い」に見えてしまう
    const { status } = await post({ type: "stdio", name: "x" as string, command: "" });
    expect(status).toBe(400); // command が空なので 400 だが、name の検証は通っている
    const { body } = await post({ type: "stdio", name: "x", command: "" });
    expect(String(body.error)).toContain("command");
  });

  it("stdio の cwd を起動まで渡す（無いフォルダなら起動せず、その理由を返す）", async () => {
    // README の見本の文字のまま貼った形。以前は cwd を捨てて起動し「Connection closed」で終わっていた
    const { body } = await post({
      server: { type: "stdio", name: "x", command: process.execPath, args: ["-e", ""], cwd: "/path/to/e4m-mcp/e4m-materials" },
    });
    expect(body.ok).toBe(false);
    expect(String(body.error)).toContain("working folder (cwd) was not found");
  });
});

describe("GET /api/mcp/registry（公式レジストリの中継）", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("語が空なら外に出ずに空を返す", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await app.request("/registry?q=%20");
    expect(await res.json()).toEqual({ servers: [], more: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("行き先は公式レジストリに固定し、最新版だけを頼む", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ servers: [{ server: { name: "ai.exa/exa" } }] })));
    vi.stubGlobal("fetch", fetchMock);
    const res = await app.request("/registry?q=exa");
    expect(((await res.json()) as { servers: unknown[] }).servers[0]).toEqual({ server: { name: "ai.exa/exa" } });
    const called = fetchMock.mock.calls.map((c) => new URL(String((c as unknown[])[0])));
    for (const url of called) {
      expect(url.origin).toBe("https://registry.modelcontextprotocol.io");
      expect(url.pathname).toBe("/v0/servers");
      expect(url.searchParams.get("version")).toBe("latest");
    }
    // 公開元が exa のもの・名前が exa で始まるもの・どこかに exa を含むもの
    expect(called.map((u) => u.searchParams.get("search"))).toEqual([".exa/", "/exa", "exa"]);
  });

  it("空白は - に置き換え、レジストリが受け付けない短い語は聞かない", () => {
    expect(registrySearchTerms(" Google  Drive ")).toEqual([".google-drive/", "/google-drive", "google-drive"]);
    expect(registrySearchTerms("hf")).toEqual([".hf/", "/hf"]);
    expect(registrySearchTerms("x")).toEqual([".x/"]);
  });

  it("続きのページがあれば more を立てる", async () => {
    const page = (cursor?: string) => new Response(JSON.stringify({ servers: [], metadata: cursor ? { nextCursor: cursor } : {} }));
    vi.stubGlobal("fetch", vi.fn(async (u: URL) => page(u.searchParams.get("search") === "github" ? "next" : undefined)));
    expect(await (await app.request("/registry?q=github")).json()).toEqual({ servers: [], more: true });
    expect(await (await app.request("/registry?q=notion")).json()).toEqual({ servers: [], more: false });
  });

  it("一部の問い合わせだけ失敗したら、取れた分を返して more を立てる", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (u: URL) =>
        u.searchParams.get("search") === "exa"
          ? new Response("x", { status: 503 })
          : new Response(JSON.stringify({ servers: [{ server: { name: "ai.exa/exa" } }] })),
      ),
    );
    const res = await app.request("/registry?q=exa");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { more: boolean }).more).toBe(true);
  });

  it("exact=1 は名前そのもので 1 回だけ聞く", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ servers: [] })));
    vi.stubGlobal("fetch", fetchMock);
    await app.request("/registry?q=io.github.antvis%2Fmcp-server-chart&exact=1");
    const called = fetchMock.mock.calls.map((c) => new URL(String((c as unknown[])[0])).searchParams.get("search"));
    expect(called).toEqual(["io.github.antvis/mcp-server-chart"]);
  });

  it("レジストリが落ちていれば 502", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x", { status: 503 })));
    const res = await app.request("/registry?q=exa");
    expect(res.status).toBe(502);
  });
});

describe("GET /api/mcp/package-latest（配布元の最新の版）", () => {
  afterEach(() => vi.unstubAllGlobals());
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("PyPI は pypi.org の JSON の info.version を返す。行き先は固定", async () => {
    const fetchMock = vi.fn(async (_u: URL) => json({ info: { version: "0.2.1" } }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await app.request("/package-latest?registry=pypi&name=huitu-mcp");
    expect(await res.json()).toEqual({ version: "0.2.1" });
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://pypi.org/pypi/huitu-mcp/json");
  });

  it("npm は registry.npmjs.org の /latest。@scope/name の / は %2F", async () => {
    const fetchMock = vi.fn(async (_u: URL) => json({ version: "1.4.0" }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await app.request("/package-latest?registry=npm&name=%40scope%2Fpkg");
    expect(await res.json()).toEqual({ version: "1.4.0" });
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://registry.npmjs.org/@scope%2Fpkg/latest");
  });

  it("名前が決まりに合わない・配布元が不明なら 400 で、どこにも聞かない", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const q of ["registry=pypi&name=--index-url", "registry=pypi&name=a%2F..%2Fb", "registry=docker&name=x", "registry=npm&name="]) {
      expect((await app.request(`/package-latest?${q}`)).status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("版の形でない値・無いパッケージは version: null。配布元の失敗は 502", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ info: { version: "<script>" } })));
    expect(await (await app.request("/package-latest?registry=pypi&name=x")).json()).toEqual({ version: null });
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 404)));
    expect(await (await app.request("/package-latest?registry=pypi&name=x")).json()).toEqual({ version: null });
    vi.stubGlobal("fetch", vi.fn(async () => json({}, 503)));
    expect((await app.request("/package-latest?registry=pypi&name=x")).status).toBe(502);
  });
});
