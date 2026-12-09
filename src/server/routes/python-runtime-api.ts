// Python ブロックの実行環境の導入（/api/python-runtime）。
//
// 取得を始めてよいのは、利用者が「Python を使えるようにする」を押したあと（POST /install）だけ。
// POST は他のサイトの Origin では app.ts の関所が 403 にし、セルフホストの合言葉も /api 共通の検査を通る。
// 本文は受け取らない（取得元・版・ハッシュは services/python-runtime.ts の固定値だけ）。

import { Hono, type MiddlewareHandler } from "hono";
import { pythonRuntime } from "../services/python-runtime.js";

const requireJson: MiddlewareHandler = async (c, next) => {
  const type = c.req.header("content-type") ?? "";
  if (!/^application\/json\b/i.test(type)) {
    return c.json({ error: "Content-Type must be application/json", code: "UNSUPPORTED_MEDIA_TYPE" }, 415);
  }
  await next();
};

const app = new Hono();

app.get("/status", (c) => c.json(pythonRuntime.getStatus()));

app.use("/install", requireJson);
app.post("/install", (c) => {
  pythonRuntime.startInstall();
  return c.json(pythonRuntime.getStatus(), 202);
});

export default app;
