// ログに出す文字列から、秘密と長い本文を落とす。
// sidecar のログは不具合の相談で人に渡すことがあるので、API キーらしい文字列は伏せ、
// AI の呼び出しの例外（要求の本文をそのまま持つ）は丸ごと出さない。

/** ログに残す本文の長さの上限 */
export const LOG_TEXT_MAX = 80;

/** 原因をたどる深さの上限（自分自身を指す原因で回り続けないように） */
const CAUSE_DEPTH_MAX = 3;

/**
 * 「名前=値」の値を伏せる。名前（keyRe: g フラグ）をすべて先に探してから、その直後の値（valueRe: y フラグ）を伏せる。
 * 名前と値を 1 本の置き換えで読むと、値の所に別の「名前=」が来る形（`token: api_key='…'`）で、
 * 外側の値として `api_key=` だけが消え、引用符の後ろの本当の値が残る
 */
export function maskKeyedValues(text: string, keyRe: RegExp, valueRe: RegExp, mask: string): string {
  let out = "";
  let copied = 0;
  for (const key of text.matchAll(keyRe)) {
    const start = key.index + key[0].length;
    // 前の値の途中から始まる値は、同じ所で終わる（もう伏せてある）。読み直すと、名前が切れ目なく並ぶ文で 2 乗になる
    if (start < copied) continue;
    valueRe.lastIndex = start;
    const value = valueRe.exec(text);
    if (!value) continue;
    out += text.slice(copied, start) + mask;
    copied = start + value[0].length;
  }
  return out + text.slice(copied);
}

/**
 * 名前=値・名前: 値・"名前":"値" の名前の側（OPENAI_API_KEY のような接頭辞つきも含む）。
 * 先頭の (?<!…) は語の途中から試さないためのもの（長い 1 語で時間がかからないように）
 */
