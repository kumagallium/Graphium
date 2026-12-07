// MCP サーバーの接続テスト API（と、公式レジストリの検索の中継）
//
// 設定画面で登録した MCP サーバーが「実際に使えるか」をユーザーが確かめるための口。
//
// 登録時に走る parseMcpServersJson は JSON の形しか見ないので、コマンドを打ち間違え
// ても登録は通ってしまう。従来はその失敗が AI チャットを使うまで分からず、しかも
// getMCPTools の graceful degradation で握りつぶされるため「ツールが出てこない」と
// しか見えなかった。ここを叩けば、繋がるか・何のツールが見えるかがその場で分かる。
//
// 検証範囲は MCP プロトコルの握手（initialize → tools/list）まで。プロトコルの規定
// なのでサーバーの中身に依存せず、stdio / SSE / streamable-http のどれでも、どんな
// MCP サーバーでも同じように効く。逆に「トークンのスコープが足りているか」「向き先の
// ワークスペースが正しいか」は繋がっても分からない — そこは実際にツールを呼ぶしかない。

import { Hono, type MiddlewareHandler } from "hono";
import { resolveTestTimeout, testMCPServer, type MCPServerInfo } from "../services/mcp.js";
import { findRuntimes } from "../services/mcp-runtimes.js";
import { UvInstallError, uvManager } from "../services/uv-manager.js";
import { toHeaderRecord } from "../services/env.js";
import { normalizeStdioCwd } from "../services/stdio-cwd.js";

const app = new Hono();

/** リクエストボディを MCPServerInfo に正規化する。不正なら理由を返す */
function parseServer(raw: unknown): { server: MCPServerInfo } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "server object is required" };
  const s = raw as Record<string, unknown>;
  const name = typeof s.name === "string" && s.name.trim() ? s.name.trim() : "";
  if (!name) return { error: "name is required" };
  // id はプールを使わないテストでは使わないが、型を満たすために名前で代用する
  const id = typeof s.id === "string" && s.id ? s.id : name;

  if (s.type === "stdio") {
    const command = typeof s.command === "string" ? s.command.trim() : "";
    if (!command) return { error: "command is required for stdio servers" };
    const args = Array.isArray(s.args) ? s.args.filter((a): a is string => typeof a === "string") : [];
    const env =
      s.env && typeof s.env === "object" && !Array.isArray(s.env)
        ? Object.fromEntries(
            Object.entries(s.env as Record<string, unknown>)
              .filter(([, v]) => typeof v === "string")
              .map(([k, v]) => [k, v as string]),
          )
        : undefined;
    const cwd = normalizeStdioCwd(s.cwd);
    return { server: { id, type: "stdio", name, command, args, env, ...(cwd ? { cwd } : {}) } };
  }

  if (s.type === "remote") {
    const url = typeof s.url === "string" ? s.url.trim() : "";
    if (!url) return { error: "url is required for remote servers" };
    const transport = s.transport === "streamable-http" ? "streamable-http" : "sse";
    const apiKey = typeof s.apiKey === "string" && s.apiKey.trim() ? s.apiKey.trim() : undefined;
    return { server: { id, type: "remote", name, url, transport, apiKey, headers: toHeaderRecord(s.headers) } };
  }

  return { error: 'type must be "stdio" or "remote"' };
}

/**
 * POST /api/mcp/test — 1 サーバーに接続してツール一覧が取れるかを確かめる。
 *
 * 接続できなかったこと自体は「テストの失敗」であってサーバーエラーではないので、
 * HTTP は 200 のまま body の ok で伝える。400 になるのはリクエストが壊れている場合だけ。
 */
app.post("/test", async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }

  const parsed = parseServer((body as Record<string, unknown>)?.server ?? body);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);

  // timeout_ms（任意）: 初回にパッケージを取ってくる npx / uvx のために待ちを延ばせる。上限 180 秒
  const timeoutMs = resolveTestTimeout((body as Record<string, unknown>)?.timeout_ms);
  const result = await testMCPServer(parsed.server, timeoutMs);
  return c.json(result);
});

/**
 * GET /api/mcp/runtimes — stdio の道具を動かす実行ファイル（npx / uvx）の場所。
 * PATH とよくある置き場所を探して絶対パスを返す（無ければ null）。探すだけで何も入れない
 */
app.get("/runtimes", (c) => c.json({ ...findRuntimes(), uv: uvManager.getStatus() }));

// 状態を変える POST は application/json だけ受ける（他サイトのフォーム等から取得が起動されないように。
// Origin の関所は app.ts 側）。本文は受け取らない: 取得元・版・ハッシュは uv-manager の固定値だけ
const requireJson: MiddlewareHandler = async (c, next) => {
  const type = c.req.header("content-type") ?? "";
  if (!/^application\/json\b/i.test(type)) {
    return c.json({ error: "Content-Type must be application/json", code: "UNSUPPORTED_MEDIA_TYPE" }, 415);
  }
  await next();
};
app.use("/runtimes/uv/install", requireJson);
app.use("/runtimes/uv/install/cancel", requireJson);

/** POST /api/mcp/runtimes/uv/install — Graphium 専用の uv の取得を始める（進捗は GET /runtimes の uv で読む） */
app.post("/runtimes/uv/install", (c) => {
  try {
    uvManager.startInstall();
    return c.json(uvManager.getStatus(), 202);
  } catch (err) {
    if (err instanceof UvInstallError) {
      // すでに取得中なら今の状態を返す。配布物が無い OS は 400
      if (err.code === "ALREADY_INSTALLING") return c.json(uvManager.getStatus(), 202);
      return c.json({ error: err.message, code: err.code }, 400);
    }
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

app.post("/runtimes/uv/install/cancel", (c) => {
  uvManager.cancelInstall();
  return c.json({});
});

/** 公式 MCP Registry。行き先はここだけに固定する（任意 URL を中継する口にしない） */
export const OFFICIAL_MCP_REGISTRY = "https://registry.modelcontextprotocol.io";
const REGISTRY_TIMEOUT_MS = 10_000;

/**
 * GET /api/mcp/registry?q=<語> — 公式 MCP Registry をサーバー名・説明で探す。
 *
 * レジストリは CORS を返さないので、ブラウザから直接は読めない。ここで代わりに
 * 取りに行き、各版の最新だけ（version=latest）を最大 30 件返す。中身の解釈
 * （リモートで繋がるか・どのキーが要るか）はアプリ側の mcp-connect/registry.ts が持つ。
 */
app.get("/registry", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  if (!q) return c.json({ servers: [] });
  const url = new URL("/v0/servers", OFFICIAL_MCP_REGISTRY);
  url.searchParams.set("search", q);
  url.searchParams.set("version", "latest");
  url.searchParams.set("limit", "30");
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
    });
    if (!res.ok) return c.json({ error: `registry returned ${res.status}` }, 502);
    const data = (await res.json()) as { servers?: unknown };
    return c.json({ servers: Array.isArray(data.servers) ? data.servers : [] });
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

export default app;
