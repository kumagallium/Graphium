// チャットが失敗したときの分類。利用者に見せる 1 行の理由を選ぶためだけに使う
// （原因の厳密な特定ではない）。既存のエラーコード（ai-error-codes.ts）があればそれを先に使い、
// 無いときだけ生のメッセージの文字列から素朴に判定する。

import { ownTable } from "../../lib/own-table";

export type ChatFailureKind = "unreachable" | "limit" | "auth" | "notConfigured" | "unknown";

const KIND_BY_CODE: Record<string, ChatFailureKind> = ownTable({
  NO_MODEL_REGISTERED: "notConfigured",
  CHATGPT_PLAN_LIMIT_REACHED: "limit",
  COPILOT_SUBSCRIPTION_AUTH_EXPIRED: "auth",
  CHATGPT_PLAN_AUTH_EXPIRED: "auth",
  INVALID_API_KEY: "auth",
  API_KEY_FORBIDDEN: "auth",
  CHATGPT_PLAN_NOT_ELIGIBLE: "auth",
  API_KEY_REENTRY_REQUIRED: "auth",
  LOCAL_MODEL_UNAVAILABLE: "unreachable",
  CHATGPT_PLAN_UNAVAILABLE: "unreachable",
  AI_CALL_TIMEOUT: "unreachable",
});

// HTTP の状態コードは、数字として独立しているときだけ見る
// （"140123 tokens" の中の 401 を認証の失敗と取り違えないため）
const LIMIT_STATUS = /(^|\D)429(\D|$)/;
const AUTH_STATUS = /(^|\D)(401|403)(\D|$)/;
const LIMIT = [
  "rate limit",
  "quota",
  "usage limit",
  "too many requests",
  "insufficient balance",
  "insufficient credit",
];
const AUTH = ["unauthorized", "forbidden", "invalid api key", "authentication", "insufficient permission"];
const NOT_CONFIGURED = ["no model", "not configured", "モデルが登録"];
const UNREACHABLE = [
  "cannot connect",
  "econnrefused",
  "enotfound",
  "fetch failed",
  "network",
  "timeout",
  "timed out",
  "bad port",
  // 接続できなかったときにブラウザが返す文。デスクトップ版（WKWebView）は "Load failed"、
  // Chrome は "Failed to fetch"。裏で動く API が落ちているときはこの形で届く
  "load failed",
  "failed to fetch",
];

/** コードがあればコードで、無ければ文字列で判定する。文字列の順は limit → auth → notConfigured → unreachable */
export function classifyChatFailure(input: { code?: string; message: string }): ChatFailureKind {
  if (input.code) return KIND_BY_CODE[input.code] ?? "unknown";
  const s = input.message.toLowerCase();
  const has = (words: string[]) => words.some((w) => s.includes(w));
  if (LIMIT_STATUS.test(s) || has(LIMIT)) return "limit";
  if (AUTH_STATUS.test(s) || has(AUTH)) return "auth";
  if (has(NOT_CONFIGURED)) return "notConfigured";
  if (has(UNREACHABLE)) return "unreachable";
  return "unknown";
}
