// カスタムブロックの「自作の HTML」側の決まり（純粋関数。画面・通信は持たない）
//
// 自作の HTML は、素材として保存した 1 枚の HTML。MCP サーバーを通さず、MCP アプリと同じ枠
// （隔離ページ・sandbox="allow-scripts allow-forms"・connect-src 'none'）で描き、同じやり取り（MCP Apps の postMessage）で話す。
//   - 入力: ホスト → 画面  ui/notifications/tool-input（ブロックに残した input）
//   - 結果: 画面 → ホスト  ui/update-model-context の structuredContent に { input, result }
//           ホストは最新の 1 件を持ち、利用者が「この結果を残す」を押したときだけブロックに保存する
//   - 道具の呼び出し（tools/call）は無い
// HTML の中の <script type="application/json" id="graphium-block"> に名前・説明・入力の形を書ける（任意）。
// 設計は docs/internal/custom-block-design-2026-12.md。

/** HTML の大きさの上限（HTML プレビューと同じ 512 KB。UTF-8 のバイト数） */
export const HTML_BLOCK_MAX_BYTES = 512 * 1024;

/** 画面から受け取る { input, result } の上限（JSON にした長さ。ブロックの結果の上限と同じ） */
export const HTML_BLOCK_RESULT_MAX_CHARS = 512 * 1024;

/** ブロックに残した input（JSON 文字列）の上限。既存の mcpApp ブロックと同じ 4 MB */
const MAX_INPUT_JSON_CHARS = 4 * 1024 * 1024;

/**
 * ブロックの props.input（JSON 文字列）→ オブジェクト。他人のノートから来うるので信頼しない:
 * 文字列でない・大きすぎる・JSON でない・オブジェクトでないときは null
 */
