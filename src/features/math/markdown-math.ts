// Markdown ↔ 数式ブロック / インライン数式の相互変換
//
// 背景: BlockNote の tryParseMarkdownToBlocks は数式構文を知らない。論文 PDF の
// 全文翻訳では LLM が `\[ ... \]` や `$$ ... $$` で数式を出すが、そのまま食わせると
//   - `\[` のバックスラッシュが Markdown のエスケープとして消えて `[` だけ残る
//   - 中の `^` `_` `*` が強調記法として解釈されて式が壊れる
// という二重の破壊が起きる（実データで `[\n\log P = \log A - b T \tag{2}\n]` を確認）。
//
// 方針: markdown-import の wikilink と同じセンチネル 2 パス方式を取る。
//   1. パース前に数式を取り出し `{{GWMATH_n}}` に置き換える（Markdown 的に無害な文字列）
//   2. パース後にセンチネルを math ブロック / inlineMath インラインに戻す
//
// コード領域（``` フェンス / `インラインコード`）の中身は数式として扱わない。
// LaTeX のサンプルコードを載せたノートを壊さないため。

import { joinLines, replaceDelimited } from "../../lib/linear-scan";
import { maskCodeRegions, unmaskCodeRegions } from "../../lib/markdown-code-regions";
import { guardScriptTagEscapes, markScriptTags, restoreScriptTags } from "../../lib/script-styles";
import { pushToFreeSlot, takenSlots } from "../../lib/placeholder-slots";
import { decodeEntitiesInBlocks } from "../../lib/markdown-entities";
import { liftMermaidBlocks } from "../diagram/lift-mermaid";
import { keepMarkdownBlocks } from "../../lib/markdown-block-allowlist";

/** 退避した数式 1 個 */
export type MathStash = {
  /** LaTeX 本文（デリミタを除いた中身） */
  latex: string;
  /** ブロック数式（$$ / \[ \]）なら true、インライン数式なら false */
  display: boolean;
};

const SENTINEL_PREFIX = "{{GWMATH_";
const SENTINEL_SUFFIX = "}}";
const SENTINEL_REGEX = /\{\{GWMATH_(\d+)\}\}/g;
/** 目印と、ブロック数式の前後に足した空行 */
const PADDED_SENTINEL_REGEX = /(?:\n\n)?\{\{GWMATH_(\d+)\}\}(?:\n\n)?/g;

/** インライン数式として認める最大文字数（長すぎるものは誤検出とみなす） */
const MAX_INLINE_LATEX = 200;

/**
 * インライン数式: $ ... $
 * 金額（"$100 と $200"）を誤って数式にしないよう、remark-math と同じく
 * 「開きの直後が非空白」「閉じの直前が非空白」「中に改行を含まない」を課す。
 * さらに pandoc と同じく「閉じの直後が数字でない」も課す。これが無いと価格帯
 * （"$50-$75"・"$5/$10"）の間が数式「50-」に化け、後ろの金額が本文から消える。
 */
export const INLINE_MATH_RE = /(?<![$\\])\$(?!\s)([^$\n]*[^\s$])\$(?![$\d])/g;

// ─────────────────────────────────────────────
// パース前: 数式をセンチネルへ退避
// ─────────────────────────────────────────────

/**
 * Markdown 中の数式をセンチネルに退避する。
 * ブロック数式は前後を空行で挟み、パース後に「センチネルだけの段落」になるようにする。
 *
 * <sup> / <sub> の中の \[ \] \( \) は数式の区切りとして扱わない（lib/script-styles.ts の
 * guardScriptTagEscapes）。書き出し側が付けたエスケープで、上付きの「[1]」は
 * 「<sup>\[1\]</sup>」と書かれる。拾うと数式「1」ができ、前後に足す空行でタグの対も割れる。
 *
 * written を渡すと、数式の元の書き方（区切りを含む）を、math と同じ番号で入れる。
 */
