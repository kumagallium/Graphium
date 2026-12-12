// 画面（MCP の画面・自作の HTML の枠）が、裏のバックエンド（sidecar）の起動を待つ判定。
//
// デスクトップ版は、起動直後に開いていたノートがすぐ描かれる。そのとき sidecar（127.0.0.1:3001）が
// まだ動いていないと、リソースの取得が失敗したり、隔離ページ（sidecar が配る）の読み込みに失敗して
// 枠が空のまま止まる。ここでは「いま何をするか」だけを純粋関数で決める（副作用は McpAppPanel 側）。

import type { SidecarStatus } from "../../lib/sidecar";

/** 判定の場面 */
export type BackendPhase =
  /** 画面を取りに行く・枠を出す前 */
  | "before"
  /** 画面の取得が「届かなかった」で失敗した */
  | "unreachable"
  /** 枠は出したが、隔離ページの ready が来ない */
  | "frame-stalled";

export type BackendAction = "go" | "wait" | "retry" | "giveup";

/** Web 版で unreachable のときに取り直す回数の上限（間隔は 1・2・4・8 秒） */
export const WEB_RETRY_MAX = 4;
/** デスクトップ版で、sidecar が ready なのに届かなかったときに取り直す回数の上限 */
export const DESKTOP_READY_RETRY_MAX = 1;

/** Web 版の取り直しまでの待ち（attempt は 0 始まり）。1・2・4・8 秒 */
export function webRetryDelayMs(attempt: number): number {
  return 1000 * 2 ** Math.max(0, attempt);
}

/**
 * いま何をするか。
 * - go: そのまま取りに行く・枠を出す
 * - wait: sidecar の状態が変わる（ready になる）まで待つ。待つ間は「起動を待っています」を出す
 * - retry: もう一度取り直す（リソースを取り直す／枠を作り直す）
 * - giveup: 今の失敗の表示のままにする
 *
 * attempt は、この場面で取り直した回数。
 * sidecar の状態が ready になった通知で呼ぶときは、attempt に「ready になってから取り直した回数」を渡す。
 */
export function decideBackendAction(input: {
  desktop: boolean;
  sidecar: SidecarStatus;
  phase: BackendPhase;
  attempt: number;
}): BackendAction {
  const { desktop, sidecar, phase, attempt } = input;
  if (!desktop) {
    // Web 版: sidecar は無い。一時的な失敗に備えて、unreachable だけ間隔を伸ばして数回取り直す
    if (phase === "unreachable") return attempt < WEB_RETRY_MAX ? "retry" : "giveup";
    if (phase === "before") return "go";
    return "giveup";
  }
  const starting = sidecar === "idle" || sidecar === "starting";
  if (phase === "before") {
    // 起動を待つ。failed は待っても来ないので、そのまま進めて失敗の表示に任せる
    return starting ? "wait" : "go";
  }
  if (sidecar === "failed") return "giveup";
  if (starting) return "wait";
  // ready: 1 回だけ取り直す（ready なのに失敗し続ける別の原因で、ぐるぐる回さない）
  return attempt < DESKTOP_READY_RETRY_MAX ? "retry" : "giveup";
}
