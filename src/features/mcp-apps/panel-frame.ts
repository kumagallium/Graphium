// MCP Apps の画面の枠を「専用オリジン」にするかの決め事と、専用オリジンの枠との通信（純粋関数＋薄いトランスポート）。
// 設計: docs/internal/mcp-app-panel-origin-design-2026-12.md §3・§3.4。
//
// 枠は 2 種類:
//   - 専用オリジン: http://<乱数>.localhost:<画面用ポート>/?n=<nonce>。sandbox="allow-scripts allow-same-origin allow-forms"。
//     普通の Web ページと同じ能力（module Worker・localStorage・入れ子の iframe）で動く
//   - 不透明: 今までの /mcp-app-sandbox。sandbox="allow-scripts allow-forms"（allow-same-origin なし）
// 専用オリジンを使えない・信用できないときは、利用者が何もしなくても不透明な枠に戻る。

import { JSONRPCMessageSchema, type JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { panelReadyIsTrusted } from "./panel-origin-proof";

/**
 * 専用オリジンの枠の sandbox 属性。allow-same-origin は、乱数ホストの専用オリジンだから付けてよい
 * （本体・別の画面とはオリジンもサイトも別。不透明な枠 PANEL_SANDBOX には付けない）。
 * 隔離ページのヘッダーの CSP sandbox にも同じ値が残るので、属性が落ちても popups・top-navigation は開かない
 */
export const PANEL_ORIGIN_SANDBOX = "allow-scripts allow-same-origin allow-forms";

/** 専用オリジンの枠から ready が来るまで待つ時間（ms）。超えたら不透明な枠に戻す（画面用ポートに届かない構成など） */
export const PANEL_READY_TIMEOUT_MS = 8000;

/** 不透明な枠に戻した（または最初から使わなかった）理由。コンソールに 1 行出す */
export type PanelFallbackReason =
  | "frame-tickets" // 隔離ページを切符で受け取る端末（専用オリジンの画面用サーバーが無い）
  | "windows-desktop" // Windows のデスクトップ版は実オリジンの IPC 試験が済むまで不透明のまま
  | "https-parent" // 本体が https（専用オリジンは http）。混在コンテンツを避ける
  | "remote-host" // 本体が別ホスト（Docker・NAS など）。<乱数>.localhost は閲覧者の手元を指す
  | "unknown-server" // 設定にこのサーバーが無い（id が分からない）
  | "disabled-by-setting" // 設定で「画面を専用の場所で開く」をオフにしている（最初から対象外）
  | "ambiguous-server" // 同じ名前・同じ id のサーバーが複数ある（ラベルと保存領域を共有させない）
  | "status-unavailable" // 画面用サーバーが使えない（ポートが取れない・無効）
  | "register-failed" // 宣言の登録に失敗した
  | "nonce-failed" // nonce の取得に失敗した
  | "bad-origin" // API が返したオリジンの形が想定外
  | "ready-timeout" // 8 秒待っても ready が来ない
  | "origin-mismatch" // ready の送り元オリジンが期待と違う
  | "proof-mismatch"; // ready の proof が期待と違う

/**
 * 不透明な枠に「戻った」ときに、画面の下へ出す理由の文言キー。
 * 最初から対象外のもの（設定オフ・Windows・https・別ホスト・設定に無いサーバー・カスタムブロック）は null（何も出さない）
 */
export function restrictedReasonKey(reason: string): string | null {
  switch (reason) {
    case "status-unavailable":
      return "mcpApp.restricted.window";
    case "register-failed":
    case "nonce-failed":
    case "bad-origin":
      return "mcpApp.restricted.setup";
    case "ready-timeout":
      return "mcpApp.restricted.noReply";
    case "origin-mismatch":
    case "proof-mismatch":
      return "mcpApp.restricted.check";
    case "ambiguous-server":
      return "mcpApp.restricted.ambiguous";
    default:
      return null;
  }
}

/** 掃除ページ（画面の保存領域を消す）が完了を知らせるメッセージの型。画面用サーバー（panel-server.ts）と同じ値 */
export const PANEL_CLEAR_DONE_TYPE = "graphium:panel-clear-done";
/** 掃除ページの完了を待つ時間（ms）。超えたら乱数を回すだけにする */
export const PANEL_CLEAR_TIMEOUT_MS = 8000;

/**
 * 枠の決まり方を、カスタムブロック（自作の HTML）では必ず不透明にする一箇所の関数。
 * 描画（src・sandbox）と橋の決定の両方がこれを通る。htmlSource が後から付いても専用オリジンにならない
 */
export function effectiveFramePlan<T extends { kind: string }>(isHtml: boolean, plan: T): T | { kind: "opaque"; reason: "custom-block" } {
  return isHtml ? { kind: "opaque", reason: "custom-block" } : plan;
}

/** 名前でサーバーを引く。ちょうど 1 件で、その id が他と重ならないときだけ id を返す（重なるなら null） */
export function uniqueServerIdByName(servers: Array<{ id: string; name: string }>, name: string): string | null {
  const byName = servers.filter((s) => s.name === name);
  if (byName.length !== 1) return null;
  const id = byName[0].id;
  if (servers.filter((s) => s.id === id).length !== 1) return null;
  return id;
}

/** ループバックのホスト名か（URL.hostname の形。IPv6 は [::1]） */
export function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h.endsWith(".localhost") || h === "127.0.0.1" || h === "[::1]" || h === "::1";
}

