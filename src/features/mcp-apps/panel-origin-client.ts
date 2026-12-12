// 専用オリジンの管理 API（/api/mcp-apps/panel-origin/*。サーバー側は routes/mcp-app-panel-origin.ts）の呼び出し。
// McpAppPanel が画面を開くときの準備（状態 → 宣言の登録 → nonce）と、設定の「画面の保存領域を消す」が使う。
// 失敗は例外にせず「不透明な枠に戻す理由」として返す（利用者は何もしない）。

import { apiBase, isTauri } from "../../lib/platform";
import { getEnabledMcpServers } from "../settings/store";
import {
  isPanelOrigin,
  panelOriginIneligibleReason,
  type DroppedDomain,
  type PanelFallbackReason,
} from "./panel-frame";
import { isWindowsLike } from "./sandbox";

const NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const PROOF_MAX_CHARS = 256;

export type PreparedPanelOrigin = {
  /** http://<乱数>.localhost:<ポート> */
  origin: string;
  /** 一回限り。枠の src の ?n= に使う */
  nonce: string;
  /** 隔離ページが ready に付けるはずの値。親は一致を比べるだけ */
  proof: string;
  /** 厳しい規則で落とした宣言（理由つき） */
  dropped: DroppedDomain[];
};

export type PrepareResult = { ok: true; prepared: PreparedPanelOrigin } | { ok: false; reason: PanelFallbackReason };

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

async function api(path: string, init?: { body: unknown }): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`${apiBase()}/mcp-apps/panel-origin/${path}`, {
      method: init ? "POST" : "GET",
      ...(init ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) } : {}),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as unknown;
    return isObject(json) ? json : null;
  } catch {
    return null;
  }
}

/** 設定の MCP サーバー名 → 設定の id（登録簿の鍵は名前ではなく id）。無ければ null */
export function panelServerIdOf(serverName: string): string | null {
  const s = getEnabledMcpServers().find((x) => x.name === serverName);
  return s?.id ?? null;
}

/** 現在の環境で専用オリジンを使えない理由（ネットワークに出る前の判定） */
export function currentIneligibleReason(): PanelFallbackReason | null {
  return panelOriginIneligibleReason({
    tauri: isTauri(),
    windows: isWindowsLike(),
    protocol: typeof location === "undefined" ? "" : location.protocol,
    hostname: typeof location === "undefined" ? "" : location.hostname,
  });
}

/**
 * 画面を専用オリジンで開く準備。使えない・失敗したときは理由つきで返す（呼び出し側が不透明な枠へ戻す）。
 * declaration は画面（MCP サーバーの _meta.ui.csp）の宣言。サーバーが厳しい規則で検めて登録する
 */
export async function preparePanelOrigin(args: {
  serverName: string;
  declaration: { connectDomains?: string[]; resourceDomains?: string[] } | undefined;
}): Promise<PrepareResult> {
  const ineligible = currentIneligibleReason();
  if (ineligible) return { ok: false, reason: ineligible };
  const serverId = panelServerIdOf(args.serverName);
  if (!serverId) return { ok: false, reason: "unknown-server" };

  const status = await api("status");
  if (!status || status.available !== true || typeof status.port !== "number") return { ok: false, reason: "status-unavailable" };

  const reg = await api("register", {
    body: { serverId, declaration: args.declaration ?? {}, parentOrigin: location.origin },
  });
  if (!reg || reg.available !== true) return { ok: false, reason: "register-failed" };
  // API が返したオリジンの形・ポートが、状態の返したポートと合うことを確かめる（枠の src に使うので）
  if (!isPanelOrigin(reg.origin, status.port)) return { ok: false, reason: "bad-origin" };
  const dropped = Array.isArray(reg.droppedDomains)
    ? reg.droppedDomains
        .filter((d): d is Record<string, unknown> => isObject(d) && typeof d.value === "string" && typeof d.reason === "string")
        .map((d) => ({ value: d.value as string, reason: d.reason as string }))
    : [];

  const n = await api("nonce", { body: { serverId } });
  if (!n || n.available !== true || typeof n.nonce !== "string" || typeof n.proof !== "string") return { ok: false, reason: "nonce-failed" };
  if (!NONCE_RE.test(n.nonce) || n.proof.length === 0 || n.proof.length > PROOF_MAX_CHARS) return { ok: false, reason: "nonce-failed" };
  // nonce の応答のオリジンも、登録のものと一致すること（別の乱数の proof を受け取らない）
  if (n.origin !== reg.origin) return { ok: false, reason: "bad-origin" };

  return { ok: true, prepared: { origin: reg.origin, nonce: n.nonce, proof: n.proof, dropped } };
}

// ---- 画面の保存領域を消す（乱数を回す）----

const ROTATED_EVENT = "graphium:panel-origin-rotated";

/** 開いている画面（McpAppPanel）が作り直すために聞く。消された MCP サーバーの id が渡る */
export function onPanelOriginRotated(listener: (serverId: string) => void): () => void {
  const handler = (e: Event) => {
    const id = (e as CustomEvent<{ serverId?: unknown }>).detail?.serverId;
    if (typeof id === "string") listener(id);
  };
  window.addEventListener(ROTATED_EVENT, handler);
  return () => window.removeEventListener(ROTATED_EVENT, handler);
}

/** 設定に残っているサーバー id 以外の登録簿の行を外す（サーバーを設定から削除したあとの掃除）。失敗は黙って無視（次の機会に回る） */
export async function prunePanelOrigins(liveServerIds: string[]): Promise<void> {
  // 空の一覧は全消しになるのでサーバー側も断る。呼ばない（all: true は使わない）
  if (liveServerIds.length === 0) return;
  await api("prune", { body: { serverIds: liveServerIds } });
}

/**
 * そのサーバーの画面の保存領域を消す（サーバー側で乱数ホストを回す。古いホストは使えなくなる）。
 * 戻り値: "cleared" 消した / "none" 消すものが無い（まだ画面を開いていない・使えない環境）/ "failed" 失敗
 */
export async function clearPanelStorage(serverId: string): Promise<"cleared" | "none" | "failed"> {
  const res = await api("rotate", { body: { serverId } });
  if (!res) return "failed";
  if (res.rotated !== true) return "none";
  // 開いている画面を、新しい乱数のホストで作り直させる
  window.dispatchEvent(new CustomEvent(ROTATED_EVENT, { detail: { serverId } }));
  return "cleared";
}
