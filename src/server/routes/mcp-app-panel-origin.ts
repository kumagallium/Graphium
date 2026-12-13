// MCP Apps の画面を配る専用オリジンの管理 API（本体側。画面用サーバーは panel-server.ts）
//   GET  /api/mcp-apps/panel-origin/status    — 画面用サーバーが使えるか
//   POST /api/mcp-apps/panel-origin/register  — サーバー id ＋宣言 → その乱数ホストの URL
//   POST /api/mcp-apps/panel-origin/nonce     — 一回限りの nonce と期待する proof（親の照合用）
//   POST /api/mcp-apps/panel-origin/rotate    — 乱数を回す（「画面の保存領域を消す」）
//   POST /api/mcp-apps/panel-origin/prune     — 孤児の掃除（今あるサーバー id 以外の行を外す）
// 書き込み系は app.ts の Origin の関所（isAllowedWriteOrigin）と合言葉の対象。
// この API は画面のオリジン（*.localhost）を信頼しない。画面から叩かれても Origin が一致せず 403 になる。

import { Hono } from "hono";
import { closePanelServer, ensurePanelServer } from "../panel-server.js";
import {
  getPanelServerStatus,
  hasPanelRegistrations,
  isValidServerId,
  issuePanelNonce,
  prunePanelOrigins,
  registerPanelOrigin,
  rotatePanelOrigin,
  type PanelRegistration,
} from "../services/panel-origin.js";

const app = new Hono();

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

function describe(reg: PanelRegistration, port: number) {
  const hostname = `${reg.label}.localhost`;
  return { available: true as const, hostname, origin: `http://${hostname}:${port}`, port, declaration: reg.declaration };
}

/** 親のオリジンの申告を受けてよいか（上のコメント参照） */
export function claimMatchesOrigin(claim: string, origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true;
  const o = origin.trim();
  if (o === claim) return true;
  try {
    const u = new URL(o);
    return (u.protocol === "http:" || u.protocol === "https:") && !!host && u.host === host.trim().toLowerCase();
  } catch {
    return false;
  }
}

// GET /status は副作用なし（窓口を開かない・登録簿を触らない。今の状態を返すだけ）。窓口を開くのは書き込み系の
// POST /register（と、登録簿に行があるときの nonce・rotate・prune）だけ。設計 §3.5(2) の「副作用のある GET」に当たらない。
// state: ready（使える）/ not-started（まだ開いていない。register で開く）/ unavailable（開けなかった・無効。使えない）
app.get("/status", (c) => {
  const s = getPanelServerStatus();
  const state = s.available ? "ready" : s.reason === "not-started" ? "not-started" : "unavailable";
  return c.json({ available: s.available, port: s.port, state });
});

// POST /close: 一時的に開いた窓口を閉じる（設定でオフの人の「保存領域を消す」・サーバー削除の掃除のあと）。
// 別の画面が使っていないことは呼び出し側（アプリ）が確かめる。閉じたあとは「まだ開いていない」に戻り、次の register が開き直す
app.post("/close", async (c) => {
  await closePanelServer();
  return c.json({ closed: true });
});

app.post("/register", async (c) => {
  const body = await readBody(c);
  if (!body || !isValidServerId(body.serverId)) return c.json({ error: "serverId is required" }, 400);
  await ensurePanelServer();
  const s = getPanelServerStatus();
  // 使えないときは登録しない（枠は不透明なままにする側）
  if (!s.available || s.port === null) return c.json({ available: false });
  // 親のオリジンの申告は、Origin と矛盾しないものだけ受ける。
  //   - Origin が無い（ブラウザ以外）→ 受ける
  //   - Origin と申告が同じ → 受ける
  //   - Origin が本体自身のホスト（dev の vite proxy は Origin を本体の host に書き換える）→ 受ける
  //   - それ以外 → 申告は無視する（登録自体は通す。Tauri の 3 種は常に親に入る）
  const claim = typeof body.parentOrigin === "string" ? body.parentOrigin : undefined;
  const reg = registerPanelOrigin({
    serverId: body.serverId,
    declaration: body.declaration,
    parentOrigins: claim && claimMatchesOrigin(claim, c.req.header("origin"), c.req.header("host")) ? [claim] : [],
  });
  if (!reg) return c.json({ available: false });
  // 厳しい規則で落とした宣言は、理由つきで返し（段 3 で画面に見せる）、ログにも 1 行残す
  if (reg.dropped.length > 0) {
    console.warn(`[panel-origin] dropped ${reg.dropped.length} declared domain(s): ${reg.dropped.map((d) => `${d.value} (${d.reason})`).join(", ")}`);
  }
  return c.json({ ...describe(reg, s.port), droppedDomains: reg.dropped });
});

app.post("/nonce", async (c) => {
  const body = await readBody(c);
  if (!body || !isValidServerId(body.serverId)) return c.json({ error: "serverId is required" }, 400);
  // 登録済みの行がある（以前に画面を使った）ときだけ開く。使ったことが無い人の「消す」で窓口を開かない
  if (hasPanelRegistrations()) await ensurePanelServer();
  const s = getPanelServerStatus();
  // reason: not-started（登録簿が空で開いていない＝消すものが無い）か、開けなかった理由
  if (!s.available || s.port === null) return c.json({ available: false, reason: s.reason });
  const n = issuePanelNonce(body.serverId);
  if (!n) return c.json({ error: "Not registered" }, 404);
  return c.json({ available: true, nonce: n.nonce, proof: n.proof, hostname: n.hostname, origin: `http://${n.hostname}:${s.port}` });
});

app.post("/rotate", async (c) => {
  const body = await readBody(c);
  if (!body || !isValidServerId(body.serverId)) return c.json({ error: "serverId is required" }, 400);
  if (hasPanelRegistrations()) await ensurePanelServer();
  const s = getPanelServerStatus();
  // 画面用のポートを持たないプロセスは登録簿を書かない（行は残す。次に開けたときに消せる）
  if (!s.available) return c.json({ available: false, reason: s.reason });
  const reg = rotatePanelOrigin(body.serverId);
  // 未登録なら回すものが無い（まだ画面を開いていない）。成功扱いにして保存領域は無いことを伝える
  if (!reg) return c.json({ rotated: false });
  return c.json({ rotated: true, ...(s.available && s.port !== null ? describe(reg, s.port) : { available: false }) });
});

app.post("/prune", async (c) => {
  const body = await readBody(c);
  if (!body || !Array.isArray(body.serverIds) || !body.serverIds.every((x) => typeof x === "string")) {
    return c.json({ error: "serverIds is required" }, 400);
  }
  if (hasPanelRegistrations()) await ensurePanelServer();
  if (!getPanelServerStatus().available) return c.json({ available: false });
  // 空の一覧は全消しになるので、明示の all: true のときだけ通す
  if (body.serverIds.length === 0 && body.all !== true) return c.json({ error: "serverIds is empty (pass all: true to remove everything)" }, 400);
  return c.json({ removed: prunePanelOrigins(body.serverIds as string[]).length });
});

export default app;
