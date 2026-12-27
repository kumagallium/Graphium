// 外から来た「種類（MIME）」の申告を、ブラウザに渡してよい形に直す。
//
// 素材の種類は、取り込んだ側・共有した相手・MCP の道具が申告した文字列がそのまま保存されている。
// これを応答の Content-Type や Blob の type にそのまま使うと、ブラウザは申告どおりに解釈する。
// text/html や XML として開かれれば文書として動き、JavaScript の種類なら同じオリジンのスクリプトとして
// 読み込める。保存してある申告は変えず、ブラウザに渡すときだけここを通す。
//
// 規則:
//   - 文書やスクリプトとして動きうる種類は、動かない種類に置き換える
//     （text/* は text/plain、それ以外は application/octet-stream）
//   - 形が崩れた申告（複数の種類・余計な文字）は application/octet-stream
//   - image/svg+xml は残す。`<img>` で見せるのに要り、`<img>` の中ではスクリプトが動かない
//   - それ以外（画像・音声・動画・PDF・Office・データ）は、種類の名前だけに整えて通す
//
// 純関数（window を参照しない）なのでサーバーとブラウザの両方から使える。

const TOKEN = "[a-z0-9!#$&^_.+-]+";
const TYPE_RE = new RegExp(`^(${TOKEN})/(${TOKEN})$`);

/** 動かない種類への置き換え先。 */
const INERT_BINARY = "application/octet-stream";
const INERT_TEXT = "text/plain";

/** 文書・スクリプト・スタイルとしてブラウザが解釈する種類（type/subtype の完全一致）。 */
const ACTIVE_TYPES = new Set([
  "text/html",
  "text/css",
  "text/xsl",
  "text/vtt",
  "text/cache-manifest",
  "text/x-component",
  "text/scriptlet",
  "application/wasm",
  "application/x-shockwave-flash",
  "application/x-xpinstall",
  "application/x-silverlight-app",
  "application/vnd.mozilla.xul+xml",
  "application/x-mimearchive",
]);

/** 申告のうち、種類の名前（パラメータの前まで）を小文字で取り出す。形が崩れていれば null。 */
function bareType(declared: string | null | undefined): { type: string; subtype: string } | null {
  if (typeof declared !== "string") return null;
  const head = declared.split(";")[0].trim().toLowerCase();
  const m = TYPE_RE.exec(head);
  return m ? { type: m[1], subtype: m[2] } : null;
}

/** 文書・スクリプトとして動きうる種類か（形が崩れた申告も true）。 */
export function isActiveMediaType(declared: string | null | undefined): boolean {
  const t = bareType(declared);
  if (!t) return true;
  const full = `${t.type}/${t.subtype}`;
  if (full === "image/svg+xml") return false;
  if (ACTIVE_TYPES.has(full)) return true;
  // 入れ物の種類（中に別の種類の文書を持てる）
  if (t.type === "multipart" || t.type === "message") return true;
  // XML（スタイルシートの指定で HTML に変換されて動く）と、その派生
  if (t.subtype === "xml" || t.subtype.endsWith("+xml")) return true;
  // HTML の派生と、スクリプトの種類（javascript / ecmascript / jscript / livescript / x-javascript など）
  return /html|script/.test(t.subtype);
}

/**
 * ブラウザに渡してよい種類を返す（Content-Type ヘッダー・Blob の type 用）。
 * 動きうる種類は動かない種類に置き換え、それ以外は種類の名前だけに整える。
 */
export function safeMediaType(declared: string | null | undefined): string {
  const t = bareType(declared);
  if (!t) return INERT_BINARY;
  if (isActiveMediaType(declared)) return t.type === "text" ? INERT_TEXT : INERT_BINARY;
  return `${t.type}/${t.subtype}`;
}
