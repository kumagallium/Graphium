// 要求で受け取る API キーの読み方（モデルの登録・更新と X-LLM-API-Key で共通）

/**
 * 前後の空白を落としたキーを返す。途中に制御文字・空白があるものは null
 * （fetch がヘッダーの値を丸ごと含む例外を投げるため、入口で受けない）
 */
export function normalizeApiKey(key: string): string | null {
  const text = key.trim();
  return /[\x00-\x20\x7f]/.test(text) ? null : text;
}