export function parseHtmlBlockInput(v: unknown): Record<string, unknown> | null {
  if (typeof v !== "string") return v === undefined ? {} : null;
  if (v.length > MAX_INPUT_JSON_CHARS) return null;
  try {
    const parsed = JSON.parse(v || "{}");
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** ブロックに残した名前（props.tool）を、見出しに出せる 1 行にする */
export function safeBlockName(v: unknown): string {
  return oneLine(v, MAX_NAME);
}

/** 名前・説明の上限 */
const MAX_NAME = 120;
const MAX_DESCRIPTION = 500;

export type HtmlBlockManifest = {
  name: string;
  description?: string;
  /** MCP の道具の inputSchema と同じ形（JSON Schema のオブジェクト）。段 1 では読むだけ */
  inputSchema?: Record<string, unknown>;
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** 改行・制御文字・見えない書式文字を除いて 1 行にする */
function oneLine(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * `<name …>…</name …>` を前から順に取り出す。/<name\b([^>]*)>([\s\S]*?)<\/name\b[^>]*>/gi と同じ区切り方。
 * 閉じの無い開きが並んでも読み直さない（HTML は他人が書き、512 KB まで来る。前提: name は英字だけ）
 */
function* htmlElements(html: string, name: "script" | "title"): Generator<{ attrs: string; body: string }> {
  const open = new RegExp(`<${name}\\b`, "gi");
  const close = new RegExp(`</${name}\\b`, "gi");
  let from = 0;
  for (;;) {
    open.lastIndex = from;
    const o = open.exec(html);
    if (!o) return;
    // ここから下が見つからないときは、後ろの開きにも見つからないので打ち切る
    const gt = html.indexOf(">", open.lastIndex);
    if (gt < 0) return;
    close.lastIndex = gt + 1;
    const c = close.exec(html);
    if (!c) return;
    const end = html.indexOf(">", close.lastIndex);
    if (end < 0) return;
    yield { attrs: html.slice(o.index + o[0].length, gt), body: html.slice(gt + 1, c.index) };
    from = end + 1;
  }
}

/**
 * HTML の中の <script type="application/json" id="graphium-block"> を読む。
 * 無い・JSON でない・名前が無いときは null（呼び出し側がファイル名などで補う）
 */
export function parseBlockManifest(html: string): HtmlBlockManifest | null {
  if (typeof html !== "string" || html.length === 0) return null;
  // 属性の順序・引用符の違いを許す。id と type の両方が合う script を探す。
  // ここは名前を読むだけで、HTML の無害化には使わない（描くのは隔離した枠の中）。
  // 閉じタグはブラウザと同じく </script の後ろに何が付いても閉じとみなす
  for (const { attrs, body } of htmlElements(html, "script")) {
    if (!/\bid\s*=\s*["']?graphium-block["'\s>]/i.test(`${attrs} `)) continue;
    if (!/\btype\s*=\s*["']?application\/json["'\s>]/i.test(`${attrs} `)) continue;
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      return null;
    }
    if (!isPlainObject(data)) return null;
    const name = oneLine(data.name, MAX_NAME);
    if (!name) return null;
    const description = oneLine(data.description, MAX_DESCRIPTION);
    const schema = data.inputSchema;
    return {
      name,
      ...(description ? { description } : {}),
      ...(isPlainObject(schema) && schema.type === "object" ? { inputSchema: schema } : {}),
    };
  }
  return null;
}

/** HTML の <title> を 1 行で（無ければ ""）。名前の書き置きが無いときの補い */
export function htmlTitleOf(html: string): string {
  const m = htmlElements(html ?? "", "title").next().value;
  // &amp; は最後に戻す（先に戻すと &amp;lt; が < になる二重の戻し）
  return m ? oneLine(m.body.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), MAX_NAME) : "";
}

/** ブロックに出す名前: 書き置き → <title> → ファイル名（拡張子を除く） → "HTML" */
export function htmlBlockName(html: string, fileName?: string): string {
  const fromManifest = parseBlockManifest(html)?.name;
  if (fromManifest) return fromManifest;
  const title = htmlTitleOf(html);
  if (title) return title;
  const base = oneLine((fileName ?? "").replace(/\.html?$/i, ""), MAX_NAME);
  return base || "HTML";
}

export type HtmlBlockOutput = {
  input: Record<string, unknown>;
  result: Record<string, unknown> | unknown[];
};

/**
 * ui/update-model-context の params から { input, result } を取り出す。
 * 形が違う・大きすぎるときは null（今までどおり「文脈」として覚えるだけになる）
 */
export function htmlBlockOutputFrom(params: unknown): HtmlBlockOutput | null {
  if (!isPlainObject(params)) return null;
  const sc = params.structuredContent;
  if (!isPlainObject(sc)) return null;
  const { input, result } = sc;
  if (!isPlainObject(input)) return null;
  if (!isPlainObject(result) && !Array.isArray(result)) return null;
  let size = Infinity;
  try {
    size = JSON.stringify({ input, result }).length;
  } catch {
    return null;
  }
  if (size > HTML_BLOCK_RESULT_MAX_CHARS) return null;
  return { input, result };
}

/**
 * 画面の result を、ブロックの result（CallToolResult の形）にする。
 * 「ノートに使う」（result-parts.ts）は structuredContent から表を作るので、そこに入れる。
 * 配列は { rows: [...] } に包む（structuredContent はオブジェクトの決まり）
 */
export function toCallToolResult(result: HtmlBlockOutput["result"]): Record<string, unknown> {
  const structuredContent = Array.isArray(result) ? { rows: result } : result;
  return { content: [], structuredContent };
}

/** 文字列の SHA-256（16 進の小文字）。HTML の版を見分けるのに使う */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** UTF-8 のバイト数 */
export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** 素材の索引のエントリのうち、自作の HTML として使えるもの（MIME か拡張子で見る） */
export function isHtmlMaterial(entry: { mimeType?: string; name?: string; type?: string }): boolean {
  if (entry.type === "url" || entry.type === "conversation" || entry.type === "memo") return false;
  const mime = (entry.mimeType ?? "").toLowerCase().split(";")[0].trim();
  if (mime === "text/html") return true;
  return /\.html?$/i.test(entry.name ?? "");
}
