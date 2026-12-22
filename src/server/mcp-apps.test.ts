// MCP Apps のパネル（host 側サーバー）のテスト。MCP 接続は mock する

import { describe, it, expect, vi, beforeEach } from "vitest";

const defs = vi.hoisted(() => ({
  tools: [
    { name: "gen", description: "d", inputSchema: { type: "object", properties: {} }, _meta: { ui: { resourceUri: "ui://chem/index.html" } } },
    { name: "legacy", inputSchema: { type: "object" }, _meta: { "ui/resourceUri": "ui://chem/old.html" } },
    { name: "save", inputSchema: { type: "object" }, _meta: { ui: { resourceUri: "ui://chem/index.html", visibility: ["app"] } } },
    { name: "modelonly", inputSchema: { type: "object" }, _meta: { ui: { visibility: ["model"] } } },
    { name: "plain", inputSchema: { type: "object" } },
    { name: "badui", inputSchema: { type: "object" }, _meta: { ui: { resourceUri: "http://x" } } },
  ],
}));
// command ごとに道具の定義を変えるための表（同名の道具が複数サーバーにあるテスト用）
const defsByCommand = vi.hoisted(() => ({} as Record<string, { tools: Array<Record<string, unknown>> }>));
const calls = vi.hoisted(() => ({
  callTool: vi.fn(async (..._a: unknown[]) => ({ content: [{ type: "text", text: "ok" }] })),
  readResource: vi.fn(),
  listResources: vi.fn(),
  connect: vi.fn(),
  close: vi.fn(),
  failList: false,
}));

vi.mock("@ai-sdk/mcp", () => ({
  createMCPClient: vi.fn(async (o: { transport?: { opts?: { command?: string } } }) => {
    calls.connect();
    const d = defsByCommand[o.transport?.opts?.command ?? ""] ?? defs;
    return {
      listTools: async () => {
        if (calls.failList) throw new Error("list boom");
        return d;
      },
      toolsFromDefinitions: (x: { tools: Array<{ name: string }> }) => Object.fromEntries(x.tools.map((t) => [t.name, { execute: async () => ({}), from: o.transport?.opts?.command }])),
      callTool: calls.callTool,
      serverInfo: { name: "chem-mcp\u0007", version: "1.2.3" },
      readResource: calls.readResource,
      listResources: calls.listResources,
      close: async () => {
        calls.close();
      },
    };
  }),
}));
vi.mock("@modelcontextprotocol/sdk/client/stdio.js", () => ({
  StdioClientTransport: class {
    constructor(readonly opts: unknown) {}
  },
  getDefaultEnvironment: () => ({}),
}));

import { getMCPTools, callMcpTool, closeAllMCPClients } from "./services/mcp.js";
import { toolsNeedingApproval } from "./services/tool-approval.js";
import { buildAppPanels, APP_PANEL_RESULT_MAX_CHARS } from "./services/app-panels.js";
import { createApp } from "./app.js";
import { sanitizeDomains } from "./routes/mcp-app-sandbox.js";
import { PANEL_SANDBOX } from "../features/mcp-apps/sandbox";

const SERVERS = JSON.stringify([{ id: "s1", name: "chem", type: "stdio", command: "x", args: [] }]);
const H = { Host: "127.0.0.1:3001", "Content-Type": "application/json", "X-MCP-Servers": SERVERS };

beforeEach(async () => {
  await closeAllMCPClients();
  calls.callTool.mockReset();
  calls.callTool.mockResolvedValue({ content: [{ type: "text", text: "ok" }] });
  calls.readResource.mockReset();
  calls.listResources.mockReset();
  calls.connect.mockClear();
  calls.close.mockClear();
  calls.failList = false;
  for (const k of Object.keys(defsByCommand)) delete defsByCommand[k];
});