export function stashMath(markdown: string, written: string[] = []): { text: string; math: MathStash[] } {
  const math: MathStash[] = [];
  const taken = takenSlots(markdown, "GWMATH");
  const { text: masked, codes } = maskCodeRegions(markdown);
  const guarded = guardScriptTagEscapes(masked);
  // 数式の中身。数式がタグをまたいでいたときに挟まった目印は外す
  const latexOf = (inner: string): string => guarded.restore(inner).trim();

  const push = (full: string, latex: string, display: boolean): string => {
    const idx = pushToFreeSlot(math, { latex, display }, taken);
    // 数式の中に、先に退避した数式があることがある（「$200\(x\)は$」のように、金額の「$」を区切りと読んだとき）
    written[idx] = unmaskCodeRegions(guarded.restore(full), codes).replace(
      PADDED_SENTINEL_REGEX,
      (slot, n: string) => written[Number(n)] ?? slot,
    );
    const sentinel = `${SENTINEL_PREFIX}${idx}${SENTINEL_SUFFIX}`;
    // ブロック数式は独立した段落になるよう前後に空行を足す
    return display ? `\n\n${sentinel}\n\n` : sentinel;
  };

  let text = guarded.text;

  // ブロック数式: $$ ... $$ / \[ ... \]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (full, inner: string) => {
    const latex = latexOf(inner);
    return latex ? push(full, latex, true) : full;
  });
  text = replaceDelimited(text, "\\[", "\\]", (full, inner) => {
    const latex = latexOf(inner);
    return latex ? push(full, latex, true) : full;
  });

  // インライン数式: \( ... \) （デリミタが明示的なので条件なしで拾う）
  text = replaceDelimited(text, "\\(", "\\)", (full, inner) => {
    const latex = latexOf(inner);
    return latex && latex.length <= MAX_INLINE_LATEX ? push(full, latex, false) : full;
  });

  // インライン数式: $ ... $
  text = text.replace(INLINE_MATH_RE, (full, inner: string) => {
    const latex = latexOf(inner);
    return latex && latex.length <= MAX_INLINE_LATEX ? push(full, latex, false) : full;
  });

  return { text: unmaskCodeRegions(guarded.restore(text), codes), math };
}

// ─────────────────────────────────────────────
// パース後: センチネルを数式に復元
// ─────────────────────────────────────────────

/**
 * パース済みブロック配列のセンチネルを数式に戻す。
 * - センチネル 1 個だけの段落 かつ ブロック数式 → math ブロックに差し替え
 * - それ以外の位置に残ったセンチネル → inlineMath インラインに展開
 * 数式 1 個を戻すのは 1 回だけ（パースの途中で本文の文字がセンチネルと同じ形になっても、複製しない）
 */
export function restoreMath(blocks: unknown, math: MathStash[]): any[] {
  if (!Array.isArray(blocks)) return [];
  if (math.length === 0) return blocks as any[];
  const rest = [...math];
  return blocks.map((b) => restoreBlock(b, rest));
}

function restoreBlock(block: any, math: MathStash[]): any {
  if (!block || typeof block !== "object") return block;

  const children = Array.isArray(block.children) && block.children.length > 0
    ? block.children.map((c: any) => restoreBlock(c, math))
    : block.children;

  // 段落まるごとがブロック数式のケース
  const soleIndex = soleSentinelIndex(block, math);
  if (soleIndex !== null) {
    const { latex } = math[soleIndex];
    delete math[soleIndex];
    return {
      id: block.id,
      type: "math",
      props: { latex },
      content: undefined,
      children: children ?? [],
    };
  }

  const next = { ...block };
  if (children !== block.children) next.children = children;
  if (Array.isArray(block.content)) {
    next.content = expandSentinelInlines(block.content, math);
  } else if (block.content && typeof block.content === "object" && Array.isArray(block.content.rows)) {
    // テーブルのセルにも数式が入りうる
    next.content = {
      ...block.content,
      rows: block.content.rows.map((row: any) => ({
        ...row,
        cells: Array.isArray(row?.cells)
          ? row.cells.map((cell: any) => {
              if (Array.isArray(cell)) return expandSentinelInlines(cell, math);
              if (cell && typeof cell === "object" && Array.isArray(cell.content)) {
                return { ...cell, content: expandSentinelInlines(cell.content, math) };
              }
              return cell;
            })
          : row?.cells,
      })),
    };
  }
  return next;
}

/**
 * 「その段落の中身がブロック数式センチネル 1 個だけ」なら、その stash index を返す。
 * 見出しやリスト項目は数式ブロックに化けさせない（構造を保つ）。
 */
function soleSentinelIndex(block: any, math: MathStash[]): number | null {
  if (block.type !== "paragraph" || !Array.isArray(block.content)) return null;
  const text = block.content
    .map((c: any) => (c && typeof c.text === "string" ? c.text : ""))
    .join("");
  if (block.content.some((c: any) => !c || c.type !== "text")) return null;
  const m = text.trim().match(/^\{\{GWMATH_(\d+)\}\}$/);
  if (!m) return null;
  const idx = Number(m[1]);
  const entry = math[idx];
  if (!entry || !entry.display) return null;
  return idx;
}

