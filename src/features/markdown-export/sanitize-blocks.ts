// Markdown 変換用のブロックサニタイザ（純ロジック）
//
// 背景: 保存済みノートにはカスタムブロック（bookmark / chart / callout 等）や
// カスタムインラインスタイル（inlineMaterial 等の来歴ハイライト）が含まれる。
// これらを default スキーマのヘッドレスエディタに食わせると BlockNote が
// 未知の type / style で throw するため、変換前に標準ブロックへ落とし込む。
//
// 方針: Markdown は元々 lossy なエクスポートなので、視覚情報（ハイライト色や
// callout の枠）は捨て、テキストとリンクだけを確実に残す。
// ただし数式は「見た目」ではなく内容なので、$$ ... $$ / $ ... $ の LaTeX 表記に
// 戻して残す（他の Markdown ツールでもそのまま数式として読める形）。
// 上付き・下付きも同じく内容なので <sup> / <sub> で残す（落とすと「10⁵」が「105」になる）。
//
// ブロックごとの落とし込みはここには書かない。ブロック定義の隣（各ブロックの
// to-markdown.ts）に置き、blocks/markdown.ts のレジストリから引く。ここに
// 分岐を書き足す方式は、ブロックの props 変更に追従できず静かに陳腐化した。

import { inlineMathToMarkdown } from "../math/markdown-math";
import { blockMarkdownConverters } from "../../blocks/markdown";
import { scriptStyleToMarkdown } from "../../lib/script-styles";
import { inlineContentToText } from "./inline-text";
import { escapeInlineTexts } from "./escape-text";
import { ownSet } from "../../lib/own-table";
import { boundTableNumbers } from "../../lib/table-bounds";

/** BlockNote の inline content（text / link / その他）1 要素 */
type InlineItem = Record<string, any>;

/** BlockNote のブロック 1 個（構造だけ見るので any ベース） */
type AnyBlock = Record<string, any>;

/** サニタイズの対象情報。default スキーマから実行時に導出して渡す */
export type SanitizeSchemaInfo = {
  /** default スキーマが知っているブロック type 名の集合 */
  knownBlockTypes: ReadonlySet<string>;
  /** default スキーマが知っている style 名の集合（bold / italic / textColor 等） */
  knownStyles: ReadonlySet<string>;
};

/** text inline の styles から未知の style キーを取り除く */
function sanitizeStyles(styles: Record<string, unknown> | undefined, knownStyles: ReadonlySet<string>): Record<string, unknown> {
  if (!styles) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(styles)) {
    if (knownStyles.has(key)) ownSet(out, key, value);
  }
  return out;
}

/** Markdown の画像記法の alt に入れる文字列のエスケープ（記法を抜けられる文字を無効化し、改行は空白にする） */
function escapeMarkdownAlt(value: string): string {
  return value.replace(/(?<!\s)\s*[\r\n]+\s*/g, " ").replace(/[\\[\]()<>]/g, (c) => `\\${c}`);
}

/**
 * 内部リンク（青文字の `@タイトル` テキスト）を Obsidian 互換の `[[タイトル]]` に変換する。
 * ノート ID は本文に埋まっておらず「表示テキスト＝タイトル」が規約なので、表示テキスト
 * ベースで判定する（wiki-service の extractInlineTextWithCitations と同じ判定）。
 * Wiki メンションの `🤖 ` プレフィックスは剥がす。メンションでなければ null を返す。
 */
export function mentionToWikiLinkText(item: InlineItem): string | null {
  if (item?.type !== "text" || typeof item.text !== "string") return null;
  if (item.styles?.textColor !== "blue" || !item.text.startsWith("@")) return null;
  let title = item.text.slice(1);
  if (title.startsWith("🤖 ")) title = title.slice(3);
  title = title.trim();
  if (!title) return null;
  return `[[${title}]]`;
}