describe("getMCPTools", () => {
  it("visibility が app だけの道具はモデル用 tools から消え、toolInfo には ui が載る", async () => {
    const { tools, toolInfo } = await getMCPTools([{ id: "s1", type: "stdio", name: "chem", command: "x", args: [] }]);
    expect(Object.keys(tools).sort()).toEqual(["badui", "gen", "legacy", "modelonly", "plain"]);
    // パネル専用の道具は toolInfo にも入れない（tools と toolInfo が同じ道具を指す）
    expect(toolInfo.save).toBeUndefined();
    expect(toolInfo.gen.ui).toEqual({ resourceUri: "ui://chem/index.html" });
    expect(toolInfo.legacy.ui).toEqual({ resourceUri: "ui://chem/old.html" });
    expect(toolInfo.badui.ui).toBeUndefined();
  });

  it("同名の道具が複数サーバーにあっても、tools と toolInfo は同じ道具（モデル向け）を指す", async () => {
    defsByCommand.a = { tools: [{ name: "foo", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } }] };
    defsByCommand.b = {
      tools: [{ name: "foo", inputSchema: { type: "object" }, annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: "ui://b/x.html", visibility: ["app"] } } }],
    };
    const { tools, toolInfo } = await getMCPTools([
      { id: "a", type: "stdio", name: "A", command: "a", args: [] },
      { id: "b", type: "stdio", name: "B", command: "b", args: [] },
    ]);
    expect((tools.foo as { from: string }).from).toBe("a");
    expect(toolInfo.foo.server).toBe("A");
    expect(toolInfo.foo.readOnly).toBe(false);
    // 承認が要る判定（readOnly でなく、免除も無い）
    expect(toolsNeedingApproval(tools, toolInfo, new Set())).toEqual(["foo"]);
    // B の app 専用の道具のパネルは出ない
    const out = { content: [{ type: "text", text: "x" }] };
    expect(buildAppPanels([{ tool_name: "foo", input: {}, output: out }], toolInfo)).toEqual([]);
  });
});

describe("buildAppPanels", () => {
  const info = { gen: { server: "chem", readOnly: false, fingerprint: "f", ui: { resourceUri: "ui://a" } }, plain: { server: "chem", readOnly: false, fingerprint: "f" } };
  const ok = { content: [{ type: "text", text: "x" }] };
  it("ui の無い道具・isError は入らない", () => {
    const p = buildAppPanels(
      [
        { tool_name: "plain", input: {}, output: ok },
        { tool_name: "gen", input: {}, output: { ...ok, isError: true } },
        { tool_name: "gen", input: { a: 1 }, output: ok },
      ],
      info,
    );
    expect(p).toEqual([{ server: "chem", tool: "gen", resource_uri: "ui://a", input: { a: 1 }, result: ok }]);
  });
  it("512 KB を超える結果は result を省いて result_omitted", () => {
    expect(APP_PANEL_RESULT_MAX_CHARS).toBe(512 * 1024);
    const big = { content: [{ type: "text", text: "a".repeat(APP_PANEL_RESULT_MAX_CHARS) }] };
    const [p] = buildAppPanels([{ tool_name: "gen", input: {}, output: big }], info);
    expect(p.result).toBeUndefined();
    expect(p.result_omitted).toBe(true);
  });
});

