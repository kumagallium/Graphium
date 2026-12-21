// AI 系エラーのクライアント側共通処理（サーバー側は src/lib/ai-error-codes.ts を直接使う）
//
// - aiErrorFromResponse: fetch 失敗レスポンスの { error, code } を code 付き Error に変換
// - localizeAiError:     code → i18n 文言（code 無し / 未知はサーバーメッセージそのまま）
// - ensureAgentConfigured: AI 発火経路の共通ガード（未設定ならトースト + 設定 AI タブ導線）
//
// ⚠️ このモジュールは i18n / settings store を import するためクライアント専用。
//    サーバーコードからは import しないこと。

import { t as tStatic } from "../i18n";
import { isAgentConfigured } from "../features/settings/store";
import { aiErrorCodeOf, type AiErrorCode } from "./ai-error-codes";

/**
 * fetch の失敗レスポンス（JSON: { error, code? }）から code 付き Error を作る。
 * throw は呼び出し側で行う: `if (!res.ok) throw await aiErrorFromResponse(res, "...")`
 * 未知の code もそのまま Error に載せる（新サーバー + 旧クライアント定義でも情報を落とさない）。
 */
export async function aiErrorFromResponse(
  res: Response,
  fallback: string,
): Promise<Error> {
  const raw = await res.text().catch(() => "");
  let data: { error?: string; code?: string } = {};
  try {
    data = JSON.parse(raw) as { error?: string; code?: string };
  } catch {
    // 非 JSON ボディ（孤児 sidecar の 404 HTML 等）は下で先頭を切り出して残す。
    // この生テキストが「古い sidecar が port を握っている」系障害の切り分け材料になる。
  }
  const message =
    typeof data.error === "string" && data.error
      ? data.error
      : raw.trim()
        ? `${fallback}: ${raw.trim().slice(0, 200)}`
        : fallback;
  const err = new Error(message);
  if (typeof data.code === "string") {
    (err as Error & { code?: string }).code = data.code;
  }
  return err;
}

// エラーコード → i18n キー。新しいコードを足したら en.ts / ja.ts に対応キーを追加する。
const CODE_TO_I18N_KEY: Record<AiErrorCode, string> = {
  NO_MODEL_REGISTERED: "aiError.noModelRegistered",
  COPILOT_SUBSCRIPTION_AUTH_EXPIRED: "aiError.copilotSubscriptionAuthExpired",
  CHATGPT_PLAN_AUTH_EXPIRED: "aiError.chatgptPlanAuthExpired",
  CHATGPT_PLAN_LIMIT_REACHED: "aiError.chatgptPlanLimitReached",
  CHATGPT_PLAN_NOT_ELIGIBLE: "aiError.chatgptPlanNotEligible",
  CHATGPT_PLAN_UNAVAILABLE: "aiError.chatgptPlanUnavailable",
  INVALID_API_KEY: "aiError.invalidApiKey",
  API_KEY_FORBIDDEN: "aiError.apiKeyForbidden",
  EMBEDDING_MODEL_UNSUPPORTED: "aiError.embeddingModelUnsupported",
  EMBEDDING_MODEL_NOT_DOWNLOADED: "aiError.embeddingModelNotDownloaded",
  PROV_STRUCTURE_FAILED: "aiError.provStructureFailed",
  ATOMIZER_OUTPUT_UNPARSEABLE: "aiError.atomizerOutputUnparseable",
  TOPIC_OUTPUT_UNPARSEABLE: "aiError.topicOutputUnparseable",
  LOCAL_MODEL_CAPACITY: "aiError.localModelCapacity",
  LOCAL_MODEL_UNAVAILABLE: "aiError.localModelUnavailable",
  AI_OUTPUT_TRUNCATED: "aiError.outputTruncated",
  AI_CALL_TIMEOUT: "aiError.callTimeout",
  // 設定画面の既存の文言キーをそのまま使う（新しい aiError.* は増やさない）
  DUPLICATE_MODEL_NAME: "settings.addModel.duplicateName",
  API_KEY_REENTRY_REQUIRED: "aiError.apiKeyReentryRequired",
  COPILOT_CLI_PATH_INVALID: "aiError.copilotCliPathInvalid",
};

/** Copilot のログイン切れ通知イベント。note-app がトースト表示と設定 AI タブ誘導のために listen する */
export const COPILOT_AUTH_EXPIRED_EVENT = "graphium-copilot-auth-expired";

/** ChatGPT のプランのサインイン切れ通知イベント。note-app がトースト表示と設定 AI タブ誘導のために listen する */
export const CHATGPT_AUTH_EXPIRED_EVENT = "graphium-chatgpt-auth-expired";

