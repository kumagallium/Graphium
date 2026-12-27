// X-LLM-API-Key ヘッダーからモデル設定を取得するヘルパー
// Web (Vercel) モードでは、クライアントがヘッダーで API キーを渡す

import type { Context } from "hono";
import type { ModelConfig } from "../config/models.js";
import { getDefaultModel, listModels, getServerMode } from "../config/models.js";
import { normalizeApiKey } from "./api-key.js";

type HeaderModel = {
  provider: string;
  modelId: string;
  apiKey?: unknown;
  apiBase?: string | null;
  name?: string | null;
  /** 利用者が決めた「画像を読める」。真偽値のときだけ使う */
  vision?: unknown;
  rate?: {
    input?: unknown;
    output?: unknown;
    cacheRead?: number | null;
    cacheWrite?: number | null;
    currency?: unknown;
  } | null;
};

/** ヘッダーの中身の型を確かめる（合わなければ undefined。型の違う値が使用量の記録などに残らないように） */
function readHeaderModel(value: unknown): HeaderModel | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const v = value as HeaderModel;
  const text = (x: unknown) => typeof x === "string" && x !== "";
  const optionalText = (x: unknown) => x === undefined || x === null || typeof x === "string";
  const optionalNumber = (x: unknown) => x === undefined || x === null || Number.isFinite(x);
  if (!text(v.provider) || !text(v.modelId) || !optionalText(v.name) || !optionalText(v.apiBase)) return undefined;
  if (!optionalNumber(v.rate?.cacheRead) || !optionalNumber(v.rate?.cacheWrite)) return undefined;
  return v;
}

/**
 * リクエストからモデル設定を解決する。
 * 1. X-LLM-API-Key ヘッダーがあればそこからモデル設定を構築
 * 2. なければサーバー側の models.json から取得（Node モード）
 * 3. options.modelName が指定されていれば名前で検索
 */
export function resolveModelConfig(
  c: Context,
  options?: { modelName?: string },
): ModelConfig | undefined {
  // ヘッダーからの API キー注入（Web / Vercel モード）
  const llmHeader = c.req.header("X-LLM-API-Key");
  if (llmHeader) {
    try {
      const parsed = readHeaderModel(JSON.parse(llmHeader));
      if (!parsed) return undefined;
      // 文字列でないキーは空にする（SDK がサーバーの環境変数のキーを読んで、指定の宛先へ送るのを防ぐ）
      const apiKey = typeof parsed.apiKey === "string" ? normalizeApiKey(parsed.apiKey) : "";
      if (apiKey === null) return undefined;
      const rate =
        parsed.rate &&
        typeof parsed.rate.input === "number" &&
        Number.isFinite(parsed.rate.input) &&
        typeof parsed.rate.output === "number" &&
        Number.isFinite(parsed.rate.output)
          ? {
              input: parsed.rate.input,
              output: parsed.rate.output,
              cacheRead: parsed.rate.cacheRead ?? undefined,
              cacheWrite: parsed.rate.cacheWrite ?? undefined,
              currency:
                parsed.rate.currency === "jpy" ? ("jpy" as const) : ("usd" as const),
            }
          : undefined;
      return {
        id: "header-injected",
        name: parsed.name || parsed.modelId,
        provider: parsed.provider,
        modelId: parsed.modelId,
        apiKey,
        apiBase: parsed.apiBase ?? null,
        rate,
        ...(typeof parsed.vision === "boolean" ? { vision: parsed.vision } : {}),
        createdAt: new Date().toISOString(),
      };
    } catch {
      return undefined;
    }
  }

  // 従来パス: サーバー側のモデル設定（Node モード）
  if (getServerMode() === "vercel") return undefined;

  // modelName 指定があるのに見つからない場合、getDefaultModel()（= 登録配列の先頭）へ
  // 黙ってフォールバックすると、ユーザーが選んだのとは別の provider / 課金モデルで実行され、
  // 意図しない課金や認証エラーにつながる。解決できないことを明示するため undefined を返す
  // （呼び出し側の各ルートが `if (!modelConfig)` で「モデル未登録」エラーに落とす）。
  if (options?.modelName) {
    const found = listModels().find((m) => m.name === options.modelName);
    if (!found) {
      console.warn(
        `[header-model] requested model "${options.modelName}" not found; refusing silent fallback to default model`,
      );
      return undefined;
    }
    return found;
  }
  return getDefaultModel();
}
