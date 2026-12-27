// MCP Apps のパネル用 API（画面の隔離枠から使う）
//   POST /api/mcp-apps/resource   — ui:// の HTML リソースを読む（その道具が宣言したリソースだけ）
//   POST /api/mcp-apps/read-resource — 画面が自分のサーバーのリソースを読む（resources/read。大きさに上限）
//   POST /api/mcp-apps/list-resources — 画面が自分のサーバーのリソースの一覧を見る（resources/list）
//   POST /api/mcp-apps/tools     — 画面付きで、利用者が直接呼べる道具の一覧（ノートの「道具の画面」の設定用）
//   POST /api/mcp-apps/call-tool — パネルから道具を直接呼ぶ（visibility に "app" を含む道具だけ）
//   POST /api/mcp-apps/fill-args — 利用者が選んだ道具 1 つの引数を、一言から AI に埋めさせる（呼ばない）
// 書き込み系なので、他のサイト・Origin: null からは app.ts の検査で 403 になる。

import { Hono } from "hono";
import { callMcpTool, callMcpToolWithServerInfo, listMcpResources, listMcpToolDefinitions, listMcpToolInfo, readMcpResource, redactQuery, toolInfoFromDefinition } from "../services/mcp.js";
import { buildChatMcpServers } from "../services/chat-mcp-servers.js";
import { createModel } from "../services/llm.js";
import { resolveModelConfig } from "../services/header-model.js";
import { runAgentLoop } from "../services/agent-loop.js";
import { FILL_ARGS_SYSTEM_PROMPT, buildFillArgsUserMessage, parseFillArgsOutput } from "../services/mcp-app-fill.js";
import { FILL_REQUEST_MAX_CHARS, checkFilledArgs } from "../../lib/mcp-app-fill.js";
import { toServerReport } from "../../lib/mcp-server-report.js";
import {
  RESOURCE_LIST_LIMITS,
  RESOURCE_LIST_MAX,
  RESOURCE_READ_MAX_BYTES,
  RESOURCE_READ_MAX_CONTENTS,
  RESOURCE_URI_MAX_CHARS,
  classifyResourceRead,
  pickListedResource,
  pickReadContents,
  resourceContentsSize,
} from "../../lib/mcp-app-resource-read.js";
import { errorBody, noModelRegisteredBody, outputTruncatedBody } from "../../lib/ai-error-codes.js";
import { askWithCutOffRetryAddingUsage } from "../services/short-thinking.js";

const app = new Hono();

const MCP_APP_MIME = "text/html;profile=mcp-app";
const MAX_HTML_BYTES = 10 * 1024 * 1024;
const CALL_TIMEOUT_MS = 60_000;

function errorMessage(err: unknown): string {
  return redactQuery(err instanceof Error ? err.message : String(err));
}

/** 60 秒の期限をつける（読み出し・一覧用。期限が来たらエラー） */
function withTimeout<T>(p: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), CALL_TIMEOUT_MS);
  });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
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
    if (new TextEncoder().encode(content.text).length > MAX_HTML_BYTES) return c.json({ error: "resource too large" }, 413);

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
    // 外のページの埋め込み（frameDomains）は未対応。ドメインの中身は渡さず、宣言があるという真偽だけ画面へ渡す
    const frameDomainsDeclared = isObject(cspRaw) && !!strList(cspRaw.frameDomains);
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
      ...(frameDomainsDeclared ? { frame_domains_declared: true } : {}),
      ...(isObject(permissions) ? { permissions } : {}),
      ...(typeof prefersBorder === "boolean" ? { prefers_border: prefersBorder } : {}),
    });
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 500);
  }
});