/** ChatGPT のプランの利用上限に達した通知イベント。note-app がトースト表示のために listen する（設定は開かない） */
export const CHATGPT_LIMIT_REACHED_EVENT = "graphium-chatgpt-limit-reached";

/** 通知イベントを連続で飛ばさない間隔（ms） */
export const COPILOT_AUTH_EXPIRED_THROTTLE_MS = 60_000;

// 「Copilot のログインが切れている」フラグの小さな store（設定 AI タブの帯・行の操作が読む）。
// useSyncExternalStore にそのまま渡せる get / subscribe 形。
let copilotAuthExpired = false;
const copilotAuthExpiredListeners = new Set<() => void>();
let lastCopilotAuthExpiredAt = 0;

export function getCopilotAuthExpired(): boolean {
  return copilotAuthExpired;
}

export function setCopilotAuthExpired(value: boolean): void {
  if (copilotAuthExpired === value) return;
  copilotAuthExpired = value;
  copilotAuthExpiredListeners.forEach((fn) => fn());
}

export function subscribeCopilotAuthExpired(listener: () => void): () => void {
  copilotAuthExpiredListeners.add(listener);
  return () => {
    copilotAuthExpiredListeners.delete(listener);
  };
}

// 「ChatGPT のサインインが切れている」フラグ（Copilot と同じ形。設定 AI タブの帯・行の操作が読む）
let chatgptAuthExpired = false;
const chatgptAuthExpiredListeners = new Set<() => void>();
let lastChatgptAuthExpiredAt = 0;
let lastChatgptLimitReachedAt = 0;

export function getChatGptAuthExpired(): boolean {
  return chatgptAuthExpired;
}

export function setChatGptAuthExpired(value: boolean): void {
  if (chatgptAuthExpired === value) return;
  chatgptAuthExpired = value;
  chatgptAuthExpiredListeners.forEach((fn) => fn());
}

export function subscribeChatGptAuthExpired(listener: () => void): () => void {
  chatgptAuthExpiredListeners.add(listener);
  return () => {
    chatgptAuthExpiredListeners.delete(listener);
  };
}

/** テスト用: 抑制タイマーとフラグを初期状態に戻す */
export function resetCopilotAuthExpiredForTest(): void {
  lastCopilotAuthExpiredAt = 0;
  copilotAuthExpired = false;
  lastChatgptAuthExpiredAt = 0;
  lastChatgptLimitReachedAt = 0;
  chatgptAuthExpired = false;
}

/**
 * AI 系エラーを表示用文字列へ変換する。
 * 既知の code は i18n 文言、code 無し / 未知はメッセージをそのまま返す
 * （旧サーバー混在時のグレースフルデグラデーション）。
 *
 * ⚠️ 例外的に副作用がある: code が COPILOT_SUBSCRIPTION_AUTH_EXPIRED のとき、
 * 認証切れフラグを立て、COPILOT_AUTH_EXPIRED_EVENT を dispatch する（60 秒に 1 回）。
 * CHATGPT_PLAN_AUTH_EXPIRED も同じ流儀（フラグと CHATGPT_AUTH_EXPIRED_EVENT）。
 * CHATGPT_PLAN_LIMIT_REACHED は CHATGPT_LIMIT_REACHED_EVENT を 60 秒に 1 回 dispatch する。
 * この関数はチャット・ナレッジ化・取り込み・音声要約など約 27 か所の失敗経路が
 * 必ず通る唯一の場所なので、ここで検知すれば呼び出し側を 1 つも直さずに
 * 「再ログインの導線」をアプリ全体で出せる。文言化の副作用と引き換えに網羅性を取った。
 */
export function localizeAiError(err: unknown): string {
  const code = aiErrorCodeOf(err);
  if (code === "COPILOT_SUBSCRIPTION_AUTH_EXPIRED") notifyCopilotAuthExpired();
  if (code === "CHATGPT_PLAN_AUTH_EXPIRED") notifyChatGptAuthExpired();
  if (code === "CHATGPT_PLAN_LIMIT_REACHED") notifyChatGptLimitReached();
  if (code) return tStatic(CODE_TO_I18N_KEY[code]);
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return tStatic("aiChat.runFailed");
}

function notifyCopilotAuthExpired(): void {
  // テスト（Node）や SSR では通知先が無い
  if (typeof window === "undefined") return;
  setCopilotAuthExpired(true);
  const now = Date.now();
  if (lastCopilotAuthExpiredAt !== 0 && now - lastCopilotAuthExpiredAt < COPILOT_AUTH_EXPIRED_THROTTLE_MS) return;
  lastCopilotAuthExpiredAt = now;
  window.dispatchEvent(new CustomEvent(COPILOT_AUTH_EXPIRED_EVENT));
}

