// MCP Apps のパネル用 API（画面の隔離枠から使う）
//   POST /api/mcp-apps/resource   — ui:// の HTML リソースを読む（その道具が宣言したリソースだけ）
//   POST /api/mcp-apps/tools      — 画面付きで、利用者が直接呼べる道具の一覧（ノートの「道具の画面」の設定用）
//   POST /api/mcp-apps/call-tool — パネルから道具を直接呼ぶ（visibility に "app" を含む道具だけ）
// 書き込み系なので、他のサイト・Origin: null からは app.ts の検査で 403 になる。

import { Hono } from "hono";
import { callMcpTool, listMcpToolDefinitions, listMcpToolInfo, readMcpResource, redactQuery, toolInfoFromDefinition } from "../services/mcp.js";
import { buildChatMcpServers } from "../services/chat-mcp-servers.js";

const app = new Hono();

const MCP_APP_MIME = "text/html;profile=mcp-app";
const MAX_HTML_BYTES = 10 * 1024 * 1024;
const CALL_TIMEOUT_MS = 60_000;

function errorMessage(err: unknown): string {
  return redactQuery(err instanceof Error ? err.message : String(err));
}

function strList(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((x): x is string => typeof x === "string");
  return out.length > 0 ? out : undefined;
}

/** 長さの上限つきの空でない文字列（保存されたチャットの値は他人のノート由来もあるので、型と長さを見る） */
function shortStr(v: unknown, max = 256): string {
  return typeof v === "string" && v.length > 0 && v.length <= max ? v : "";
}

/** 画面で無効にしたサーバー名（チャットの無効化をパネル用の経路にも当てる） */
function disabledToolsOf(body: Record<string, unknown>): string[] {
  return Array.isArray(body.disabled_tools) ? body.disabled_tools.filter((x): x is string => typeof x === "string") : [];
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

async function readBody(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown> | null> {
  try {
    const b = await c.req.json();
    return isObject(b) ? b : null;
  } catch {
    return null;
  }
}

app.post("/resource", async (c) => {
  const body = await readBody(c);
  const serverName = shortStr(body?.server);
  const uri = shortStr(body?.uri, 2048);
  const toolName = shortStr(body?.tool);
  if (!body || !serverName || !uri || !toolName) return c.json({ error: "server, tool and uri are required" }, 400);
  if (!uri.startsWith("ui://")) return c.json({ error: "uri must start with ui://" }, 400);

  try {
    const { servers } = await buildChatMcpServers(c, { disabledTools: disabledToolsOf(body) });
    const server = servers.find((s) => s.name === serverName);
    if (!server) return c.json({ error: "server not found" }, 404);

    // 保存されたチャット（他人のノート由来もある）の値をそのまま信じない。
    // 読ませるのは、その道具の定義が ui.resourceUri として宣言したリソースだけ
    const infos = await listMcpToolInfo(server);
    const declared = Object.prototype.hasOwnProperty.call(infos, toolName) ? infos[toolName].ui?.resourceUri : undefined;
    if (!declared || declared !== uri) return c.json({ error: "resource is not declared by the tool" }, 403);

    const res = await readMcpResource(server, uri);
    const content = (res.contents ?? []).find((x) => typeof x.text === "string");
    if (!content || typeof content.text !== "string") return c.json({ error: "resource has no text content" }, 415);
    const mime = (content.mimeType ?? "").replace(/\s+/g, "").toLowerCase();
    if (mime !== MCP_APP_MIME) return c.json({ error: `unsupported mimeType: ${content.mimeType ?? ""}` }, 415);
    if (Buffer.byteLength(content.text, "utf8") > MAX_HTML_BYTES) return c.json({ error: "resource too large" }, 413);

    // _meta は content 側を優先し、無ければ resources/read 結果側を見る
    const ui = (m: unknown): Record<string, unknown> => {
      const u = isObject(m) && isObject(m.ui) ? m.ui : {};
      return u;
    };
    const fromContent = ui(content._meta);
    const fromResult = ui(res._meta);
    const pick = (k: string): unknown => fromContent[k] ?? fromResult[k];
    const cspRaw = pick("csp");
    const csp = isObject(cspRaw)
      ? {
          ...(strList(cspRaw.connectDomains) ? { connectDomains: strList(cspRaw.connectDomains) } : {}),
          ...(strList(cspRaw.resourceDomains) ? { resourceDomains: strList(cspRaw.resourceDomains) } : {}),
        }
      : undefined;
    const permissions = pick("permissions");
    const prefersBorder = pick("prefersBorder");
    // 画面が承認の判定（readOnly）と呼び出しの可否（visibility）に使う、そのサーバーの道具の一覧
    const tools = Object.entries(infos).map(([name, i]) => ({
      name,
      ...(i.title ? { title: i.title } : {}),
      readOnly: i.readOnly,
      ...(i.visibility ? { visibility: i.visibility } : {}),
      // URL を受け取る道具と、中身の指紋（パネルからの呼び出しも、チャットと同じく確かめる）
      ...(i.takesUrl ? { takesUrl: true } : {}),
      fingerprint: i.fingerprint,
    }));
    return c.json({
      html: content.text,
      tools,
      ...(csp && Object.keys(csp).length > 0 ? { csp } : {}),
      ...(isObject(permissions) ? { permissions } : {}),
      ...(typeof prefersBorder === "boolean" ? { prefers_border: prefersBorder } : {}),
    });
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 500);
  }
});

// /tools の応答の上限（巨大な定義で画面を重くしない。超えた分は落とす）
const MAX_PROPERTIES = 100;
const MAX_ENUM = 500;
const MAX_TEXT = 2000;

function clip(v: unknown): unknown {
  return typeof v === "string" ? v.slice(0, MAX_TEXT) : v;
}

/** 1 項目の定義を丸める（description / title の長さ・enum の個数。items の中も同じ） */
function clampProp(raw: unknown, depth = 0): unknown {
  if (!isObject(raw)) return raw;
  const out: Record<string, unknown> = { ...raw };
  if ("description" in out) out.description = clip(out.description);
  if ("title" in out) out.title = clip(out.title);
  if (Array.isArray(out.enum)) out.enum = out.enum.slice(0, MAX_ENUM);
  if (depth < 1 && isObject(out.items)) out.items = clampProp(out.items, depth + 1);
  return out;
}

/** inputSchema を丸める（properties は先頭から 100 個まで。落とした項目は required からも外す） */
export function clampInputSchema(schema: unknown): Record<string, unknown> {
  if (!isObject(schema)) return { type: "object" };
  const out: Record<string, unknown> = { ...schema };
  if (isObject(schema.properties)) {
    const props: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(schema.properties).slice(0, MAX_PROPERTIES)) props[k] = clampProp(v);
    out.properties = props;
    if (Array.isArray(schema.required)) out.required = schema.required.filter((x) => typeof x === "string" && x in props);
  }
  return out;
}

