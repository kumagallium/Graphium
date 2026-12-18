// 専用オリジンの管理 API（/api/mcp-apps/panel-origin/*。サーバー側は routes/mcp-app-panel-origin.ts）の呼び出し。
// McpAppPanel が画面を開くときの準備（状態 → 宣言の登録 → nonce）と、設定の「画面の保存領域を消す」が使う。
// 失敗は例外にせず「不透明な枠に戻す理由」として返す（利用者は何もしない）。

import { apiBase, isTauri } from "../../lib/platform";
import { getEnabledMcpServers, isPanelOriginEnabled } from "../settings/store";
import { panelReadyIsTrusted } from "./panel-origin-proof";
import {
  PANEL_CLEAR_DONE_TYPE,
  PANEL_CLEAR_TIMEOUT_MS,
  isPanelOrigin,
  uniqueServerIdByName,
  panelOriginIneligibleReason,
  type DroppedDomain,
  type PanelFallbackReason,
} from "./panel-frame";
import { needsFrameProof } from "./isolated-frame";
import { isWindowsLike } from "./sandbox";

const NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const PROOF_MAX_CHARS = 256;

export type PreparedPanelOrigin = {
  /** 登録簿の鍵（設定のサーバー id）。サーバーを設定から消したあとでも、開いている画面が自分の id を持てるように */
  serverId: string;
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
  // 同じ名前・同じ id が複数あるときは null（不透明に倒す。ラベルと保存領域を共有させない）
  return uniqueServerIdByName(getEnabledMcpServers(), serverName);
}

/** 現在の環境で専用オリジンを使えない理由（ネットワークに出る前の判定） */
export function currentIneligibleReason(): PanelFallbackReason | null {
  return panelOriginIneligibleReason({
    tickets: needsFrameProof(),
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
  // 設定でオフなら、画面用の窓口（status）にも触れない
  if (!isPanelOriginEnabled()) return { ok: false, reason: "disabled-by-setting" };
  const ineligible = currentIneligibleReason();
  if (ineligible) return { ok: false, reason: ineligible };
  const servers = getEnabledMcpServers();
  const serverId = uniqueServerIdByName(servers, args.serverName);
  if (!serverId) {
    return { ok: false, reason: servers.some((s) => s.name === args.serverName) ? "ambiguous-server" : "unknown-server" };
  }

  // status は読むだけ（窓口を開かない）。「使えない」と確定したとき（unavailable・応答なし）だけ止める。
  // まだ開いていない（not-started）なら、書き込み系の register が開く
  const status = await api("status");
  if (!status || status.state === "unavailable" || (status.state === undefined && status.available !== true)) {
    return { ok: false, reason: "status-unavailable" };
  }

  const reg = await api("register", {
    body: { serverId, declaration: args.declaration ?? {}, parentOrigin: location.origin },
  });
  if (!reg) return { ok: false, reason: "register-failed" };
  // 開こうとして開けなかった（ポートが取れない・無効）
  if (reg.available !== true) return { ok: false, reason: "status-unavailable" };
  // API が返したオリジンの形・ポートが、登録の返したポートと合うことを確かめる（枠の src に使うので）
  if (typeof reg.port !== "number" || !isPanelOrigin(reg.origin, reg.port)) return { ok: false, reason: "bad-origin" };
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

  return { ok: true, prepared: { serverId, origin: reg.origin, nonce: n.nonce, proof: n.proof, dropped } };
}


/**
 * 設定に残っているサーバー id 以外の登録簿の行を外す（サーバーを設定から削除したあとの掃除）。失敗は黙って無視。
 * 残りが 0 件（最後の 1 台を消した）ときだけ、明示の全消し（all: true）で頼む
 */
export async function prunePanelOrigins(liveServerIds: string[]): Promise<void> {
  await api("prune", { body: liveServerIds.length === 0 ? { serverIds: [], all: true } : { serverIds: liveServerIds } });
}

/**
 * 掃除ページを見えない枠で開き、その専用オリジンの保存領域（localStorage・sessionStorage・IndexedDB・Cache・OPFS・
 * Service Worker の登録）を消してもらう。完了の知らせが origin・proof とも合って ok のときだけ true。
 * 時間切れ・失敗・一部だけ消せたときは false（呼び出し側は乱数を回して「見えなくする」だけにする）
 */
export function runClearFrame(origin: string, nonce: string, proof: string, timeoutMs = PANEL_CLEAR_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    if (!isPanelOrigin(origin) || !NONCE_RE.test(nonce)) return resolve(false);
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
    // 掃除ページは自分の宛先の保存領域だけを触る。アプリのオリジンには触れない（allow-same-origin は専用オリジンのもの）
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.setAttribute("referrerpolicy", "no-referrer");
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
      resolve(ok);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const d = event.data as { type?: unknown; ok?: unknown; proof?: unknown } | null;
      if (!d || d.type !== PANEL_CLEAR_DONE_TYPE) return;
      const trusted = panelReadyIsTrusted({ eventOrigin: event.origin, expectedOrigin: origin, givenProof: d.proof, expectedProof: proof });
      finish(trusted && d.ok === true);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    window.addEventListener("message", onMessage);
    frame.src = `${origin}/clear?n=${encodeURIComponent(nonce)}`;
    document.body.appendChild(frame);
  });
}

// ---- 画面の保存領域を消す ----
// 順序: ①そのサーバーの開いている画面を先に畳む（枠を外し、外れたのを待つ）→②掃除ページで消す（消したあとの再確認つき）
//       →③rotate（サーバーを消すときは rotate ではなく prune）→④畳んだ画面を新しい乱数で作り直す

