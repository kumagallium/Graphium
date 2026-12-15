// プラットフォーム判定とデスクトップ固有機能

import { getInProcessBackend } from "./in-process-backend";

/**
 * Tauri デスクトップ環境かどうかを判定する。
 *
 * Tauri v2 では `__TAURI_INTERNALS__` がメインの注入ポイントだが、
 * 環境やビルド設定（特に Windows）でこのプロパティが見えないことが
 * 報告されている。フォールバックとして以下も併用する:
 *
 *   - `__TAURI__`              ... Tauri v1 と一部の v2 ビルドで残る
 *   - `__TAURI_METADATA__`     ... Tauri v2 が条件付きで注入する
 *   - `__TAURI_IPC__`          ... v2 IPC ハンドル
 *   - `location.protocol === "tauri:"` ... プロダクションビルドの origin
 *   - `navigator.userAgent` に "Tauri" を含む
 *
 * いずれかに合致すれば Tauri 環境と判定する。誤検出より取りこぼしの方が
 * 致命的（API base が `/api` に切り替わって `tauri://localhost/api` で 404）
 * なので、判定は寛容寄りに振る。
 */
export function isTauri(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Record<string, unknown>;
  if ("__TAURI_INTERNALS__" in w) return true;
  if ("__TAURI__" in w) return true;
  if ("__TAURI_METADATA__" in w) return true;
  if ("__TAURI_IPC__" in w) return true;
  try {
    if (window.location && window.location.protocol === "tauri:") return true;
  } catch {
    // sandboxed iframe 等で location 参照に失敗するケース
  }
  try {
    if (typeof navigator !== "undefined" && /Tauri/i.test(navigator.userAgent)) return true;
  } catch {
    // navigator が存在しない／isolated worker
  }
  return false;
}

/**
 * 診断 UI 向けに、どの判定キーで Tauri 認定されたかを返す。
 * 何もマッチしなければ空文字。
 */
export function tauriDetectionDetail(): string {
  if (typeof window === "undefined") return "no window";
  const w = window as unknown as Record<string, unknown>;
  const hits: string[] = [];
  if ("__TAURI_INTERNALS__" in w) hits.push("__TAURI_INTERNALS__");
  if ("__TAURI__" in w) hits.push("__TAURI__");
  if ("__TAURI_METADATA__" in w) hits.push("__TAURI_METADATA__");
  if ("__TAURI_IPC__" in w) hits.push("__TAURI_IPC__");
  try {
    if (window.location?.protocol === "tauri:") hits.push("protocol=tauri:");
  } catch {}
  try {
    if (typeof navigator !== "undefined" && /Tauri/i.test(navigator.userAgent)) hits.push("ua~Tauri");
  } catch {}
  return hits.join(", ");
}

/** デスクトップ版の sidecar が待つ宛先。127.0.0.1 に固定する理由は backendOrigin のコメントを参照 */
const SIDECAR_ORIGIN = "http://127.0.0.1:3001";

/**
 * バックエンドの宛先（オリジン）。画面と同じオリジンなら空文字。
 *
 * Web 版: ""（同じオリジン。開発時は Vite の proxy 経由）
 * Tauri: "http://127.0.0.1:3001"（sidecar に直接アクセス）
 * 同じプロセスで動くバックエンドを登録したとき: ""（HTTP の宛先は無い。fetch の包みが直接呼ぶ）
 *
 * sidecar は 127.0.0.1 にのみバインドするため、ホスト名も 127.0.0.1 で
 * 固定する（"localhost" だと環境によって ::1 に解決され接続に失敗しうる）。
 *
 * バックエンドの宛先を組み立てるときは、必ずここ（か apiBase）を通すこと。
 * 宛先を直に書くと、配布形が増えたときにその 1 か所だけ取り残される。
 */
export function backendOrigin(): string {
  if (getInProcessBackend()) return "";
  return isTauri() ? SIDECAR_ORIGIN : "";
}

/**
 * API のベース URL を取得する。
 * Web 版: "/api" (Vite proxy 経由)
 * Tauri: "http://127.0.0.1:3001/api" (sidecar に直接アクセス)
 */
export function apiBase(): string {
  return `${backendOrigin()}/api`;
}