app.post("/tools", async (c) => {
  const body = await readBody(c);
  const serverName = shortStr(body?.server);
  if (!body || !serverName) return c.json({ error: "server is required" }, 400);

  try {
    const { servers } = await buildChatMcpServers(c, { disabledTools: disabledToolsOf(body) });
    const server = servers.find((s) => s.name === serverName);
    if (!server) return c.json({ error: "server not found" }, 404);

    // ui の resourceUri を持ち、visibility に "app" を含む（省略は両方）道具だけ。
    // 画面を描くために呼べる道具で、モデル専用の道具・画面の無い道具は出さない
    const defs = await listMcpToolDefinitions(server);
    const tools = [];
    for (const d of defs) {
      if (typeof d.name !== "string" || !d.name) continue;
      const info = toolInfoFromDefinition(d as Parameters<typeof toolInfoFromDefinition>[0], server);
      if (!info.ui) continue;
      if (info.visibility && !info.visibility.includes("app")) continue;
      tools.push({
        name: d.name,
        ...(info.title ? { title: info.title.slice(0, MAX_TEXT) } : {}),
        ...(typeof d.description === "string" && d.description ? { description: d.description.slice(0, MAX_TEXT) } : {}),
        inputSchema: clampInputSchema(d.inputSchema),
        readOnly: info.readOnly,
        resourceUri: info.ui.resourceUri,
      });
    }
    return c.json({ tools });
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 500);
  }
});

app.post("/call-tool", async (c) => {
  const body = await readBody(c);
  const serverName = shortStr(body?.server);
  const name = shortStr(body?.name);
  if (!body || !serverName || !name) return c.json({ error: "server and name are required" }, 400);
  if (body.arguments !== undefined && !isObject(body.arguments)) return c.json({ error: "arguments must be an object" }, 400);
  const args = (body.arguments as Record<string, unknown> | undefined) ?? {};

  try {
    const { servers } = await buildChatMcpServers(c, { disabledTools: disabledToolsOf(body) });
    const server = servers.find((s) => s.name === serverName);
    if (!server) return c.json({ error: "server not found" }, 404);

    const infos = await listMcpToolInfo(server);
    const info = Object.prototype.hasOwnProperty.call(infos, name) ? infos[name] : undefined;
    if (!info) return c.json({ error: "tool not found" }, 404);
    // 省略は ["model","app"] 扱い。"app" を含まない（モデル専用の）道具はパネルから呼ばせない
    if (info.visibility && !info.visibility.includes("app")) return c.json({ error: "tool is not callable from apps" }, 403);

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CALL_TIMEOUT_MS);
    try {
      const result = await Promise.race([
        callMcpTool(server, name, args, ctrl.signal),
        new Promise<never>((_, reject) => {
          ctrl.signal.addEventListener("abort", () => reject(new Error("Tool call timeout")));
        }),
      ]);
      return c.json(result);
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 500);
  }
});

export default app;