export type PanelClearHandler = {
  /** そのサーバー（id）の画面なら、枠を外して、外れたら解ける Promise を返す。関係なければ undefined */
  suspend: (serverId: string) => Promise<void> | undefined;
  /** 畳んだ画面を作り直す（新しい乱数で） */
  resume: (serverId: string) => void;
};
const clearHandlers = new Set<PanelClearHandler>();

/** 開いている画面（McpAppPanel）が、掃除のときに畳まれ・作り直されるために登録する */
export function registerPanelClearHandler(h: PanelClearHandler): () => void {
  clearHandlers.add(h);
  return () => clearHandlers.delete(h);
}

const SUSPEND_WAIT_MS = 2000;

async function suspendPanels(serverId: string): Promise<void> {
  const waits = [...clearHandlers].map((h) => h.suspend(serverId)).filter((p): p is Promise<void> => !!p);
  if (waits.length === 0) return;
  // 外れるのを待つ（待ちすぎない）
  await Promise.race([Promise.all(waits), new Promise((r) => setTimeout(r, SUSPEND_WAIT_MS))]);
}
function resumePanels(serverId: string): void {
  for (const h of clearHandlers) h.resume(serverId);
}

// ---- 設定でオフでも、掃除のときだけ窓口を一時的に開く ----
// 掃除（保存領域を消す・サーバー削除）は、データを確実に消すため、設定がオフでも窓口を開いてよい
// （登録済みホスト・一回限りの nonce の守りはそのまま）。終わったら、オフで、ほかに専用オリジンの画面が無いときだけ閉じる。
let originUses = 0;
/** 専用オリジンの枠を出している間、数える（閉じてよいかの判断に使う）。戻り値で数えるのをやめる */
export function trackPanelOriginUse(): () => void {
  originUses += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    originUses -= 1;
  };
}
async function closeTemporaryWindow(): Promise<void> {
  if (isPanelOriginEnabled() || originUses > 0) return;
  await api("close", { body: {} });
}

type CleanResult = "cleaned" | "failed" | "skip" | "unavailable";

/**
 * 掃除ページで、その専用オリジンの中身を消す（登録済みのときだけ）。
 * skip: 使えない環境・登録が無い（消すものが無い） / unavailable: 登録はあるが窓口を開けなかった
 */
async function cleanOrigin(serverId: string): Promise<CleanResult> {
  if (currentIneligibleReason()) return "skip";
  const n = await api("nonce", { body: { serverId } });
  if (!n) return "failed";
  if (n.available === false) return n.reason === "not-started" ? "skip" : "unavailable";
  if (n.available !== true || !isPanelOrigin(n.origin) || typeof n.nonce !== "string" || typeof n.proof !== "string") return "failed";
  return (await runClearFrame(n.origin, n.nonce, n.proof)) ? "cleaned" : "failed";
}

/**
 * そのサーバーの画面の保存領域を消す。
 * 戻り値: "cleared" 消した / "hidden" 掃除できなかったが、画面からは見えなくした（端末の容量は戻らないことがある）/
 *         "none" 消すものが無い（まだ画面を開いていない・使えない環境）/ "unavailable" 画面用の窓口を開けず消せなかった /
 *         "failed" 失敗
 */
export async function clearPanelStorage(serverId: string): Promise<"cleared" | "hidden" | "none" | "failed" | "unavailable"> {
  const usable = !currentIneligibleReason();
  // ①開いている画面を先に畳む（掃除中に画面が書き戻さない・掃除ページの再確認が空になる）
  if (usable) await suspendPanels(serverId);
  try {
    // ②掃除ページで消す
    const cleaned = await cleanOrigin(serverId);
    // 窓口を開けなかった: 回すことも消すこともできない（登録簿の行は残す。次に開けたときに消せる）
    if (cleaned === "unavailable") return "unavailable";
    // ③乱数を回す（掃除のあと。先に回すと古いホストが 404 になり掃除できない）
    const res = await api("rotate", { body: { serverId } });
    if (!res) return "failed";
    if (res.available === false) return res.reason === "not-started" ? "none" : "unavailable";
    if (res.rotated !== true) return "none";
    return cleaned === "cleaned" ? "cleared" : "hidden";
  } finally {
    // ④畳んだ画面を、新しい乱数のホストで作り直す
    if (usable) resumePanels(serverId);
    // 設定がオフで、ほかに使っている画面が無ければ、一時的に開いた窓口を閉じる
    if (usable) await closeTemporaryWindow();
  }
}

/**
 * 設定から削除した MCP サーバーの後始末: 画面を畳み、保存領域を掃除してから、登録簿の行を消す（prune）。
 * 専用オリジンを使えない環境（Windows のデスクトップなど）は掃除を飛ばして prune だけ。
 * liveServerIds は残っているサーバー id（空なら、最後の 1 台を消したので all: true で全消し）
 */
export async function cleanupRemovedPanelStorage(removedServerIds: string[], liveServerIds: string[]): Promise<void> {
  const usable = !currentIneligibleReason();
  try {
    if (usable) {
      for (const id of removedServerIds) {
        await suspendPanels(id);
        await cleanOrigin(id);
      }
    }
    await prunePanelOrigins(liveServerIds);
  } finally {
    if (usable) for (const id of removedServerIds) resumePanels(id);
    if (usable) await closeTemporaryWindow();
  }
}
