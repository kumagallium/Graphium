// MCP Apps のパネルを描く枠の決め事（純粋関数。画面・通信は持たない）
//
// 枠は隔離ページ（/mcp-app-sandbox）に HTML を渡して描く。枠に付ける sandbox 属性は
// allow-scripts と allow-forms だけ（allow-same-origin は付けない）ので、パネルのオリジンは不透明になり、
// アプリの画面・Cookie・IndexedDB には触れない。

import { isTauri } from "../../lib/platform";
import { isMacLike } from "../../lib/shortcut-label";

/**
 * 枠の高さの下限・上限（パネルの大きさの申告をこの範囲に収める）。
 * 上限はチャットを埋め尽くす異常な申告への備え。普通のパネルを切らない高さにする
 * （900px では chempane の 3D 表示（986px）が切れ、枠の中にスクロールバーが出た）
 */
export const PANEL_MIN_HEIGHT = 120;
export const PANEL_MAX_HEIGHT = 2400;
/** 申告が来る前の初期の高さ */
export const PANEL_INITIAL_HEIGHT = 240;

/**
 * 枠の sandbox 属性。allow-same-origin を足さないこと（テストが確かめる）。
 * allow-forms は画面の中のフォーム（検索ボックスなど）の submit イベントを JS で扱えるようにするため。
 * 隔離ページの CSP の form-action 'none' が残るので、action への実際の送信・遷移は止まったまま。
 */
export const PANEL_SANDBOX = "allow-scripts allow-forms";

/** Python の枠の sandbox 属性。フォームは要らないので allow-scripts だけ */
export const PYTHON_FRAME_SANDBOX = "allow-scripts";

/**
 * 枠の allow 属性。clipboard-write は宣言の有無にかかわらず常に付ける
 * （利用者が画面の中でコピーを押せば、宣言が無くてもコピーできる）。
 * ブラウザはクリップボードへの書き込みに利用者の操作（transient activation）を求めるが、
 * 画面は全面に透明なボタンを敷けるので、枠の中のどこをクリックしても書き換わりうる（貼る前に確かめる注意をマニュアルに書いた）。
 * カスタムブロック（自作 HTML・表を渡す枠）も同じ McpAppPanel を通るので、同じ属性になる。
 * clipboard-read・camera・microphone・geolocation などは宣言があっても付けない。
 */
export const PANEL_ALLOW = "clipboard-write";

/** 隔離ページ → 親（読み込めたので HTML を送ってよい） */
export const SANDBOX_READY_TYPE = "graphium:mcp-sandbox-ready";
/** 親 → 隔離ページ（HTML を 1 回だけ渡す） */
export const SANDBOX_HTML_TYPE = "graphium:mcp-sandbox-html";

/**
 * 隔離ページの ready を受けるたびに呼ぶ。1 回目だけ "send"（HTML を渡す）、2 回目以降は "navigated"。
 * 2 回目の ready は、パネルが自分の枠を隔離ページへ遷移させて HTML を受け直そうとしている印
 * （遷移先は許可先の広い CSP になりうる）。HTML は渡さず、パネルを閉じる
 */
export type HtmlSendGate = { next(): "send" | "navigated"; readonly sent: boolean };

export function createHtmlSendGate(): HtmlSendGate {
  let sent = false;
  return {
    next() {
      if (sent) return "navigated";
      sent = true;
      return "send";
    },
    get sent() {
      return sent;
    },
  };
}

const gates = new WeakMap<HTMLIFrameElement, HtmlSendGate>();

/**
 * iframe 要素ごとの門。橋を作り直す effect が再実行されても、その枠へ一度送っていれば二度と送らない
 * （再実行のあとなら、自己遷移したページへ HTML を送れてしまうため）
 */
export function htmlGateFor(iframe: HTMLIFrameElement): HtmlSendGate {
  let g = gates.get(iframe);
  if (!g) {
    g = createHtmlSendGate();
    gates.set(iframe, g);
  }
  return g;
}

/** パネルの申告した高さを 120〜2400px に収める。数でなければ初期値 */
export function clampPanelHeight(height: unknown): number {
  if (typeof height !== "number" || !Number.isFinite(height)) return PANEL_INITIAL_HEIGHT;
  return Math.min(PANEL_MAX_HEIGHT, Math.max(PANEL_MIN_HEIGHT, Math.round(height)));
}

/**
 * 枠に読み込む隔離ページの URL。デスクトップは sidecar（127.0.0.1:3001）、Web は同じオリジン。
 * csp の許可先は、パネルが通信・読み込みしてよい先としてクエリで渡す。
 */
export function sandboxSrc(csp?: { connectDomains?: string[]; resourceDomains?: string[] }): string {
  const base = isTauri() ? "http://127.0.0.1:3001/mcp-app-sandbox" : "/mcp-app-sandbox";
  const params = new URLSearchParams();
  const connect = (csp?.connectDomains ?? []).filter(Boolean);
  const resource = (csp?.resourceDomains ?? []).filter(Boolean);
  if (connect.length > 0) params.set("connect", connect.join(","));
  if (resource.length > 0) params.set("resource", resource.join(","));
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * この環境でパネルを開けるか。Web 版と、デスクトップ版の macOS・Windows で開ける。
 * デスクトップ版のそれ以外（配布していない Linux の開発ビルド）は CSP の frame-src が 'none' のままなので開かない。
 *
 * Windows（WebView2）は枠の中にもアプリの初期化スクリプトを入れるので、枠から Tauri の IPC の
 * 入口（__TAURI_INTERNALS__・chrome.webview.postMessage）が見える。それでも命令は届かない:
 *   - 枠からの chrome.webview.postMessage は WebView2 では枠ごとのイベントに届き、wry は
 *     最上位の文書のイベントしか聞いていない
 *   - http://ipc.localhost への fetch は、隔離ページの connect-src が通さず、通っても送り元が
 *     不透明（Origin: null）で Tauri が受け付けない
 *   - 送り元がアプリの外の URL なら、capabilities に remote が無いので命令は ACL で断られる
 *     （ACL を通らない例外は Tauri のチャンネルの取り出し 1 つだけ）
 * 根拠と確かめ方は ARCHITECTURE.md §6.1。Windows の CI で実物の WebView2 を使って確かめる
 * （src-tauri/examples/iframe_ipc_probe.rs）。崩れたらここを Windows で false に戻す。
 */
export function canShowAppPanels(): boolean {
  if (!isTauri()) return true;
  return isMacLike() || isWindowsLike();
}

/** Windows か（navigator.platform が Win32 など） */
function isWindowsLike(): boolean {
  return typeof navigator !== "undefined" && /^Win/.test(navigator.platform);
}