// 画面が自分のサーバーのリソースを読む。読めるのは body.server のサーバー自身のものだけ
// （/call-tool と同じく、サーバー名で縛る。別のサーバーの URI は、そのサーバーに聞いても答えない）。
// ui:// 以外を読ませてよいかの確認は、利用者に聞く側（画面）の仕事。ここでは大きさと形だけ確かめる
app.post("/read-resource", async (c) => {
  const body = await readBody(c);
  const serverName = shortStr(body?.server);
  const uri = shortStr(body?.uri, RESOURCE_URI_MAX_CHARS);
  if (!body || !serverName || !uri) return c.json({ error: "server and uri are required" }, 400);
  if (!classifyResourceRead(uri)) return c.json({ error: "uri must have a scheme" }, 400);

  try {
    const { servers } = await buildChatMcpServers(c, { disabledTools: disabledToolsOf(body) });
    const server = servers.find((s) => s.name === serverName);
    if (!server) return c.json({ error: "server not found" }, 404);

    {
      const res = await withTimeout(readMcpResource(server, uri), "Resource read timeout");
      const raw = Array.isArray(res.contents) ? res.contents : [];
      if (raw.length > RESOURCE_READ_MAX_CONTENTS) return c.json({ error: "too many contents" }, 413);
      // 画面へ渡すのは uri・mimeType・text・blob だけ（_meta など余計なものは落とす）
      const contents = pickReadContents(raw);
      if (resourceContentsSize(contents) > RESOURCE_READ_MAX_BYTES) return c.json({ error: "resource too large" }, 413);
      return c.json({ contents });
    }
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 500);
  }
});

