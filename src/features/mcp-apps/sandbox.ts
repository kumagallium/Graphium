// MCP Apps のパネルを描く枠の決め事（純粋関数。画面・通信は持たない）
//
// 枠は隔離ページ（/mcp-app-sandbox）に HTML を渡して描く。枠に付ける sandbox 属性は
// allow-scripts と allow-forms だけ（allow-same-origin は付けない）ので、パネルのオリジンは不透明になり、
// アプリの画面・Cookie・IndexedDB には触れない。

import { getInProcessBackend } from "../../lib/in-process-backend";
import { getFrameTicketIssuer, type FrameSurface } from "../../lib/isolated-frame-tickets";
import { backendOrigin, isTauri } from "../../lib/platform";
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
 * 初期化のあと、この時間 size-changed が来なければ「大きさを申告しない画面」とみなす。
 * 申告する画面は初期化の直後（描画の 1〜2 フレーム内）に送るので、1.5 秒あれば十分に待てる
 */
export const PANEL_REPORT_WAIT_MS = 1500;
/** 申告しない画面の高さの上限（幅 × 3/4 がこれを超えたら 480px）。3D・地図・楽譜の画面が実用になる高さ */
export const PANEL_UNREPORTED_MAX_HEIGHT = 480;
/**
 * 申告した高さが今の枠より小さく、その差がこの値（px）以内なら、反響として扱う（枠は動かさない）。
 * 枠いっぱいに描く画面（3D の点群など）は、枠の高さから余白ぶん引いた値を申告する。
 * それに枠が従うと、申告 → 枠が縮む → 申告 …… と 2px ずつ縮み続け、120px の細長い枠になる（ply-visualizer で確認）。
 * 内容の高さを申告する画面は、数 px の差を無視されても困らない
 */
export const PANEL_ECHO_TOLERANCE = 8;
/** 取っ手のキー操作を、最後の操作からこの時間（ms）待って 1 回だけ残す */
export const PANEL_KEY_SAVE_DELAY_MS = 400;
/** 取っ手のキー操作の 1 回ぶん（Shift で大きく） */
export const PANEL_KEY_STEP = 24;
export const PANEL_KEY_STEP_LARGE = 96;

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

/** 申告の判定。follow は枠をその高さにする（今と同じ値も申告として数える）、echo は反響（枠は動かさない） */
export type ReportJudgement = { kind: "follow"; height: number } | { kind: "echo"; height: number };

/**
 * 画面が申告した高さ（120〜2400px に収めたもの）の判定。
 * 「今の枠より小さく、差が PANEL_ECHO_TOLERANCE 以内」が反響。同じ値・大きい値・大きく小さい値は従う
 * （枠を作り直して同じ高さを申告する画面を飛ばさない）。
 * 例外: 枠がまだ初期の高さ（240）のときの同じ値（240）も反響。枠いっぱいに描く画面（music-studio の楽譜）は
 * 初期の枠と同じ 240 を 1 回だけ申告し、従うと 240px で切れる。作り直した枠は覚えた高さで始まるので、この例外に当たらない
 */
export function judgeReportedHeight(current: number, reported: unknown): ReportJudgement {
  const height = clampPanelHeight(reported);
  const diff = current - height;
  const echo = (diff > 0 && diff <= PANEL_ECHO_TOLERANCE) || (diff === 0 && current === PANEL_INITIAL_HEIGHT);
  return echo ? { kind: "echo", height } : { kind: "follow", height };
}

/**
 * 初期化から PANEL_REPORT_WAIT_MS 経ったときの高さ（null は何もしない）。
 * 従った申告が 1 回でもあれば何もしない。
 * 反響が 1 回だけで止まったときは、初期の枠（PANEL_INITIAL_HEIGHT）から離れた値ならその値を採る。
 * 初期の枠の ±PANEL_ECHO_TOLERANCE 以内なら、枠いっぱいに描く画面（3D・楽譜）が初期の枠に合わせて
 * 申告しただけなので採らない（採ると 240px のまま切れる。ply-visualizer・music-studio で確認）。
 * 申告が 1 回も無い・反響が 2 回以上続いた・初期の枠に近い反響 1 回なら、幅の 4:3
 */