/** inline content 配列をサニタイズする（未知 inline type はプレーンテキスト化） */
function sanitizeInlines(
  content: unknown,
  knownStyles: ReadonlySet<string>,
  userItems?: WeakSet<object>,
): InlineItem[] {
  if (!Array.isArray(content)) return [];
  const out: InlineItem[] = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    if (item.type === "text") {
      // 内部リンクは Markdown では [[タイトル]] として書き出す（インポートと対称）
      const wikiLink = mentionToWikiLinkText(item);
      if (wikiLink) {
        out.push({ type: "text", text: wikiLink, styles: {} });
        continue;
      }
      // 上付き・下付きはタグで包んだ文字列にする。style のまま残しても default
      // スキーマでは剥がれるし、BlockNote の Markdown 化も書式を捨てて平文にする
      const { text, styles } = scriptStyleToMarkdown(
        typeof item.text === "string" ? item.text : "",
        item.styles,
      );
      const next = {
        type: "text",
        text,
        styles: sanitizeStyles(styles, knownStyles),
      };
      // 打たれた文字のままのものを控える（コードと、タグで包んだ上付き・下付きは除く）
      if (!item.styles?.code && text === item.text) userItems?.add(next);
      out.push(next);
    } else if (item.type === "link") {
      out.push({
        type: "link",
        href: typeof item.href === "string" ? item.href : "",
        content: sanitizeInlines(item.content, knownStyles, userItems),
      });
    } else if (item.type === "inlineMath") {
      // インライン数式 → Markdown の $ ... $ 表記に戻す
      const md = inlineMathToMarkdown(String(item.props?.latex ?? ""));
      if (md) out.push({ type: "text", text: md, styles: {} });
    } else if (item.type === "inlineImage") {
      // インライン画像 → Markdown の画像記法。URL は素材ライブラリの内部参照
      // （書き出し先では解決できないが、何の画像かは alt で分かる）
      // 素材名はファイル名由来で `]` `(` を含み得る。そのまま入れると
      // `a](https://攻撃者/t.png)![b.png` のように記法を抜けて外部画像やリンクを差し込める
      const name = escapeMarkdownAlt(String(item.props?.name ?? ""));
      const fileId = String(item.props?.fileId ?? "").replace(/[()\s\\]/g, "");
      if (fileId) out.push({ type: "text", text: `![${name}](media:${fileId})`, styles: {} });
    } else if (typeof item.text === "string") {
      // 未知の inline type（将来の mention 等）はテキストとして残す
      out.push({ type: "text", text: item.text, styles: {} });
    }
    // text を持たない未知 inline は情報が無いので落とす
  }
  return out;
}

/**
 * inline content からプレーンテキストを抽出する（未知ブロックのフォールバック・検索索引用）。
 * 上付き・下付きのタグは付けない（平文。出し分けは inline-text.ts を参照）
 */
export function extractInlineText(content: unknown): string {
  return inlineContentToText(content);
}

/** table content（{ type: "tableContent", rows: [...] }）のセルをサニタイズする */
function sanitizeTableContent(raw: any, knownStyles: ReadonlySet<string>, userItems?: WeakSet<object>): any {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.rows)) return raw;
  // セルの結合数と見出しの行数・列数は、表の中に収まる値だけを渡す
  const content = boundTableNumbers(raw);
  return {
    ...content,
    rows: content.rows.map((row: any) => ({
      ...row,
      cells: Array.isArray(row?.cells)
        ? row.cells.map((cell: any) => {
            // セルは inline 配列 or { type: "tableCell", content: [...] } の 2 形式
            if (Array.isArray(cell)) return sanitizeInlines(cell, knownStyles, userItems);
            if (cell && typeof cell === "object" && Array.isArray(cell.content)) {
              return { ...cell, content: sanitizeInlines(cell.content, knownStyles, userItems) };
            }
            return cell;
          })
        : row?.cells,
    })),
  };
}

/**
 * 保存済みブロック配列を default スキーマで安全に変換できる形にサニタイズする。
 * - カスタムブロック → blocks/markdown.ts のレジストリが標準ブロックへ落とす
 * - その他の未知ブロック → プレーンテキストの paragraph
 * - 既知ブロック → styles / inline をサニタイズしつつ維持（children も再帰処理）
 */