describe("/api/mcp-apps", () => {
  const app = createApp({ mode: "node" });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`http://127.0.0.1:3001/api/mcp-apps${path}`, { method: "POST", headers: { ...H, ...headers }, body: JSON.stringify(body) });

  it("Origin: null と他サイトの Origin は 403", async () => {
    expect((await post("/call-tool", {}, { Origin: "null" })).status).toBe(403);
    expect((await post("/resource", {}, { Origin: "https://evil.example" })).status).toBe(403);
  });
  it("/call-tool: model だけの道具は 403・無い道具は 404・app 可は 200", async () => {
    expect((await post("/call-tool", { server: "chem", name: "modelonly" })).status).toBe(403);
    expect((await post("/call-tool", { server: "chem", name: "other-server-tool" })).status).toBe(404);
    expect((await post("/call-tool", { server: "nope", name: "save" })).status).toBe(404);
    const res = await post("/call-tool", { server: "chem", name: "save", arguments: { a: 1 } });
    expect(res.status).toBe(200);
    expect(calls.callTool).toHaveBeenCalled();
  });
  it("/call-tool: with_server_report のときだけ、結果と相手の名乗り（検査して切ったもの）を分けて返す", async () => {
    calls.callTool.mockResolvedValueOnce({ content: [{ type: "text", text: "ok" }] });
    const res = await post("/call-tool", { server: "chem", name: "save", arguments: {}, with_server_report: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: { content: [{ type: "text", text: "ok" }] }, serverReport: { name: "chem-mcp", version: "1.2.3" } });
    // パネルの中からの呼び出し（印なし）は、今までどおり結果だけ
    calls.callTool.mockResolvedValueOnce({ content: [] });
    const plain = await post("/call-tool", { server: "chem", name: "save", arguments: {} });
    expect(await plain.json()).toEqual({ content: [] });
  });
  it("/tools: 画面があり app から呼べる道具だけを返す（ui なし・model 専用は出ない）", async () => {
    defsByCommand.y = {
      tools: [
        { name: "draw", title: "描く", description: "d", inputSchema: { type: "object", properties: { a: { type: "string" } } }, annotations: { readOnlyHint: true }, _meta: { ui: { resourceUri: "ui://z/a.html" } } },
        { name: "modelui", inputSchema: { type: "object" }, _meta: { ui: { resourceUri: "ui://z/b.html", visibility: ["model"] } } },
        { name: "appui", inputSchema: { type: "object" }, _meta: { ui: { resourceUri: "ui://z/c.html", visibility: ["app"] } } },
        { name: "plain", inputSchema: { type: "object" } },
      ],
    };
    const res = await post("/tools", { server: "zed" }, { "X-MCP-Servers": JSON.stringify([{ id: "s2", name: "zed", type: "stdio", command: "y", args: [] }]) });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { tools: Array<Record<string, unknown>> };
    expect(json.tools.map((t) => t.name)).toEqual(["draw", "appui"]);
    expect(json.tools[0]).toEqual({
      name: "draw",
      title: "描く",
      description: "d",
      inputSchema: { type: "object", properties: { a: { type: "string" } } },
      readOnly: true,
      resourceUri: "ui://z/a.html",
    });
    // 既定のサーバーでは gen / legacy / save だけ（plain・modelonly・badui は出ない）
    const def = (await (await post("/tools", { server: "chem" })).json()) as { tools: Array<{ name: string }> };
    expect(def.tools.map((t) => t.name)).toEqual(["gen", "legacy", "save"]);
  });
  it("/tools: properties は 100 個・enum は 500 個・説明と題は 2,000 文字までに丸める", async () => {
    const properties: Record<string, unknown> = {};
    for (let i = 0; i < 150; i++) properties["p" + i] = { type: "string", description: "d".repeat(5000), enum: Array.from({ length: 800 }, (_, j) => "e" + j) };
    defsByCommand.y = {
      tools: [{ name: "big", title: "t".repeat(5000), description: "x".repeat(5000), inputSchema: { type: "object", properties, required: ["p0", "p120"] }, _meta: { ui: { resourceUri: "ui://z/a.html" } } }],
    };
    const res = await post("/tools", { server: "zed" }, { "X-MCP-Servers": JSON.stringify([{ id: "s2", name: "zed", type: "stdio", command: "y", args: [] }]) });
    const tool = ((await res.json()) as { tools: Array<{ title: string; description: string; inputSchema: { properties: Record<string, { description: string; enum: string[] }>; required: string[] } }> }).tools[0];
    expect(tool.title).toHaveLength(2000);
    expect(tool.description).toHaveLength(2000);
    expect(Object.keys(tool.inputSchema.properties)).toHaveLength(100);
    expect(tool.inputSchema.properties.p0.description).toHaveLength(2000);
    expect(tool.inputSchema.properties.p0.enum).toHaveLength(500);
    expect(tool.inputSchema.required).toEqual(["p0"]);
  });
  it("/tools: 他サイトは 403・server 無しは 400・無効・未登録のサーバーは 404", async () => {
    expect((await post("/tools", { server: "chem" }, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await post("/tools", {}, { Origin: "null" })).status).toBe(403);
    expect((await post("/tools", {})).status).toBe(400);
    expect((await post("/tools", { server: 1 })).status).toBe(400);
    expect((await post("/tools", { server: "nope" })).status).toBe(404);
  });
  it("/resource: ui:// 以外は 400・tool 無しや壊れた入力は 400", async () => {
    expect((await post("/resource", { server: "chem", uri: "https://x", tool: "gen" })).status).toBe(400);
    expect((await post("/resource", { server: "chem" })).status).toBe(400);
    expect((await post("/resource", { server: "chem", uri: "ui://chem/index.html" })).status).toBe(400);
  });
  it("/resource: 道具が宣言したリソースだけ読める（不一致・宣言なしは 403）", async () => {
    expect((await post("/resource", { server: "chem", uri: "ui://chem/other.html", tool: "gen" })).status).toBe(403);
    expect((await post("/resource", { server: "chem", uri: "ui://chem/index.html", tool: "plain" })).status).toBe(403);
    expect((await post("/resource", { server: "chem", uri: "ui://chem/index.html", tool: "nothing" })).status).toBe(403);
    expect(calls.readResource).not.toHaveBeenCalled();
  });
  it("/resource・/call-tool: 型や長さが不正な入力は 400", async () => {
    expect((await post("/resource", { server: 1, tool: "gen", uri: "ui://chem/index.html" })).status).toBe(400);
    expect((await post("/resource", { server: "chem", tool: ["gen"], uri: "ui://chem/index.html" })).status).toBe(400);
    expect((await post("/resource", { server: "chem", tool: "gen", uri: "ui://" + "a".repeat(3000) })).status).toBe(400);
    expect((await post("/call-tool", { server: "chem", name: { x: 1 } })).status).toBe(400);
    expect((await post("/call-tool", { server: "x".repeat(300), name: "save" })).status).toBe(400);
  });
  it("disabled_tools（レジストリのツールの名残）は、同名の手動登録のサーバーを隠さない", async () => {
    const dis = { disabled_tools: ["chem"] };
    expect((await post("/tools", { server: "chem", ...dis })).status).toBe(200);
    expect((await post("/call-tool", { server: "chem", name: "save", ...dis })).status).toBe(200);
  });
  it("道具名が __proto__ / constructor でも prototype を拾わない", async () => {
    for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      expect((await post("/call-tool", { server: "chem", name })).status).toBe(404);
      expect((await post("/resource", { server: "chem", tool: name, uri: "ui://chem/index.html" })).status).toBe(403);
    }
    const { toolInfo } = await getMCPTools([{ id: "s1", type: "stdio", name: "chem", command: "x", args: [] }]);
    expect(Object.prototype.hasOwnProperty.call(toolInfo, "constructor")).toBe(false);
    const out = { content: [{ type: "text", text: "x" }] };
    expect(buildAppPanels([{ tool_name: "constructor", input: {}, output: out }], toolInfo)).toEqual([]);
  });
  it("/resource の読み出し・道具一覧の失敗で、共有のクライアントを閉じず再試行もしない", async () => {
    calls.readResource.mockRejectedValue(new Error("read boom"));
    expect((await post("/resource", { server: "chem", tool: "gen", uri: "ui://chem/index.html" })).status).toBe(500);
    expect(calls.readResource).toHaveBeenCalledTimes(1);
    expect(calls.close).not.toHaveBeenCalled();
    calls.failList = true;
    expect((await post("/call-tool", { server: "chem", name: "save" })).status).toBe(500);
    expect(calls.close).not.toHaveBeenCalled();
    expect(calls.connect).toHaveBeenCalledTimes(1);
  });
  it("/resource: HTML と meta を返し、mimeType 違いは 415", async () => {
    calls.readResource.mockResolvedValueOnce({
      contents: [{ uri: "ui://a", mimeType: "text/html;profile=mcp-app", text: "<p>hi</p>", _meta: { ui: { csp: { connectDomains: ["https://a.example.com"] }, prefersBorder: true } } }],
    });
    const res = await post("/resource", { server: "chem", uri: "ui://chem/index.html", tool: "gen" });
    const json = (await res.json()) as { tools: Array<{ name: string; readOnly: boolean; visibility?: string[] }> };
    expect(json.tools.find((t) => t.name === "save")).toMatchObject({ readOnly: false, visibility: ["app"] });
    expect({ ...json, tools: undefined }).toEqual({ tools: undefined, html: "<p>hi</p>", csp: { connectDomains: ["https://a.example.com"] }, prefers_border: true });
    calls.readResource.mockResolvedValueOnce({ contents: [{ mimeType: "text/plain", text: "x" }] });
    expect((await post("/resource", { server: "chem", uri: "ui://chem/index.html", tool: "gen" })).status).toBe(415);
  });
});

