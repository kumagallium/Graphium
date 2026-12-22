// このパソコンで動くモデル（LM Studio・Ollama など、apiBase がループバック）の手がかり
//
// ローカルのモデルは、読み込むときの「コンテキスト長」と「同時に処理する数」で一度に扱える
// 量が決まる。足りないと LM Studio は「Channel Error」とだけ返し、本当の理由
// （文脈の枠が埋まった）はアプリ側のログにしか出ない。
// - 失敗したら: 枠が足りなかったらしい失敗を見分けて、設定の見直しを案内する（isLocalCapacityError）
// - 送る前に: LM Studio なら読み込み中のコンテキスト長を問い合わせる（fetchLoadedContext）。
//   要りそうな量との比較は画面側（src/lib/context-estimate.ts）

/** apiBase がこのパソコンを指しているか（localhost・127.0.0.1・::1） */
export function isLocalApiBase(apiBase: string | null | undefined): boolean {
  if (!apiBase) return false;
  try {
    const host = new URL(apiBase).hostname.replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

/**
 * apiBase が同じネットワークの機械を指しているか（192.168.x・10.x・172.16〜31.x・169.254.x・
 * fc00::/7・fe80::/10・*.local）。iPad から Mac の LM Studio・Ollama につなぐ形（#2420）
 */
export function isLanApiBase(apiBase: string | null | undefined): boolean {
  if (!apiBase) return false;
  let host: string;
  try {
    host = new URL(apiBase).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return false;
  }
  if (host.endsWith(".local")) return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  return /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
}

/** 利用者の手元で動くモデルか（このパソコン、または同じネットワークの機械） */
export function isNearbyApiBase(apiBase: string | null | undefined): boolean {
  return isLocalApiBase(apiBase) || isLanApiBase(apiBase);
}

/** エラーの文（cause・応答の本文も）をまとめて小文字にする */
export function errorText(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur; i++) {
    const e = cur as { message?: unknown; responseBody?: unknown; cause?: unknown; lastError?: unknown };
    if (typeof e.message === "string") parts.push(e.message);
    if (typeof e.responseBody === "string") parts.push(e.responseBody);
    // AI SDK の再試行の失敗（RetryError）は、最後の失敗を cause でなく lastError に持つ
    cur = e.cause ?? e.lastError;
  }
  return parts.join(" ").toLowerCase();
}

/**
 * ローカルのモデルの、文脈の枠が足りなかったらしい失敗か。
 * LM Studio は枠が埋まると「Channel Error」（中身は failed to decode）、llama.cpp 系や Ollama は
 * context length / n_ctx を含む文を返す
 */
export function isLocalCapacityError(err: unknown): boolean {
  const text = errorText(err);
  return (
    text.includes("channel error") ||
    text.includes("failed to decode") ||
    text.includes("memory slot") ||
    text.includes("n_ctx") ||
    /context (length|window|size|overflow)/.test(text) ||
    text.includes("exceeds the context") ||
    text.includes("maximum context")
  );
}

/** 失敗の HTTP 状態（AI SDK の APICallError は statusCode。再試行の失敗は lastError の中） */
function errorStatus(err: unknown): number | null {
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur; i++) {
    const e = cur as { statusCode?: unknown; cause?: unknown; lastError?: unknown };
    if (typeof e.statusCode === "number") return e.statusCode;
    cur = e.cause ?? e.lastError;
  }
  return null;
}

/**
 * ローカルのモデルが応答しなかった・読み込めなかったらしい失敗か（文脈の枠不足は除く）。
 * LM Studio は、別のモデルへの入れ替えと重なると「Failed to load model … Operation canceled」、
 * モデルが読み込まれていないと「Bad Request」や「Internal Server Error」だけを返す。
 * サーバー自体が動いていなければ fetch failed（ECONNREFUSED）になる。
 * どれも利用者には原因が分からないので、LM Studio の状態を確かめるよう案内する
 */
export function isLocalUnavailableError(err: unknown): boolean {
  if (isLocalCapacityError(err)) return false;
  const text = errorText(err);
  if (
    text.includes("failed to load model") ||
    text.includes("operation canceled") ||
    text.includes("operation cancelled") ||
    text.includes("no models loaded") ||
    text.includes("model not loaded") ||
    text.includes("model is not loaded") ||
    text.includes("econnrefused") ||
    text.includes("fetch failed")
  ) {
    return true;
  }
  // 中身の無い 400 / 5xx（「Bad Request」「Internal Server Error」だけ）
  const status = errorStatus(err);
  const bare = /^(?:error: )?(bad request|internal server error|service unavailable)\.?$/.test(text.trim()) ||
    /failed after \d+ attempts\. last error: (bad request|internal server error|service unavailable)/.test(text);
  return bare || (status !== null && (status === 400 || status >= 500) && text.trim().length < 40);
}

/**
 * モデルが一度に扱える量（文脈の枠）を超えた失敗か。ローカルのモデルの言い回しに加えて、
 * クラウドの接続先（OpenAI 互換・Anthropic など）の言い回しも拾う
 */
export function isContextOverflowError(err: unknown): boolean {
  const text = errorText(err);
  // 判定の順序:
  // 1. 「要求 1 回が上限より大きい」形は、縮めれば通るので文脈超過として扱う。OpenAI・Groq の
  //    「Request too large … on tokens per min (TPM): Limit 6000, Requested 9000 … reduce your message size」。
  //    ただし累積型（直前までの使用量が足されている: 「Used」を含む）は、縮めても待たないと通らないので除く
  const singleRequestTooLarge =
    /request too large|reduce your message size|reduce the length/.test(text) && !/\bused\b/.test(text);
  if (singleRequestTooLarge) return true;
  // 2. 累積型のレート制限・クォータは、似た言い回しを含んでも文脈超過ではない（縮めてやり直しても直らない）
  if (/rate.?limit|too many requests|quota|tokens per min|\b(tpm|rpm)\b/.test(text)) return false;
  // 3. ローカルの枠不足とクラウドの文脈超過の言い回し
  if (isLocalCapacityError(err)) return true;
  return (
    text.includes("context_length_exceeded") ||
    text.includes("prompt is too long") ||
    text.includes("input is too long") ||
    text.includes("too many tokens") ||
    /(input|prompt|request).{0,40}exceeds?.{0,40}(limit|tokens)/.test(text)
  );
}

/**
 * LM Studio に、読み込み中のモデルのコンテキスト長を問い合わせる（GET <origin>/api/v0/models）。
 * LM Studio でない・読み込まれていない・応答が無いときは null（確かめられないので何も言わない）
 */
export async function fetchLoadedContext(
  apiBase: string,
  modelId: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2000,
): Promise<number | null> {
  let origin: string;
  try {
    origin = new URL(apiBase).origin;
  } catch {
    return null;
  }
  try {
    const res = await fetchImpl(`${origin}/api/v0/models`, {
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error", // 別のホストへ運ばれないよう、リダイレクトは追わない
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: unknown };
    if (!Array.isArray(json.data)) return null;
    const hit = json.data.find(
      (m): m is { id: string; state?: unknown; loaded_context_length?: unknown } =>
        !!m && typeof m === "object" && (m as { id?: unknown }).id === modelId,
    );
    if (!hit || hit.state !== "loaded" || typeof hit.loaded_context_length !== "number") return null;
    return hit.loaded_context_length;
  } catch {
    return null;
  }
}
