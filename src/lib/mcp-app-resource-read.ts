// MCP Apps の画面が、自分のサーバーのリソースを読む（resources/read）ときの決まり（純粋関数。通信・画面は持たない）
//   - ui:// は画面の部品なので、確認なしで読める
//   - それ以外のスキーム（file: や、サーバーが決めた独自のスキーム）は手元のファイルに当たりうるので、
//     枠ごとに 1 回、利用者に聞く。同じ「読む先」は同じ枠の中で聞き直さない
//   - 1 回の読み出しの大きさ（テキスト＋ base64 の blob）に上限を置く

/** 1 回の resources/read で返してよい大きさ（テキストは UTF-8 のバイト数、blob は base64 の文字数）の合計 */
export const RESOURCE_READ_MAX_BYTES = 20 * 1024 * 1024;

/** resources/list で返す件数の上限（巨大な一覧で画面を重くしない。超えた分は落とす） */
export const RESOURCE_LIST_MAX = 500;

/** URI の長さの上限 */
export const RESOURCE_URI_MAX_CHARS = 2048;

export type ResourceReadDecision =
  /** 確認なしで読める（ui://） */
  | { kind: "free" }
  /** 利用者に聞く。key は「同じ読む先」の印（同じ枠の中で 1 回だけ聞く）、display はダイアログに見せる読む先 */
  | { kind: "ask"; key: string; display: string };

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;

/** 読もうとしている URI を、確認なし／確認ありに分ける。スキームの無い URI は null（読ませない） */
export function classifyResourceRead(uri: string): ResourceReadDecision | null {
  if (typeof uri !== "string" || uri.length === 0 || uri.length > RESOURCE_URI_MAX_CHARS) return null;
  const m = SCHEME.exec(uri);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  if (scheme === "ui") return { kind: "free" };
  // scheme://host/... の host（空でないとき）までを「読む先」とする。
  // 例: audiofile-range://<ファイルのパス>/<開始>/<長さ> は、同じファイルを区切って読むだけなので 1 回で済む。
  // host が空（file:///…）や // を持たない URI は、URI 全体が読む先（別のファイルは別に聞く）
  const rest = uri.slice(m[0].length);
  const authority = rest.startsWith("//") ? /^\/\/([^/?#]+)/.exec(rest)?.[1] : undefined;
  const key = authority ? `${scheme}://${authority}` : uri;
  return { kind: "ask", key, display: decodeForDisplay(key) };
}

/** パーセントエンコードを戻して見せる（壊れた列はそのまま） */
function decodeForDisplay(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

type ContentLike = { text?: unknown; blob?: unknown };

/** resources/read の contents の大きさ（テキストは UTF-8 のバイト数、blob は base64 の文字数）の合計 */
export function resourceContentsSize(contents: readonly ContentLike[]): number {
  let total = 0;
  for (const c of contents) {
    if (typeof c?.text === "string") total += new TextEncoder().encode(c.text).length;
    if (typeof c?.blob === "string") total += c.blob.length;
  }
  return total;
}