export function heightAfterReportWait(state: {
  followed: boolean;
  echoes: number;
  lastEcho: number;
  width: unknown;
}): number | null {
  if (state.followed) return null;
  if (state.echoes === 1 && Math.abs(state.lastEcho - PANEL_INITIAL_HEIGHT) > PANEL_ECHO_TOLERANCE) return state.lastEcho;
  return unreportedPanelHeight(state.width);
}

/**
 * 大きさを申告しない画面の高さ: 枠の幅の 4:3、ただし 240〜480px。
 * 幅が分からないとき（0・数でない）は上限の 480px
 */
export function unreportedPanelHeight(width: unknown): number {
  if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return PANEL_UNREPORTED_MAX_HEIGHT;
  return Math.min(PANEL_UNREPORTED_MAX_HEIGHT, Math.max(PANEL_INITIAL_HEIGHT, Math.round((width * 3) / 4)));
}

/**
 * ブロックの props に残した高さ（文字列）→ 利用者が決めた高さ。
 * "" や読めない値・下限未満は「画面に任せる」（null）。範囲内の数は 120〜2400px に収める
 */
export function parsePanelHeight(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{1,5}$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < PANEL_MIN_HEIGHT) return null;
  return Math.min(PANEL_MAX_HEIGHT, Math.round(n));
}

/** 残す高さ → ブロックの props の文字列（null は "" = 画面に任せる） */
export function formatPanelHeight(height: number | null): string {
  return height === null ? "" : String(clampPanelHeight(height));
}

/** ドラッグ: 開始時の高さ + ポインターの移動量（下向きが正）を範囲に収める */
export function heightFromDrag(startHeight: number, deltaY: number): number {
  return clampPanelHeight(startHeight + deltaY);
}

/**
 * 取っ手のキー操作。下キーで高く・上キーで低く（Shift で大きく）、Home で「画面に任せる」。
 * 対象外のキーは undefined（何もしない）。戻りが null なら自動に戻す
 */
export function heightFromKey(current: number, key: string, shift: boolean): number | null | undefined {
  const step = shift ? PANEL_KEY_STEP_LARGE : PANEL_KEY_STEP;
  if (key === "ArrowDown") return clampPanelHeight(current + step);
  if (key === "ArrowUp") return clampPanelHeight(current - step);
  if (key === "Home") return null;
  return undefined;
}

/**
 * 隔離ページの URL の共通の入口。枠の src は必ずここを通して作る（MCP アプリ・カスタムブロック・HTML のプレビュー・Python）。
 *
 * バックエンドが同じプロセスで動く端末には、隔離ページを返す HTTP の口が無い。そこで相対 URL を返すと
 * アプリ自身のオリジンに解決され、隔離が崩れうる。何も読み込まない枠にして、ready の時間切れで「届かない」に倒す
 * （ふつうは先に canShowAppPanels が false になり、枠そのものを出さない）。
 */
export function sandboxPageUrl(path: "/mcp-app-sandbox" | "/python-sandbox"): string {
  if (getInProcessBackend()) return "about:blank";
  return `${backendOrigin()}${path}`;
}

/**
 * 枠に読み込む隔離ページの URL。デスクトップは sidecar（127.0.0.1:3001）、Web は同じオリジン。
 * csp の許可先は、パネルが通信・読み込みしてよい先としてクエリで渡す。
 */
export function sandboxSrc(csp?: { connectDomains?: string[]; resourceDomains?: string[] }): string {
  const base = sandboxPageUrl("/mcp-app-sandbox");
  if (base === "about:blank") return base;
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
export function canShowAppPanels(surface: FrameSurface = "mcp"): boolean {
  // 決まった URL の隔離ページが無い端末（sandboxPageUrl の説明を参照）。切符で出せると分かっているものだけ開く
  if (getInProcessBackend()) return getFrameTicketIssuer()?.surfaces.has(surface) ?? false;
  if (!isTauri()) return true;
  return isMacLike() || isWindowsLike();
}

/** Windows か（navigator.platform が Win32 など） */
export function isWindowsLike(): boolean {
  return typeof navigator !== "undefined" && /^Win/.test(navigator.platform);
}