const NAMED_KEY_RE =
  /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]*(?:api[_-]?key|access[_-]?token|token|secret|password|passwd|passphrase|passcode|key)["']?\s*[=:]\s*["']?/gi;
/** 値の側（空白・引用符・区切りの手前まで） */
const NAMED_VALUE_RE = /[^\s"',;&]+/y;

/** 鍵らしい文字列を *** にする */
export function maskSecrets(text: string): string {
  const head = text
    .replace(/\b(Bearer\s+)[^\s"',;]+/gi, "$1***")
    .replace(/\b(Basic\s+)[A-Za-z0-9+/]{8,}={0,2}/g, "$1***")
    // Authorization: token <値>（値の末尾の句点・引用符・括弧は残す）
    .replace(/\b(Authorization["']?\s*[=:]\s*["']?token\s+)[^\s"',;]*[^\s"',;.。)\]}]/gi, "$1***")
    // 鍵の誤りを返す API の文（値をそのまま含むことがある）
    .replace(/(Incorrect API key provided:\s*["']?)[^\s"',;]*[^\s"',;.。)\]}]/gi, "$1***")
    .replace(/\b(sk-|ghp_|gho_|ghu_|ghs_|github_pat_|xox[abprs]-|AIza)[A-Za-z0-9_-]{8,}/g, "***");
  return maskKeyedValues(head, NAMED_KEY_RE, NAMED_VALUE_RE, "***")
    // --api-key 値（空白区切り）
    .replace(/(?<![\w-])(--[\w-]*(?:key|token|secret|password|passwd|passphrase|passcode)\s+["']?)(?!-)[^\s"',;]+/gi, "$1***")
    .replace(/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1***@")
    // URL のクエリ。URL をまとめて 1 回で取ってから切る（長い入力で時間が伸びないように）
    .replace(/https?:\/\/[^\s#"']+/gi, (url) => {
      const q = url.indexOf("?");
      return q > url.indexOf("//") + 2 ? `${url.slice(0, q)}?***` : url;
    });
}

/**
 * 文の中の、使った API キー（そのままの形と URL に符号化した形）を *** にする。
 * 8 文字未満のキーは置き換えない（短い値で文全体が壊れないように）
 */
export function redactKey(text: string, key: string): string {
  let out = text;
  for (const value of [key, key.trim()]) {
    if (value.length < 8) continue;
    out = out.split(value).join("***");
    try {
      out = out.split(encodeURIComponent(value)).join("***");
    } catch {
      /* 対にならないサロゲートを含むキーは符号化できない */
    }
  }
  return out;
}

/**
 * 例外が持つ文（原因・再試行の最後の失敗も）から、使った API キーを伏せる。
 * 種類や状態コードを保つため、作り直さず同じ例外を書き換えて返す
 */
export function redactError(err: unknown, key: string): unknown {
  if (typeof err === "string") return redactKey(err, key);
  let current: unknown = err;
  // 原因の深さは describeErrorForLog がたどる範囲に合わせる
  for (let depth = 0; depth <= CAUSE_DEPTH_MAX && current && typeof current === "object"; depth++) {
    const e = current as Record<string, unknown>;
    for (const field of ["message", "stack", "responseBody"]) {
      const value = e[field];
      if (typeof value !== "string") continue;
      const masked = redactKey(value, key);
      if (masked === value) continue;
      try {
        e[field] = masked;
      } catch {
        /* 書き換えられない持ち物（DOMException の message など） */
      }
    }
    current = e.cause ?? e.lastError;
  }
  return err;
}

/** 伏せ字にしてから、先頭 max 字と全体の長さにする（先に切ると伏せ字の形に合わなくなる） */
export function clipForLog(text: string, max = LOG_TEXT_MAX): string {
  // 改行を含む空白の並びを 1 つの空白にする（空白の並びは 1 回でまとめて取る）
  const masked = maskSecrets(text).replace(/\s+/g, (run) => (run.includes("\n") ? " " : run));
  return masked.length > max ? `${masked.slice(0, max)}… (length ${masked.length})` : masked;
}

/**
 * JSON.parse の失敗の文は、読もうとした文の一部を引用する（Unexpected token 'a', ..."…"... is not valid JSON）。
 * 引用された本文はログに残さない。位置だけの文（at position N）はそのまま
 */
function dropJsonSnippet(message: string): string {
  const tail = " is not valid JSON";
  const end = message.lastIndexOf(tail);
  if (end < 0) return message;
  const rest = message.slice(end + tail.length);
  const start = message.indexOf("Unexpected token ");
  if (start >= 0 && start < end && /(?:"|\.\.\.)$/.test(message.slice(end - 3, end))) {
    return `${message.slice(0, start)}Unexpected token (not valid JSON)${rest}`;
  }
  // 短い入力は、全体がそのまま引用される（"…" is not valid JSON）
  if (message.startsWith('"') && message[end - 1] === '"') return `(not valid JSON)${rest}`;
  return message;
}

/** 例外 1 件分の見出し（名前・状態コードか原因コード・伏せ字にして切ったメッセージ） */
function errorHead(err: unknown): string {
  const e = (typeof err === "object" && err !== null ? err : {}) as {
    name?: unknown;
    message?: unknown;
    statusCode?: unknown;
    code?: unknown;
  };
  if (!(err instanceof Error) && typeof e.message !== "string") {
    // Error でも message 持ちでもない値は、中身を JSON にして短く出す
    let text: string | undefined;
    try {
      text = typeof err === "object" ? JSON.stringify(err) : String(err);
    } catch {
      text = undefined;
    }
    return clipForLog(text ?? Object.prototype.toString.call(err));
  }
  const tags = [
    typeof e.statusCode === "number" ? `status ${e.statusCode}` : "",
    typeof e.code === "string" ? clipForLog(e.code) : "",
  ].filter(Boolean);
  const name = typeof e.name === "string" ? e.name : "Error";
  return `${name}${tags.length ? ` (${tags.join(", ")})` : ""}: ${clipForLog(dropJsonSnippet(String(e.message ?? "")))}`;
}

/**
 * 例外をログ用の短い文にする。名前・状態コード・メッセージの先頭・呼び出し位置と、原因の見出しだけを出す。
 * 原因（cause、再試行の失敗なら lastError）も同じ上限と伏せ字を通す。要求の本文などほかの持ち物は出さない。
 */
export function describeErrorForLog(err: unknown): string {
  const lines = [errorHead(err)];
  if (err instanceof Error) {
    // stack の頭にはメッセージが丸ごと入るので、その後ろの位置の行だけを使う
    const at = err.message ? (err.stack?.indexOf(err.message) ?? -1) : -1;
    if (at >= 0) {
      lines.push(...err.stack!
        .slice(at + err.message.length)
        .split("\n")
        .filter((line) => /^\s+at /.test(line))
        .slice(0, 5));
    }
  }
  let current: unknown = err;
  for (let depth = 0; depth < CAUSE_DEPTH_MAX; depth++) {
    const c = current as { cause?: unknown; lastError?: unknown } | null | undefined;
    current = c?.cause ?? c?.lastError;
    if (current === undefined || current === null) break;
    lines.push(`  原因: ${errorHead(current)}`);
  }
  return lines.join("\n");
}