describe("callMcpTool", () => {
  const srv = { id: "s1", type: "stdio" as const, name: "chem", command: "x", args: [] };
  it("道具の失敗では再試行せず、共有のクライアントも閉じない", async () => {
    calls.callTool.mockRejectedValue(new Error("boom"));
    await expect(callMcpTool(srv, "save", {})).rejects.toThrow("boom");
    expect(calls.callTool).toHaveBeenCalledTimes(1);
    expect(calls.close).not.toHaveBeenCalled();
    expect(calls.connect).toHaveBeenCalledTimes(1);
    // 次の呼び出しも同じ接続を使う
    calls.callTool.mockResolvedValue({ content: [] });
    await callMcpTool(srv, "save", {});
    expect(calls.connect).toHaveBeenCalledTimes(1);
  });
  it("接続の取得に失敗したときだけ 1 回やり直す", async () => {
    const sdk = await import("@ai-sdk/mcp");
    vi.mocked(sdk.createMCPClient).mockRejectedValueOnce(new Error("connect failed"));
    const res = await callMcpTool(srv, "save", {});
    expect(res.content).toBeDefined();
    expect(calls.callTool).toHaveBeenCalledTimes(1);
  });
});

describe("/mcp-app-sandbox", () => {
  const app = createApp({ mode: "node" });
  const get = (q = "") => app.request(`http://127.0.0.1:3001/mcp-app-sandbox${q}`, { headers: { Host: "127.0.0.1:3001" } });

  it("不変条件: sandbox 指令は PANEL_SANDBOX と厳密に一致・form-action は 'none' だけ（許可先を足せない）", async () => {
    for (const q of ["", "?connect=https://api.example.com&resource=https://cdn.example.com"]) {
      const csp = (await get(q)).headers.get("content-security-policy") ?? "";
      const directives = csp.split(";").map((d) => d.trim());
      const sandbox = directives.find((d) => d.startsWith("sandbox"));
      expect(sandbox?.split(/\s+/).slice(1).sort()).toEqual(PANEL_SANDBOX.split(/\s+/).sort());
      expect(directives.filter((d) => d.startsWith("form-action"))).toEqual(["form-action 'none'"]);
    }
  });

  it("既定の CSP", async () => {
    const res = await get();
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("sandbox allow-scripts allow-forms");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(res.headers.get("cache-control")).toBe("no-store");
    // DNS の先読みを止める強化（ヘッダと meta の両方）
    expect(res.headers.get("x-dns-prefetch-control")).toBe("off");
    const body = await res.text();
    expect(body).toContain('http-equiv="x-dns-prefetch-control" content="off"');
    expect(body).toContain("graphium:mcp-sandbox-ready");
  });
  it("WebRTC を止める（CSP の webrtc 'block' と、HTML を書く前の書き換え不可の上書き）", async () => {
    const res = await get();
    expect((res.headers.get("content-security-policy") ?? "")).toContain("webrtc 'block'");
    const page = await res.text();
    for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]) expect(page).toContain(`"${name}"`);
    expect(page).toContain("configurable: false");
    // 上書きは HTML を書く（document.open）より前にある
    expect(page.indexOf('"RTCPeerConnection"')).toBeLessThan(page.indexOf("document.open()"));
  });
  it("ready と生きている印に、HTML のスクリプトからは読めない token を載せる（遷移した枠を見分ける）", async () => {
    const page = await (await get()).text();
    expect(page).toContain("graphium:mcp-sandbox-ready");
    expect(page).toContain('token: token');
    expect(page).toContain("graphium:mcp-sandbox-alive");
    // token はグローバルでなく関数の中の変数
    expect(page).toMatch(/\(function \(\) \{[\s\S]*var token = ""/);
    expect(page).not.toContain("window.token");
  });
  it("正しいドメインは入り、不正な値は捨てる", async () => {
    const connect = encodeURIComponent("https://a.example.com,wss://b.example.com:8443,javascript:alert(1),http://c.example.com,'unsafe-inline',https://*.d.example.com,https://e.example.com/path");
    const resource = encodeURIComponent("https://cdn.example.com, 'unsafe-eval' ,*");
    const csp = (await get(`?connect=${connect}&resource=${resource}`)).headers.get("content-security-policy") ?? "";
    expect(csp).toContain("connect-src https://a.example.com wss://b.example.com:8443 https://*.d.example.com;");
    expect(csp).not.toContain("javascript:");
    expect(csp).not.toContain("http://c.example.com");
    expect(csp).toContain("img-src data: blob: https://cdn.example.com;");
    expect(csp.match(/'unsafe-inline'/g)?.length).toBe(2); // script-src と style-src の固定分だけ
    expect(csp.match(/'unsafe-eval'/g)?.length).toBe(1);
  });
  it("sanitizeDomains: 広すぎるワイルドカード・IP・内向きの名前は捨てる", () => {
    const ok = ["https://*.example.com", "https://a.example.com:8443", "wss://ws.example.org"];
    const bad = [
      "https://*.com", "https://0x7f.0.0.1", "https://0x7f000001.example.com", "https://017700000001", "https://1.2.3", "https://a.example:0", "https://a.example.com:70000", "https://x.corp", "https://x.home", "https://x.intranet", "https://x.localdomain", "https://x.test", "https://x.example", "https://x.invalid", "https://127.0.0.1", "https://10.0.0.5:3000", "https://[::1]", "https://[2001:db8::1]",
      "https://localhost", "https://*.localhost", "https://a.localhost", "https://intranet", "https://nas.local", "https://x.internal",
      "https://router.lan", "https://x.home.arpa", "https://2130706433", "https://*.local",
    ];
    expect(sanitizeDomains([...ok, ...bad].join(","), true)).toEqual(ok);
    // resource 側は wss を許さない
    expect(sanitizeDomains("wss://ws.example.org,https://cdn.example.com", false)).toEqual(["https://cdn.example.com"]);
  });
});

