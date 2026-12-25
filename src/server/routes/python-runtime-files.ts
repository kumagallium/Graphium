// Python ブロックの実行環境の配信（GET /python-runtime/<版>/:file）。/api の外に置く。
//
// 隔離ページ（/python-sandbox）の中の Worker が Pyodide を読むための入口。枠のオリジンは不透明（"null"）
// なので、このルートだけ Access-Control-Allow-Origin: * を付ける（配るのは秘密を含まない静的ファイルだけ）。
// 配ってよい名前は、中核の 6 つと、照合済みの pyodide-lock.json の file_name だけ。それ以外・パス区切り・
// ".." は、パスを結合する前に許可リストで 404 にする。未導入のときは何も取りに行かず 404
// （他のサイトがこのサーバーに大きな取得をさせられないように）。リダイレクトはしない。

import { Hono } from "hono";
import { readFile } from "node:fs/promises";
import { pythonRuntime } from "../services/python-runtime.js";

/** 拡張子 → Content-Type */
function contentTypeOf(name: string): string {
  if (name.endsWith(".wasm")) return "application/wasm";
  if (name.endsWith(".mjs") || name.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (name.endsWith(".json")) return "application/json; charset=utf-8";
  return "application/octet-stream";
}

/**
 * 他のサイトのページに埋め込まれた要求（画像・枠・画面遷移など）で取得が起きないようにする。
 * 隔離ページの Worker は不透明オリジンなので、正当な要求も same-origin にならない。その形
 * （fetch と、スクリプトの importScripts）だけ通す。前提: ヘッダーを送らないブラウザは通す。
 */
function isForeignEmbed(site: string | undefined, dest: string | undefined, name: string): boolean {
  if (!site || site === "same-origin") return false;
  if (dest === "empty") return false;
  return !(dest === "script" && (name.endsWith(".js") || name.endsWith(".mjs")));
}

type Resolver = Pick<typeof pythonRuntime, "resolveFile" | "version">;

export function createPythonRuntimeFileRoutes(runtime: Resolver = pythonRuntime): Hono {
  const app = new Hono();

  app.get("/:version/:file", async (c) => {
    const name = c.req.param("file");
    const headers = {
      // 中身は版とハッシュで固定なので長く持たせてよい
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
    };
    // URL に版を含める（中身は版とハッシュで固定なので immutable にできる）。版が違えば 404
    if (c.req.param("version") !== runtime.version) {
      return new Response("Not found", { status: 404, headers: { ...headers, "Cache-Control": "no-store", "Content-Type": "text/plain" } });
    }
    if (isForeignEmbed(c.req.header("Sec-Fetch-Site"), c.req.header("Sec-Fetch-Dest"), name)) {
      return new Response("Forbidden", { status: 403, headers: { ...headers, "Cache-Control": "no-store", "Content-Type": "text/plain" } });
    }
    let path: string | null;
    try {
      path = await runtime.resolveFile(name);
    } catch {
      // 取得元に届かない・照合に失敗した（捨てた）
      return new Response("Bad gateway", { status: 502, headers: { ...headers, "Cache-Control": "no-store", "Content-Type": "text/plain" } });
    }
    if (!path) {
      return new Response("Not found", { status: 404, headers: { ...headers, "Cache-Control": "no-store", "Content-Type": "text/plain" } });
    }
    const body = await readFile(path);
    return new Response(new Uint8Array(body), {
      headers: { ...headers, "Content-Type": contentTypeOf(name), "Content-Length": String(body.byteLength) },
    });
  });

  return app;
}

export default createPythonRuntimeFileRoutes();
