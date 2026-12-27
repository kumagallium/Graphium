// 保存済み API キーの「送り先」の決め方。
//
// 守り: 保存したキーは、保存したときと同じ (provider, 実際に使う base URL のオリジン) にだけ送る。
// api_key を伴わない設定の変更で送り先が変わるときは、キーの再入力を求める（routes/models.ts）。
// サブスク型（キーを使わない）へ切り替えた間は、保存時の送り先を ModelConfig.keyTarget に覚える。

import { isSubscriptionProvider } from "../../lib/subscription-providers.js";

/** api_base を空にしたときに使われる、provider ごとの既定の URL */
export const DEFAULT_API_BASE: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  google: "https://generativelanguage.googleapis.com",
  groq: "https://api.groq.com/openai/v1",
};

/**
 * 入口で受ける api_base（キーを使う provider）の読み方。前後の空白を落とした値に制御文字・空白が無く、
 * http(s) の URL として読めて、ユーザー名・パスワードが無いものだけを返す。合わなければ null
 */
export function parseApiBaseUrl(value: string): URL | null {
  const text = value.trim();
  if (/[\x00-\x20\x7f]/.test(text)) return null;
  try {
    const u = new URL(text);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.username || u.password ? null : u;
  } catch {
    return null;
  }
}

function urlOrigin(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * キーの送り先を "provider origin" の形で返す。キーを使わない provider・送り先が決まらない設定
 * （http(s) の絶対 URL として読めない api_base、既定の無い provider で api_base が空）は null
 */
export function keyDestination(provider: string, apiBase: string | null | undefined): string | null {
  if (isSubscriptionProvider(provider)) return null;
  const base = apiBase || (Object.prototype.hasOwnProperty.call(DEFAULT_API_BASE, provider) ? DEFAULT_API_BASE[provider] : undefined);
  if (!base) return null;
  const origin = urlOrigin(base);
  return origin === null ? null : `${provider} ${origin}`;
}
