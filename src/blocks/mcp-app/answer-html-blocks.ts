// 回答の「ノートに反映」「新しいノートにする」で、回答の中の ```html をブロックにする部品（純ロジック＋素材の保存）
//
// 回答の Markdown をそのまま本文に入れると ```html がコードのまま貼られる。
// 名前の書き置きがある HTML はカスタムブロック（素材に保存して mcpApp の source="html"）、
// 書き置きの無い HTML は HTML プレビューのブロック（htmlPreview）に置き換える。前後の文章は変えない。
// 素材の保存口が無い・保存に失敗したカスタムブロック用の HTML は、置き換えずコードのまま残す（全体を失敗にしない）。
// 使い方: 先に prepareAnswerHtmlBlocks（非同期。素材の保存はここ）→ 同期の swapHtmlCodeBlocks を、
// Markdown から変換したブロック列に当てる（挿入の流れが同期のままで済む）。

import { parseBlockManifest } from "../../features/custom-blocks/html-block";
import { htmlPreviewBlockFor } from "../html-preview/keep";
import { htmlFencesOf } from "./draft";
import { buildHtmlCustomBlockProps, htmlCustomBlockFor, type HtmlCustomBlockProps } from "./html-keep";
import type { UploadAsset } from "./panel-props";

export type PreparedAnswerHtml = Map<string, { kind: "custom"; props: HtmlCustomBlockProps } | { kind: "preview" }>;

/** 回答の ```html を、ブロックにする準備（素材の保存）。保存できなかったカスタムブロック用の HTML は入れない（コードのまま残る） */
export async function prepareAnswerHtmlBlocks(markdown: string, uploadAsset?: UploadAsset): Promise<PreparedAnswerHtml> {
  const prepared: PreparedAnswerHtml = new Map();
  for (const source of new Set(htmlFencesOf(markdown))) {
    if (!source.trim()) continue;
    if (parseBlockManifest(source) === null) {
      prepared.set(source, { kind: "preview" });
      continue;
    }
    if (!uploadAsset) continue;
    try {
      prepared.set(source, { kind: "custom", props: await buildHtmlCustomBlockProps(source, uploadAsset) });
    } catch (err) {
      console.warn("回答の HTML をカスタムブロックにできませんでした（コードのまま入れます）:", err);
    }
  }
  return prepared;
}

/** コードブロックの文字（BlockNote の codeBlock は content が文字の配列） */
function codeTextOf(block: any): string {
  const c = block?.content;
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.map((n: any) => (typeof n?.text === "string" ? n.text : "")).join("");
}

/**
 * Markdown から変換したブロック列の中の html のコードブロック（入れ子の中も）を、準備したブロックに置き換える。
 * 1 つのコードブロックは必ず 1 つのブロックになる（並びの位置は変わらない）。準備が無いものはそのまま
 */
export function swapHtmlCodeBlocks(blocks: any[], prepared: PreparedAnswerHtml): any[] {
  if (prepared.size === 0) return blocks;
  const walk = (nodes: any[]): any[] =>
    nodes.map((node) => {
      if (!node || typeof node !== "object") return node;
      if (node.type === "codeBlock") {
        const lang = typeof node.props?.language === "string" ? node.props.language.toLowerCase() : "";
        if (lang === "html" || lang === "htm") {
          const source = codeTextOf(node).replace(/\n$/, "");
          const hit = prepared.get(source);
          if (hit?.kind === "custom") return htmlCustomBlockFor(hit.props);
          if (hit?.kind === "preview") return htmlPreviewBlockFor(source);
        }
        return node;
      }
      if (Array.isArray(node.children) && node.children.length > 0) return { ...node, children: walk(node.children) };
      return node;
    });
  return walk(blocks);
}

/** 「ノートに反映」の入れ方。blocks = ブロックとして入れる（ページ全体・見出し・ステップの枠）、text = 文字を追記する、none = 入れずに終わる */
export type AnswerInsertRoute = "blocks" | "text" | "none";

/** targetBlockId: チャットの対象ブロック（無ければページ全体）。targetType: そのブロックの種類（ノートに無ければ null） */
export function answerInsertRoute(targetBlockId: string | null | undefined, targetType: string | null | undefined): AnswerInsertRoute {
  if (!targetBlockId) return "blocks";
  if (!targetType) return "none";
  return targetType === "heading" || targetType === "step" ? "blocks" : "text";
}