export function sanitizeBlocksForMarkdown(
  blocks: unknown,
  schemaInfo: SanitizeSchemaInfo,
  tableNames?: ReadonlyMap<string, string>,
  hideMedia?: (fileId: string) => boolean,
  calcWritebacks?: Record<string, unknown[]>,
  forShare?: boolean,
  userItems?: WeakSet<object>,
): AnyBlock[] {
  if (!Array.isArray(blocks)) return [];
  const { knownBlockTypes, knownStyles } = schemaInfo;
  const out: AnyBlock[] = [];

  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const b = block as AnyBlock;
    const children = sanitizeBlocksForMarkdown(b.children, schemaInfo, tableNames, hideMedia, calcWritebacks, forShare, userItems);

    // カスタムブロック: ブロック定義の隣に置いた落とし込みを使う
    const convert = typeof b.type === "string" ? blockMarkdownConverters[b.type] : undefined;
    if (convert) {
      out.push(
        ...convert(b, { children, inlines: sanitizeInlines(b.content, knownStyles, userItems), tableNames, hideMedia, calcWritebacks, forShare }),
      );
      continue;
    }

    // 改ページは紙の上の区切りだけなので、Markdown には出さない（子があれば残す）
    if (b.type === "pageBreak") {
      out.push(...children);
      continue;
    }

    if (typeof b.type !== "string" || !knownBlockTypes.has(b.type)) {
      // 未知ブロック（将来のカスタムブロック等）→ プレーンテキストで残す
      const text = extractInlineText(b.content);
      out.push({
        type: "paragraph",
        props: {},
        content: text ? [{ type: "text", text, styles: {} }] : [],
        children,
      });
      continue;
    }

    // 既知の標準ブロック: inline / table content をサニタイズして維持
    const next: AnyBlock = { ...b, children };
    if (b.type === "table") {
      next.content = sanitizeTableContent(b.content, knownStyles, userItems);
    } else if (Array.isArray(b.content)) {
      next.content = sanitizeInlines(b.content, knownStyles, userItems);
    }
    // id は変換に不要なので落とす（ヘッドレスエディタ側で採番される）
    delete next.id;
    out.push(next);
  }
  return out;
}

/** 表のセル内の改行を <br> にする。そのままだと行が割れて表が壊れる */
function breakCellLines(inlines: InlineItem[]): void {
  for (const item of inlines) {
    if (item.type === "link") breakCellLines(item.content);
    else if (item.type === "text") {
      item.text = item.text.replace(/\r?\n/g, item.styles?.code ? " " : "<br>");
    }
  }
}

function escapeBlockInlines(inlines: InlineItem[], userItems: WeakSet<object>, atLineStart: boolean, lineStarts: boolean): void {
  const isUserText = (item: InlineItem) => userItems.has(item);
  // URL をそのまま表示しているリンクは、文字を変えると素の URL として書かれなくなる
  const links = inlines.filter((item) => item.type === "link" && inlineContentToText(item.content) !== item.href);
  escapeInlineTexts(inlines, isUserText, { atLineStart, lineStarts });
  for (const link of links) escapeInlineTexts(link.content, isUserText, { atLineStart: false, lineStarts: false });
}

/**
 * ファイルへの書き出しにだけ効く仕上げ（サニタイズ済みのブロックを直接書き換える）。
 * userItems（sanitizeBlocksForMarkdown が控えた本文の文字）を、記法に化けないようエスケープする。
 * AI に渡す本文には通さない。
 */
export function finishBlocksForExport(blocks: AnyBlock[], userItems: WeakSet<object>): void {
  for (const block of blocks) {
    if (block.type === "table") {
      for (const row of block.content?.rows ?? []) {
        for (const cell of row?.cells ?? []) {
          const inlines = Array.isArray(cell) ? cell : cell?.content;
          if (!Array.isArray(inlines)) continue;
          escapeBlockInlines(inlines, userItems, false, false);
          breakCellLines(inlines);
        }
      }
    } else if (block.type !== "codeBlock" && Array.isArray(block.content)) {
      escapeBlockInlines(block.content, userItems, block.type === "paragraph" || block.type === "quote", true);
    }
    if (Array.isArray(block.children)) finishBlocksForExport(block.children, userItems);
  }
}
