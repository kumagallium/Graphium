// stdio の MCP サーバーを動かす実行ファイル（npx / uvx）を探す口と、Graphium 専用の uv の取得。
//
// この端末のファイルと子プロセスに触るので、Node.js のプロセスが前提。中核（scripts/core-bundle/entry.ts）
// には入れない。app.ts が routes/mcp.ts と同じ /api/mcp の下に付ける。

import { Hono, type MiddlewareHandler } from "hono";
import { findRuntimes } from "../services/mcp-runtimes.js";
import { UvInstallError, uvManager } from "../services/uv-manager.js";

const app = new Hono();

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

export default app;