// 画面が自分のサーバーのリソースの一覧を見る。一覧は名前・URI などだけで中身を含まないので、確認は要らない
// （件数は 500 まで。続きは nextCursor）
app.post("/list-resources", async (c) => {
  const body = await readBody(c);
  const serverName = shortStr(body?.server);
  if (!body || !serverName) return c.json({ error: "server is required" }, 400);
  if (body.cursor !== undefined && typeof body.cursor !== "string") return c.json({ error: "cursor must be a string" }, 400);
  const cursor = typeof body.cursor === "string" && body.cursor.length > 0 && body.cursor.length <= RESOURCE_LIST_LIMITS.cursor ? body.cursor : undefined;

  try {
    const { servers } = await buildChatMcpServers(c, { disabledTools: disabledToolsOf(body) });
    const server = servers.find((s) => s.name === serverName);
    if (!server) return c.json({ error: "server not found" }, 404);
    const res = await withTimeout(listMcpResources(server, cursor), "Resource list timeout");
    // 返すのは uri・name・title・mimeType だけ。文字数も切る
    const resources = (Array.isArray(res.resources) ? res.resources : [])
      .slice(0, RESOURCE_LIST_MAX)
      .map(pickListedResource)
      .filter((r) => r !== null);
    return c.json({
      resources,
      ...(typeof res.nextCursor === "string" && res.nextCursor.length <= RESOURCE_LIST_LIMITS.cursor ? { nextCursor: res.nextCursor } : {}),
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

type PanelToolDef = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  resourceUri: string;
};

/**
 * そのサーバーの、ノートから直接呼べる道具（ui の resourceUri を持ち、visibility に "app" を含む。省略は両方）。
 * 画面を描くために呼べる道具で、モデル専用の道具・画面の無い道具は入れない。/tools と /fill-args で同じ範囲を使う
 */
async function listPanelTools(server: Parameters<typeof listMcpToolDefinitions>[0]): Promise<PanelToolDef[]> {
  const defs = await listMcpToolDefinitions(server);
  const tools: PanelToolDef[] = [];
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
  return tools;
}

app.post("/tools", async (c) => {
  const body = await readBody(c);
  const serverName = shortStr(body?.server);
  if (!body || !serverName) return c.json({ error: "server is required" }, 400);

  try {
    const { servers } = await buildChatMcpServers(c, { disabledTools: disabledToolsOf(body) });
    const server = servers.find((s) => s.name === serverName);
    if (!server) return c.json({ error: "server not found" }, 404);
    return c.json({ tools: await listPanelTools(server) });
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 500);
  }
});

// 一言から引数を埋める（ノートの「道具の画面」の「一言で頼む」）。
// 道具は利用者が選んだもの 1 つだけ。AI には道具を持たせず、返すのは「欄に入れる値」の提案。
// 呼ぶのは利用者が値を見て「描く」を押したとき（/call-tool）で、ここでは呼ばない。
// 考えてから答えるモデルは、欄の多い道具で 1 分を超えることがある（2026-12-26 測定で 2 件）
const FILL_TIMEOUT_MS = 180_000;

app.post("/fill-args", async (c) => {
  const body = await readBody(c);
  const serverName = shortStr(body?.server);
  const name = shortStr(body?.tool);
  const request = typeof body?.request === "string" ? body.request.trim() : "";
  if (!body || !serverName || !name) return c.json({ error: "server and tool are required" }, 400);
  if (!request || request.length > FILL_REQUEST_MAX_CHARS) {
    return c.json({ error: `request must be 1 to ${FILL_REQUEST_MAX_CHARS} characters` }, 400);
  }
  const modelName = body.model === undefined || body.model === "" ? undefined : shortStr(body.model);
  if (body.model !== undefined && body.model !== "" && !modelName) return c.json({ error: "model is invalid" }, 400);

  try {
    const { servers } = await buildChatMcpServers(c, { disabledTools: disabledToolsOf(body) });
    const server = servers.find((s) => s.name === serverName);
    if (!server) return c.json({ error: "server not found" }, 404);
    // /tools と同じ範囲の道具だけ（モデル専用・画面の無い道具は AI に見せない）
    const tool = (await listPanelTools(server)).find((t) => t.name === name);
    if (!tool) return c.json({ error: "tool is not callable from apps" }, 403);

    const modelConfig = resolveModelConfig(c, { modelName });
    if (!modelConfig) return c.json(noModelRegisteredBody(), 400);

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FILL_TIMEOUT_MS);
    const onClientAbort = () => ctrl.abort();
    c.req.raw.signal?.addEventListener("abort", onClientAbort);
    let cutOff = false;
    try {
      const model = await createModel(modelConfig);
      // やり直しも同じ打ち切り（FILL_TIMEOUT_MS）の内側
      const { result } = await askWithCutOffRetryAddingUsage(modelConfig, async (reasoningEffort) => {
        const answer = await runAgentLoop({
          model,
          modelId: modelConfig.modelId,
          systemPrompt: FILL_ARGS_SYSTEM_PROMPT,
          messages: [{ role: "user" as const, content: buildFillArgsUserMessage(tool, request) }],
          // 道具は渡さない（AI はここで何も呼べない）
          maxSteps: 1,
          feature: "mcpApp.fillArgs",
          modelConfig,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          abortSignal: ctrl.signal,
          temperature: 0,
        });
        cutOff ||= answer.finishReason === "length";
        return answer;
      });
      if (result.finishReason === "length") return c.json(outputTruncatedBody(), 502);
      const raw = parseFillArgsOutput(result.message ?? "");
      if (!raw) return c.json({ error: "The AI's reply could not be read.", code: "FILL_UNREADABLE" }, 502);
      const checked = checkFilledArgs(raw, tool.inputSchema);
      if (!checked.ok) {
        // 合わない値は欄にも入れない（呼ばない）。どの項目かは名前だけ返す
        return c.json(
          { error: "The AI's values do not match the tool's input.", code: "FILL_MISMATCH", reason: checked.reason, ...(checked.key ? { key: checked.key.slice(0, 120) } : {}) },
          422,
        );
      }
      return c.json({ args: checked.args, missing: checked.missing, model: result.model ?? modelConfig.name });
    } catch (err) {
      // やり直しの途中で打ち切ったときは、もとの理由（上限で切れた）を伝える
      if (cutOff && ctrl.signal.aborted) return c.json(outputTruncatedBody(), 502);
      throw err;
    } finally {
      clearTimeout(timer);
      c.req.raw.signal?.removeEventListener("abort", onClientAbort);
    }
  } catch (err) {
    // 接続先の URL のクエリ（API キーを載せる人もいる）は伏せる。AI のエラーの code はそのまま
    const body = errorBody(err);
    return c.json({ ...body, error: redactQuery(body.error) }, 500);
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
    const timeout = new Promise<never>((_, reject) => {
      ctrl.signal.addEventListener("abort", () => reject(new Error("Tool call timeout")));
    });
    // 片方の道だけが待つので、待たれなかった側で拒否が浮かないようにする
    timeout.catch(() => {});
    // ノートの道具のブロックの「描く」は、結果と一緒に相手の名乗り（名前と版）を受け取る。
    // パネルの中からの呼び出しは、結果だけ（枠に名乗りを渡さない）
    if (body.with_server_report === true) {
      try {
        const { result, serverInfo } = await Promise.race([callMcpToolWithServerInfo(server, name, args, ctrl.signal), timeout]);
        return c.json({ result, serverReport: toServerReport(serverInfo) });
      } finally {
        clearTimeout(timer);
      }
    }
    try {
      const result = await Promise.race([callMcpTool(server, name, args, ctrl.signal), timeout]);
      return c.json(result);
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return c.json({ error: errorMessage(err) }, 500);
  }
});

export default app;