function notifyChatGptAuthExpired(): void {
  if (typeof window === "undefined") return;
  setChatGptAuthExpired(true);
  const now = Date.now();
  if (lastChatgptAuthExpiredAt !== 0 && now - lastChatgptAuthExpiredAt < COPILOT_AUTH_EXPIRED_THROTTLE_MS) return;
  lastChatgptAuthExpiredAt = now;
  window.dispatchEvent(new CustomEvent(CHATGPT_AUTH_EXPIRED_EVENT));
}

function notifyChatGptLimitReached(): void {
  if (typeof window === "undefined") return;
  const now = Date.now();
  if (lastChatgptLimitReachedAt !== 0 && now - lastChatgptLimitReachedAt < COPILOT_AUTH_EXPIRED_THROTTLE_MS) return;
  lastChatgptLimitReachedAt = now;
  window.dispatchEvent(new CustomEvent(CHATGPT_LIMIT_REACHED_EVENT));
}

/** AI 未設定ガード発火の通知イベント。note-app がトースト表示のために listen する */
export const AI_NOT_CONFIGURED_EVENT = "graphium-ai-not-configured";

/** Embedding 生成失敗の通知イベント。note-app がトースト表示のために listen する */
export const EMBEDDING_FAILED_EVENT = "graphium-embedding-failed";

// 通知済みの失敗シグネチャ（エラーコード、無ければメッセージ）。
// embedding は保存・検索のたびに自動で走るので、同じ原因の連発はセッション内 1 回に抑え、
// 設定変更などで原因が変わったときだけ改めて通知する。
const notifiedEmbeddingFailures = new Set<string>();

/**
 * Embedding 失敗の共通通知ファネル。
 * embedding 呼び出しは fire-and-forget（embedWikiSections / denseWikiSearch /
 * partitionCandidatesByEmbedding）で、失敗しても呼び出し側はフォールバック
 * （text-only 保存・語彙検索・fail-open）で黙って続行する。その劣化をユーザーが
 * 知る手段がサーバーログしか無かったので、失敗をここへ集約してトースト
 * （EMBEDDING_FAILED_EVENT → note-app）で可視化する。呼び出し側のフォールバック
 * 動作は変えない — これは通知であって制御フローではない。
 */
export function notifyEmbeddingFailure(err: unknown): void {
  // テスト（Node）や SSR では通知先が無い
  if (typeof window === "undefined") return;
  const signature =
    aiErrorCodeOf(err) ??
    (err instanceof Error && err.message ? err.message : String(err));
  if (notifiedEmbeddingFailures.has(signature)) return;
  notifiedEmbeddingFailures.add(signature);
  const code = aiErrorCodeOf(err);
  // コードが無い生の文は画面に出さず、ログにだけ残す
  if (!code) console.error("[embedding] failed:", err);
  window.dispatchEvent(
    new CustomEvent(EMBEDDING_FAILED_EVENT, {
      detail: { message: localizeAiError(err), ...(code ? { code } : {}) },
    }),
  );
}

/**
 * 右下の帯に出す埋め込み失敗の文。既知のエラーコードがあるときだけ、その言い換えを先頭に付ける。
 * コードが無い失敗は生の文（英語の内部エラーなど）を出さず、ヒントの文だけにする。
 */
export function embeddingFailureText(detail: { message?: string; code?: string } | undefined): string {
  const hint = tStatic("aiError.embeddingFailedHint");
  return detail?.code && detail.message ? `${detail.message} — ${hint}` : hint;
}

// ガード発火の連続 dispatch 抑制用タイムスタンプ（下の ensureAgentConfigured 参照）
let lastGuardDispatchAt = 0;

/**
 * AI 発火経路の共通ガード。モデル未登録ならリクエストを発火させず、
 * トースト通知（AI_NOT_CONFIGURED_EVENT → note-app）と設定画面 AI タブへの導線
 * （graphium-open-settings、chat panel.tsx と同じ dispatch 形状）を出して false を返す。
 * 使い方: `if (!ensureAgentConfigured()) return;`
 *
 * 一括処理（Maintenance の bulk regenerate 等）でアイテムごとにガードが連続発火
 * すると、graphium-open-settings が毎回飛んで開いている設定モーダルのタブを
 * 強奪し続けるため、dispatch は短時間で 1 回に抑える（false は毎回返す）。
 */
export function ensureAgentConfigured(): boolean {
  if (isAgentConfigured()) return true;
  const now = Date.now();
  if (now - lastGuardDispatchAt > 1500) {
    lastGuardDispatchAt = now;
    window.dispatchEvent(new CustomEvent(AI_NOT_CONFIGURED_EVENT));
    window.dispatchEvent(
      new CustomEvent("graphium-open-settings", { detail: { tab: "ai" } }),
    );
  }
  return false;
}