/**
 * ネットワークに出る前の判定。専用オリジンを使えない環境なら理由、使ってよいなら null。
 *   - 隔離ページを切符で受け取る端末（iPad）: 使わない（画面用サーバーが無い。不透明な枠だけ）
 *   - デスクトップ版の Windows: 使わない（§3.5(5)。iframe_ipc_probe を実オリジンで作り直して CI で確かめるまで）
 *   - デスクトップ版のそれ以外（macOS）: 使ってよい
 *   - Web 版: 本体が http で、ホストがループバック（sidecar と同じ機械）のときだけ
 */
export function panelOriginIneligibleReason(env: {
  /** 隔離ページを切符で受け取る端末か */
  tickets?: boolean;
  tauri: boolean;
  windows: boolean;
  protocol: string;
  hostname: string;
}): PanelFallbackReason | null {
  if (env.tickets) return "frame-tickets";
  if (env.tauri) return env.windows ? "windows-desktop" : null;
  if (env.protocol !== "http:") return "https-parent";
  if (!isLoopbackHostname(env.hostname)) return "remote-host";
  return null;
}

const ORIGIN_RE = /^http:\/\/([a-z2-7]{26,63})\.localhost:(\d{1,5})$/;
const NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** API が返した専用オリジンの形（http://<乱数>.localhost:<ポート>）か。枠の src に使う前に確かめる */
export function isPanelOrigin(origin: unknown, port?: unknown): origin is string {
  if (typeof origin !== "string") return false;
  const m = ORIGIN_RE.exec(origin);
  if (!m) return false;
  const p = Number(m[2]);
  if (p < 1 || p > 65535) return false;
  return port === undefined || port === p;
}

/** 専用オリジンの枠の src。nonce は一回限り */
export function panelFrameSrc(origin: string, nonce: string): string {
  if (!isPanelOrigin(origin) || !NONCE_RE.test(nonce)) throw new Error("Invalid panel origin or nonce");
  return `${origin}/?n=${encodeURIComponent(nonce)}`;
}

/** ready の判定。ok 以外なら理由（origin を先に見る） */
export function panelReadyVerdict(args: {
  eventOrigin: string;
  expectedOrigin: string;
  givenProof: unknown;
  expectedProof: string;
}): "ok" | "origin-mismatch" | "proof-mismatch" {
  if (args.eventOrigin !== args.expectedOrigin) return "origin-mismatch";
  return panelReadyIsTrusted(args) ? "ok" : "proof-mismatch";
}

/** 落とした宣言（register の droppedDomains）の理由 → 利用者に見せる短い文言のキー */
export type DroppedReason =
  | "format" | "port" | "single-label" | "ip-literal" | "internal-name" | "loopback-dns" | "public-suffix-wildcard" | "duplicate" | "limit";
export type DroppedDomain = { value: string; reason: DroppedReason | string };

export function droppedReasonKey(reason: string): "mcpApp.dropped.format" | "mcpApp.dropped.internal" | "mcpApp.dropped.wide" | "mcpApp.dropped.limit" {
  switch (reason) {
    case "single-label":
    case "ip-literal":
    case "internal-name":
    case "loopback-dns":
      return "mcpApp.dropped.internal";
    case "public-suffix-wildcard":
      return "mcpApp.dropped.wide";
    case "limit":
      return "mcpApp.dropped.limit";
    default:
      return "mcpApp.dropped.format";
  }
}

/** 利用者に知らせる落とした宣言の理由のキー（重複は実際には 1 つ使っているので知らせない。重なりは除く） */
export function noticeableDroppedReasonKeys(dropped: DroppedDomain[]): string[] {
  const keys = new Set<string>();
  for (const d of dropped) {
    if (d.reason === "duplicate") continue;
    keys.add(droppedReasonKey(d.reason));
  }
  return [...keys];
}

/**
 * 専用オリジンの枠と話すトランスポート（ext-apps の PostMessageTransport の代わり）。
 * PostMessageTransport は postMessage の送り先に "*" を使い、受信は送り元の window しか見ない。
 * 専用オリジンの枠は、送るときも受けるときも origin を確かめる:
 *   - 送信: targetOrigin に専用オリジンを指定（枠が別のページへ移っていたら届かない）
 *   - 受信: event.source が枠の window、かつ event.origin が専用オリジンのものだけ通す（違うものは捨てる）
 */
export class OriginBoundTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  sessionId?: string;
  setProtocolVersion?: (version: string) => void;
  private listener?: (event: MessageEvent) => void;

  constructor(
    private readonly frameWindow: Window,
    private readonly origin: string,
    private readonly listenOn: Pick<Window, "addEventListener" | "removeEventListener"> = window,
  ) {
    if (!isPanelOrigin(origin)) throw new Error("Invalid panel origin");
  }

  async start(): Promise<void> {
    this.listener = (event: MessageEvent) => {
      if (event.source !== this.frameWindow) return;
      // 同じ枠でも、専用オリジン以外から来たもの（枠が別のページへ移った）は捨てる
      if (event.origin !== this.origin) return;
      const parsed = JSONRPCMessageSchema.safeParse(event.data);
      if (parsed.success) {
        this.onmessage?.(parsed.data);
      } else if ((event.data as { jsonrpc?: unknown } | null)?.jsonrpc === "2.0") {
        this.onerror?.(new Error(`Invalid JSON-RPC message received: ${parsed.error.message}`));
      }
    };
    this.listenOn.addEventListener("message", this.listener as EventListener);
  }

  async send(message: JSONRPCMessage): Promise<void> {
    this.frameWindow.postMessage(message, this.origin);
  }

  async close(): Promise<void> {
    if (this.listener) this.listenOn.removeEventListener("message", this.listener as EventListener);
    this.listener = undefined;
    this.onclose?.();
  }
}
