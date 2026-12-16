// Python ブロックの隔離ページ（GET /python-sandbox）。/api の外に置く。
//
// mcp-app-sandbox.ts と同じ形（ready + token・生きている印・WebRTC 潰し・CSP の sandbox）だが、
// HTML を受けて書くのではなく、親から { type: "graphium:python-run", code, tables? } を 1 回だけ受け、
// Worker（blob）の中で Pyodide を動かす固定のページ。Python のコードは Worker の中で動くので、
// このページの DOM には触れない。通信と読み込みの先は <この応答のオリジン>/python-runtime/<版>/ だけ
// （パス付きで絞る。'self' は使わない）。クエリは受けない（許可先はサーバーが決める）。
// Pyodide の実行環境は routes/python-runtime-files.ts が配る。ページと CSP の中身は services/python-page.ts。

import { Hono, type Context } from "hono";
import { randomBytes } from "node:crypto";
import { TAURI_PARENT_ORIGINS } from "../services/panel-origin.js";
import { buildPythonCsp, buildPythonPage } from "../services/python-page.js";
import { PYODIDE_VERSION } from "../services/python-runtime.js";

const app = new Hono();

// Host として受け付ける形（ホスト名または IPv4 / [IPv6]、任意でポート）
const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|\[[0-9A-Fa-f:.]{2,45}\])(?::\d{1,5})?$/;

/**
 * この応答のオリジン（scheme://host[:port]）。dev の proxy / リバースプロキシの内側では、
 * 画面が見ているオリジンを X-Forwarded-Host / X-Forwarded-Proto で受ける。
 * 形が不正なら、要求の URL のオリジンに戻す（CSP を組む材料なので、形を確かめてから使う）
 */
export function responseOrigin(c: Context): string {
  const url = new URL(c.req.url);
  // 複数あるときは右端（直近のプロキシが足した値）を採る。左端はクライアントが好きに書ける
  const fwdHost = c.req.header("x-forwarded-host")?.split(",").pop()?.trim();
  const fwdProto = c.req.header("x-forwarded-proto")?.split(",").pop()?.trim().toLowerCase();
  const host = fwdHost && HOST_RE.test(fwdHost) ? fwdHost : url.host;
  const proto = fwdProto === "http" || fwdProto === "https" ? fwdProto : url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

app.get("/", (c) => {
  const origin = responseOrigin(c);
  const rt = `${origin}/python-runtime/${PYODIDE_VERSION}/`;
  const nonce = randomBytes(16).toString("base64");
  // 他のサイトがこのページを枠に入れられないようにする（入れてよいのは画面のオリジンと Tauri の WebView だけ）
  const csp = buildPythonCsp({ rt, nonce, ancestors: [origin, ...TAURI_PARENT_ORIGINS] });
  return new Response(buildPythonPage({ rt, nonce }), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
});

export default app;
