// 「変更の提案」の差分表示用: ブロック 1 個を読めるテキストにする。
//
// エディタ（BlockNote）を実体化せずに読める形にしたいので、MCP 用の軽量
// Markdown 化（src/mcp/note-text.ts）をそのまま借りる。往復変換の忠実さは
// 目的ではなく、「どこが変わったか」が人に読めれば足りる。
//
// 差分エンジンの規則に合わせて 2 つだけ手を入れる:
//   - children は平坦化して別項目として並べるので、ここでは自分自身だけを出す
//   - 媒体ブロックの url は比較対象外（共有側は shared-blob: に置き換わるため必ず違う）。
//     比べないものを表示だけするとノイズになるので、名前が無い媒体は url を出さない

import { blocksToMarkdown } from "../../mcp/note-text";

/** url を比較対象から外す媒体ブロック（auto-blob.ts の MEDIA_TYPES と同じ） */
export const MEDIA_BLOCK_TYPES = new Set(["image", "video", "audio", "file", "pdf"]);

/**
 * ブロック 1 個を Markdown 断片にする（子ブロックは含めない）。
 * 中身を持たないブロック（chart / calc 等）は空文字を返す。呼び出し側は
 * 「（ブロックの設定が変わりました）」のような一行に置き換える。
 */
export function blockToReadableText(block: unknown): string {
  if (!block || typeof block !== "object") return "";
  const b = block as Record<string, any>;
  let solo: Record<string, any> = b;
  if (Array.isArray(b.children) && b.children.length > 0) solo = { ...solo, children: [] };
  if (MEDIA_BLOCK_TYPES.has(b.type) && b.props && typeof b.props === "object") {
    solo = { ...solo, props: { ...b.props, url: "" } };
  }
  // 上付き・下付きは差分エンジンの署名（平文）が比べないので、表示にもタグを出さない
  // （比べないものを表示だけするとノイズになる — 媒体の url と同じ扱い）
  let text = blocksToMarkdown([solo], 0, { scripts: false }).trim();
  // 媒体は名前の 1 行（[image: 構成図.png]）だけになるので、画像の下の説明も添える（何の画像が入るか分かるように）
  const caption = MEDIA_BLOCK_TYPES.has(b.type) && typeof b.props?.caption === "string" ? b.props.caption.trim() : "";
  if (caption) text = text ? `${text}\n${caption}` : caption;
  // リンクは中身の文字しか出ないので、行き先を後ろに添える。文字だけ見せると、
  // 「公式資料」の行き先が別のサイトに変わっていても見分けられない（取り込む人が確かめられるように）
  const hrefs = collectLinkHrefs(b.content);
  return hrefs.length > 0 ? `${text}\n${hrefs.map((h) => `→ ${h}`).join("\n")}` : text;
}

/** インラインの中のリンクの行き先（表のセルの中も見る）。並びは文書順、重複は 1 つに */
function collectLinkHrefs(content: unknown): string[] {
  const out: string[] = [];
  const walk = (node: unknown, depth: number) => {
    if (depth > 20 || !node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) walk(n, depth + 1);
      return;
    }
    const n = node as Record<string, unknown>;
    if (n.type === "link" && typeof n.href === "string" && !out.includes(n.href)) out.push(n.href);
    if (n.content !== undefined) walk(n.content, depth + 1);
    if (n.rows !== undefined) walk(n.rows, depth + 1);
    if (n.cells !== undefined) walk(n.cells, depth + 1);
  };
  walk(content, 0);
  return out;
}