/**
 * inline content 配列内のセンチネルを inlineMath に展開する。
 * inLink: リンクの中身を展開しているとき。BlockNote のリンクは中に文字（styled text）しか
 * 持てないので、数式の要素を入れるとノートが開けなくなる（initialContent で throw して
 * 画面全損。md の `[$x$](url)` で起きた）。リンクの中では数式を元の表記の文字で残す。
 */
function expandSentinelInlines(inlines: any[], math: MathStash[], inLink = false): any[] {
  const result: any[] = [];
  for (const inline of inlines) {
    if (!inline || typeof inline !== "object") {
      result.push(inline);
      continue;
    }
    // link の中身にも数式が入りうるので再帰する
    if (inline.type === "link" && Array.isArray(inline.content)) {
      result.push({ ...inline, content: expandSentinelInlines(inline.content, math, true) });
      continue;
    }
    if (inline.type !== "text" || typeof inline.text !== "string" || !inline.text.includes(SENTINEL_PREFIX)) {
      result.push(inline);
      continue;
    }

    const text: string = inline.text;
    let lastIdx = 0;
    SENTINEL_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SENTINEL_REGEX.exec(text)) !== null) {
      const before = text.slice(lastIdx, m.index);
      if (before) result.push({ ...inline, text: before });
      const entry = math[Number(m[1])];
      delete math[Number(m[1])];
      if (!entry) {
        // 対応する stash が無い（本文にもともとある文字・もう戻した数式）ときは元のテキストを残す
        result.push({ ...inline, text: m[0] });
      } else if (inLink) {
        const shown = entry.display ? mathBlockToMarkdown(entry.latex) : inlineMathToMarkdown(entry.latex);
        result.push({ ...inline, text: shown || m[0] });
      } else {
        result.push({ type: "inlineMath", props: { latex: entry.latex } });
      }
      lastIdx = m.index + m[0].length;
    }
    const tail = text.slice(lastIdx);
    if (tail) result.push({ ...inline, text: tail });
  }
  return result;
}

// ─────────────────────────────────────────────
// エディタ経由の入口
// ─────────────────────────────────────────────

/**
 * `editor.tryParseMarkdownToBlocks` の数式対応版。
 * Markdown → ブロック変換をする箇所はこの関数を通すこと（素の tryParse は数式を壊す）。
 *
 * 上付き・下付きの `<sup>` / `<sub>` もここで拾う。素の tryParse は生の HTML タグを
 * 捨てて中身だけ残すため「10<sup>5</sup>」が「105」になる（書き出し側は
 * markdown-export/sanitize-blocks.ts がこのタグで書く）。
 */
export function parseMarkdownToBlocksWithMath(editor: any, markdown: string): any[] {
  const { text, math } = stashMath(markdown);
  // Markdown の記法から生まれない型は落とす（生の HTML で動くブロックを作らせない。
  // lib/markdown-block-allowlist.ts）。数式・図の変換より前に通す
  const blocks = keepMarkdownBlocks(editor.tryParseMarkdownToBlocks(markScriptTags(text)) as any[]);
  // 上付き・下付きの目印を先に戻す。目印の間に数式のセンチネルがあっても、
  // そのテキスト片を restoreMath が inlineMath に展開できる。
  // 文字参照（&amp; など）は BlockNote 0.51 からのパーサが戻さないので、ここで戻す
  // （lib/markdown-entities.ts。上付き・下付きの中は restoreScriptTags が戻し済み）
  // 言語が mermaid のコードブロックは図ブロックにする（features/diagram/lift-mermaid.ts）
  return liftMermaidBlocks(restoreMath(decodeEntitiesInBlocks(restoreScriptTags(blocks)), math));
}

// ─────────────────────────────────────────────
// 書き出し（ブロック → Markdown）
// ─────────────────────────────────────────────

/**
 * math ブロックの LaTeX を Markdown のブロック数式表記にする。
 *
 * 改行を空白に潰して 1 行にするのが要点。BlockNote の blocksToMarkdownLossy は
 * 段落内の改行を hard break（行末バックスラッシュ）として書き出すため、
 * `$$\n...\n$$` のまま渡すと `$$\` という壊れた行になり、読み戻せなくなる。
 * LaTeX は空白区切りなので 1 行化しても式の意味は変わらない（行列の `\\` は残る）。
 */
export function mathBlockToMarkdown(latex: string): string {
  const body = joinLines((latex ?? "").trim());
  return body ? `$$ ${body} $$` : "";
}

/** inlineMath の LaTeX を Markdown のインライン数式表記にする */
export function inlineMathToMarkdown(latex: string): string {
  const body = (latex ?? "").trim();
  return body ? `$${body}$` : "";
}