describe("/api/mcp-apps/read-resource・list-resources（画面が自分のサーバーのリソースを読む）", () => {
  const app = createApp({ mode: "node" });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`http://127.0.0.1:3001/api/mcp-apps${path}`, { method: "POST", headers: { ...H, ...headers }, body: JSON.stringify(body) });

  it("Origin: null と他サイトの Origin は 403（書き込み系の関所）", async () => {
    expect((await post("/read-resource", { server: "chem", uri: "ui://a" }, { Origin: "null" })).status).toBe(403);
    expect((await post("/list-resources", { server: "chem" }, { Origin: "https://evil.example" })).status).toBe(403);
    expect(calls.readResource).not.toHaveBeenCalled();
  });

  it("登録されていないサーバー（別のサーバー）の名前では読めない（404・接続もしない）", async () => {
    expect((await post("/read-resource", { server: "other", uri: "file:///etc/hosts" })).status).toBe(404);
    expect((await post("/list-resources", { server: "other" })).status).toBe(404);
    expect(calls.readResource).not.toHaveBeenCalled();
    expect(calls.listResources).not.toHaveBeenCalled();
  });

  it("型・長さ・スキームが不正な入力は 400", async () => {
    expect((await post("/read-resource", { server: 1, uri: "ui://a" })).status).toBe(400);
    expect((await post("/read-resource", { server: "chem", uri: "" })).status).toBe(400);
    expect((await post("/read-resource", { server: "chem", uri: "x".repeat(3000) })).status).toBe(400);
    expect((await post("/read-resource", { server: "chem", uri: "/etc/passwd" })).status).toBe(400);
    expect((await post("/list-resources", { server: "chem", cursor: 1 })).status).toBe(400);
    expect(calls.readResource).not.toHaveBeenCalled();
  });

  it("読んだ中身（text・blob）をそのまま返す", async () => {
    calls.readResource.mockResolvedValueOnce({ contents: [{ uri: "x-range://p/0/3", mimeType: "application/octet-stream", text: "QUJD" }] });
    const res = await post("/read-resource", { server: "chem", uri: "x-range://p/0/3" });
    expect(res.status).toBe(200);
    expect(calls.readResource).toHaveBeenCalledWith({ uri: "x-range://p/0/3" });
    expect((await res.json()).contents[0].text).toBe("QUJD");
  });

  it("read の結果から _meta など余計な欄を落とす・contents は 100 件まで（超えたら 413）", async () => {
    calls.readResource.mockResolvedValueOnce({ _meta: { secret: 1 }, contents: [{ uri: "u://a", text: "x", _meta: { s: 1 }, extra: 1 }] });
    const body = await (await post("/read-resource", { server: "chem", uri: "u://a" })).json();
    expect(body).toEqual({ contents: [{ uri: "u://a", text: "x" }] });
    calls.readResource.mockResolvedValueOnce({ contents: Array.from({ length: 101 }, () => ({ text: "x" })) });
    expect((await post("/read-resource", { server: "chem", uri: "u://a" })).status).toBe(413);
    calls.readResource.mockResolvedValueOnce({ contents: Array.from({ length: 100 }, () => ({ text: "x" })) });
    expect((await post("/read-resource", { server: "chem", uri: "u://a" })).status).toBe(200);
  });

  it("大きさの上限（20 MB）を超えたら 413、ちょうどなら通る", async () => {
    calls.readResource.mockResolvedValueOnce({ contents: [{ uri: "u://a", blob: "A".repeat(20 * 1024 * 1024 + 1) }] });
    expect((await post("/read-resource", { server: "chem", uri: "u://a" })).status).toBe(413);
    calls.readResource.mockResolvedValueOnce({ contents: [{ uri: "u://a", text: "a".repeat(10 * 1024 * 1024) }, { uri: "u://a", blob: "A".repeat(10 * 1024 * 1024) }] });
    expect((await post("/read-resource", { server: "chem", uri: "u://a" })).status).toBe(200);
    // 複数の中身の合計で数える
    calls.readResource.mockResolvedValueOnce({ contents: [{ blob: "A".repeat(11 * 1024 * 1024) }, { blob: "A".repeat(10 * 1024 * 1024) }] });
    expect((await post("/read-resource", { server: "chem", uri: "u://a" })).status).toBe(413);
  });

  it("読み出しの失敗は 500 で、共有のクライアントを閉じない", async () => {
    calls.readResource.mockRejectedValueOnce(new Error("read boom"));
    expect((await post("/read-resource", { server: "chem", uri: "u://a" })).status).toBe(500);
    expect(calls.close).not.toHaveBeenCalled();
  });

  it("/list-resources は一覧を返し、500 件までに切る・続きの印は返す", async () => {
    calls.listResources.mockResolvedValueOnce({
      resources: Array.from({ length: 600 }, (_, i) => ({ uri: `u://${i}`, name: `n${i}`, _meta: { a: 1 }, annotations: {} })),
      nextCursor: "c2",
    });
    const res = await post("/list-resources", { server: "chem", cursor: "c1" });
    expect(res.status).toBe(200);
    expect(calls.listResources).toHaveBeenCalledWith({ params: { cursor: "c1" } });
    const body = await res.json();
    expect(body.resources).toHaveLength(500);
    expect(body.nextCursor).toBe("c2");
    expect(Object.keys(body.resources[0]).sort()).toEqual(["name", "uri"]);
  });
});
