// Markdown -> BlockNote ブロック配列への最小変換。
//
// これは scripts/claude-code-skill/save-to-graphium/save.mjs の変換ロジック
// （「Markdown → BlockNote ブロックの変換」の節）を TypeScript に移植したもの。
// **save.mjs とは重複実装であり、片方のロジックを変えたらもう片方も必ず直すこと。**
// save.mjs は Node 標準ライブラリのみで動く軽量スクリプトとして独立に保つ必要があり、
// このファイルへの一本化はしていない（背景は save.mjs 冒頭コメント参照）。
//
// 挙動は save.mjs と完全に一致させる（同じ Markdown を入れたら同じブロック JSON
// が出る。markdown-to-blocks.test.ts が save.mjs を実際に動かして突き合わせる）。
// ブロック ID の生成（randomUUID）も踏襲する。

import { randomUUID } from "node:crypto";
import { normalizeCodeLanguage } from "../lib/code-language";
import { linkReader, replaceDelimited } from "../lib/linear-scan";
import { parseHeadingLine } from "../lib/markdown-heading-line";

/** BlockNote のインライン content の 1 要素（text / link / inlineMath）を緩く表す型 */
export type InlineContent = Record<string, unknown>;

/** BlockNote のブロック 1 件を緩く表す型（type ごとに構造が異なるため緩い形で受ける） */
export type Block = Record<string, unknown>;

/** BlockNote のブロックひな形を作る共通部分 */
export function makeProps(
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    textColor: "default",
    backgroundColor: "default",
    textAlignment: "left",
    ...extra,
  };
}

// ─────────────────────────────────────────────
// 数式と上付き・下付きの退避
// ─────────────────────────────────────────────
//
// get_note（note-text.ts）はノート本文の数式を $…$ / $$ … $$、上付き・下付きを
// <sup> / <sub> で返す。エージェントがそれを引用して書き戻したときに文字のまま残らない
// よう、行やインライン装飾を解釈する前に数式とタグを目印へ退避し、解釈し終えた所で
// inlineMath / math ブロック / 上付き・下付きの書式に戻す。
//
// 何を数式・タグとみなすかは、アプリの Markdown 取り込み（features/math/markdown-math.ts の
// stashMath と lib/script-styles.ts の markScriptTags）と同じ規則にする:
//   - 数式は $$ … $$ → \[ … \] → \( … \) → $ … $ の順に拾う。$ … $ は「開きの直後と閉じの
//     直前が非空白」「閉じの直後が数字でない」を課す（金額「$100 と $200」や価格帯
//     「$50-$75」を数式にしない）。インライン数式は 200 字まで
//   - <sup>…</sup> / <sub>…</sub> は 1 行の中で閉じていて、中に表の区切り（|）と入れ子の
//     タグを含まないもの。中身は書き出し側のエスケープ（\* や &lt;）を戻して文字にする
//   - タグの中の \[ \] \( \) は数式の区切りにしない（guardScriptTagEscapes と同じ。数式を拾う前に
//     守るので、区切りの片方だけがタグの中にあっても、タグの境目をまたいだ数式はできない）
//   - コード（``` / ~~~ フェンスと `インラインコード`）の中はどちらも拾わない
// 数式ブロックにするのは、ブロック数式が行に単独で立っているとき（get_note が書く形）だけ。
// 文中・見出し・箇条書き・表のセルにある $$ … $$ は、その行を割らずにインライン数式にする。

/** 退避した数式、または上付き・下付きのタグ 1 個。raw は退避前の表記 */
export type StashEntry =
  | { kind: "math"; latex: string; display: boolean; raw: string }
  | { kind: "script"; style: "superscript" | "subscript"; text: string; raw: string };

// 目印は Unicode の非文字（U+FDD0〜U+FDD3。内部処理用に予約されていて、ふつうの文章には
// 現れない）で挟む。Markdown の記号とも重ならない。私用領域（U+E000〜）はアイコンフォントが
// 使うので、取り込んだ本文に紛れていることがある。{{GWMATH_0}} のような ASCII の目印は、
// ノートにその文字列を書いたときに化ける
const STASH_OPEN = "\uFDD0";
const STASH_CLOSE = "\uFDD1";
const STASH_RE = /\uFDD0(\d+)\uFDD1/g;
const CODE_OPEN = "\uFDD2";
const CODE_CLOSE = "\uFDD3";
const CODE_RE = /\uFDD2(\d+)\uFDD3/g;

/** インライン数式として認める最大文字数（長すぎるものは誤検出とみなす） */
const MAX_INLINE_LATEX = 200;

/** 1 行の中で閉じている <sup>…</sup> / <sub>…</sub>（markScriptTags と同じ条件） */
const SCRIPT_TAG_RE = /<(sup|sub)(?:\s[^<>]*)?>((?:(?!<\/?(?:sup|sub)\b)[^\n|])+?)<\/\1\s*>/gi;

// タグの中の「\ の直後の [ ] ( )」の間に挟む目印。退避の目印（U+FDD0〜U+FDD3）とは別の非文字にする
// （lib/script-styles.ts の DELIMITER_GUARD と同じ文字）
const GUARD = "\uFDEF";

// 守る対象のタグ。SCRIPT_TAG_RE と違って表の区切り | を含むものも対象にする
// （lib/script-styles.ts の SCRIPT_TAG_IN_LINE と同じ条件）
const SCRIPT_TAG_GUARD_RE = /(<(sup|sub)(?:\s[^<>]*)?>)((?:(?!<\/?(?:sup|sub)\b)[^\n])+?)(<\/\2\s*>)/gi;

/** タグの中身の、書き出し側（lib/script-styles.ts の escapeForScriptTag）のエスケープを戻す */
function unescapeScriptText(text: string): string {
  return text
    .replace(/\\([\\`*_[\]~])/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** 目印を元の表記に戻す（コードの中やリンクの URL など、数式や書式にしない所で使う） */
function restoreRaw(text: string, stash: StashEntry[]): string {
  return text.replace(STASH_RE, (sentinel, n: string) => stash[Number(n)]?.raw ?? sentinel);
}

/**
 * Markdown 中の数式と <sup> / <sub> を目印に置き換える。
 * 戻り値の stash[n] が、本文中の目印 n（非文字で n を挟んだもの）の中身。
 */
export function stashMathAndScripts(source: string): { text: string; stash: StashEntry[] } {
  // 目印の文字が本文にあると、本物の目印と区別できず、別の数式や書式に化ける。入れ子に書けば、短い本文が
  // 際限なく膨らむ（保存も止まる）。文章に使う文字ではないので、読む前に取り除く
  const markdown = source.replace(/[\uFDD0-\uFDD3]/g, "");
  const stash: StashEntry[] = [];
  const codes: string[] = [];
  const push = (entry: StashEntry): string => {
    stash.push(entry);
    return `${STASH_OPEN}${stash.length - 1}${STASH_CLOSE}`;
  };
  const maskCode = (code: string): string => {
    codes.push(code);
    return `${CODE_OPEN}${codes.length - 1}${CODE_CLOSE}`;
  };
  const unmaskCode = (text: string): string =>
    text.replace(CODE_RE, (sentinel, n: string) => codes[Number(n)] ?? sentinel);

  // コード領域を先に退避する（中の $ やタグを拾わない。lib/markdown-code-regions.ts と同じ範囲）
  let text = markdown
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, maskCode)
    .replace(/`[^`\n]*`/g, maskCode);

  // タグの中の \[ \] \( \) は書き出し側のエスケープで、数式の区切りではない（上付きの「[1]」は
  // 「<sup>\[1\]</sup>」、上付きの「\(」は「<sup>\\(</sup>」と書かれる）。数式を拾う前に、\ と区切りの間に
  // 目印を 1 文字挟んで拾われないようにし、退避する中身と戻り値からは取り除く。
  // 目印の文字がもともと本文にあると一緒に消してしまうので、そのときは守らない
  const guarded = !markdown.includes(GUARD);
  const unguard = (s: string): string => (guarded ? s.split(GUARD).join("") : s);
  if (guarded) {
    text = text.replace(
      SCRIPT_TAG_GUARD_RE,
      (_full, open: string, _tag: string, inner: string, close: string) =>
        `${open}${inner.replace(/\\(?=[[\]()])/g, `\\${GUARD}`)}${close}`,
    );
  }

  const mathReplacer =
    (display: boolean) =>
    (full: string, inner: string): string => {
      const latex = unmaskCode(unguard(inner).trim());
      if (!latex || (!display && latex.length > MAX_INLINE_LATEX)) return full;
      return push({ kind: "math", latex, display, raw: unmaskCode(unguard(full)) });
    };
  // ブロック数式: $$ ... $$ / \[ ... \]
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, mathReplacer(true));
  text = replaceDelimited(text, "\\[", "\\]", mathReplacer(true), STASH_OPEN);
  // インライン数式: \( ... \) / $ ... $（条件は stashMath と同じ。退避済みの数式はまたがない）
  text = replaceDelimited(text, "\\(", "\\)", mathReplacer(false), STASH_OPEN);
  text = text.replace(/(?<![$\\])\$(?!\s)([^$\n\uFDD0]*[^\s$\uFDD0])\$(?![$\d])/g, mathReplacer(false));

  // 上付き・下付き（数式の後に拾うので、タグの中の $…$ は目印のまま中身に入る）
  text = text.replace(SCRIPT_TAG_RE, (full: string, tag: string, inner: string) => {
    // 守らなかったとき（本文に目印の文字があるとき）は、タグの中の \[ … \] や \( … \) を
    // 数式として拾っている。書き出し側のエスケープなので文字に戻す
    const body = inner.replace(STASH_RE, (sentinel, n: string) => {
      const entry = stash[Number(n)];
      return entry && entry.raw.startsWith("\\") ? entry.raw : sentinel;
    });
    return push({
      kind: "script",
      style: tag.toLowerCase() === "sup" ? "superscript" : "subscript",
      text: unmaskCode(unescapeScriptText(unguard(body))),
      raw: unmaskCode(unguard(restoreRaw(full, stash))),
    });
  });

  return { text: unmaskCode(unguard(text)), stash };
}

// ─────────────────────────────────────────────
// インライン
// ─────────────────────────────────────────────

/** text インラインを積む。直前と同じ styles ならマージして出力量を抑える */
function pushText(
  out: InlineContent[],
  t: string,
  styles: Record<string, unknown> = {},
): void {
  if (!t) return;
  const last = out[out.length - 1];
  if (
    last &&
    last.type === "text" &&
    JSON.stringify(last.styles) === JSON.stringify(styles)
  ) {
    last.text = `${last.text as string}${t}`;
  } else {
    out.push({ type: "text", text: t, styles: { ...styles } });
  }
}

/**
 * 目印を戻しながら積む。数式は inlineMath に、上付き・下付きはその書式を足した text にする。
 * inlineMath を置けない所（リンクの中身）では mathAsText にして、数式を元の表記の文字で残す。
 */
function pushFormatted(
  out: InlineContent[],
  t: string,
  styles: Record<string, unknown>,
  stash: StashEntry[],
  mathAsText = false,
): void {
  let last = 0;
  for (const m of t.matchAll(STASH_RE)) {
    const at = m.index ?? 0;
    pushText(out, t.slice(last, at), styles);
    const entry = stash[Number(m[1])];
    if (!entry) {
      pushText(out, m[0], styles);
    } else if (entry.kind === "script") {
      pushFormatted(out, entry.text, { ...styles, [entry.style]: true }, stash, mathAsText);
    } else if (mathAsText) {
      pushText(out, entry.raw, styles);
    } else {
      out.push({ type: "inlineMath", props: { latex: entry.latex } });
    }
    last = at + m[0].length;
  }
  pushText(out, t.slice(last), styles);
}

/**
 * BlockNote のインライン content にパースする。
 * 対応: **bold**, *italic*, `code`, [text](url), 数式（$…$ / \(…\)。行の中の $$ … $$ も
 *       インライン数式にする）, <sup>…</sup> / <sub>…</sub>
 * 未クローズや他の記法は plain text として扱う。
 * stash を渡すと、markdownToBlocks が Markdown 全体で退避した目印を戻す。省略時は
 * このテキストの数式とタグをここで退避する。
 */
export function parseInlineContent(text: string, stash?: StashEntry[]): InlineContent[] {
  if (!text) return [{ type: "text", text: "", styles: {} }];

  const stashed = stash ? { text, stash } : stashMathAndScripts(text);
  const entries = stashed.stash;
  const result: InlineContent[] = [];
  let remaining = stashed.text;
  const readLink = linkReader(stashed.text);

  while (remaining.length > 0) {
    // **bold**
    const boldMatch = remaining.match(/^\*\*([^*\n]+?)\*\*/);
    if (boldMatch) {
      pushFormatted(result, boldMatch[1], { bold: true }, entries);
      remaining = remaining.slice(boldMatch[0].length);
      continue;
    }

    // `code`（中身は解釈しない。目印が紛れ込んでいたら元の表記に戻す）
    const codeMatch = remaining.match(/^`([^`\n]+?)`/);
    if (codeMatch) {
      pushText(result, restoreRaw(codeMatch[1], entries), { code: true });
      remaining = remaining.slice(codeMatch[0].length);
      continue;
    }

    // [text](url)（リンクの中身は書式付きの文字だけ置ける。数式は元の表記のまま残す）
    const link = readLink(stashed.text.length - remaining.length);
    if (link) {
      const content: InlineContent[] = [];
      pushFormatted(content, link.label, {}, entries, true);
      result.push({
        type: "link",
        href: restoreRaw(link.href, entries),
        content,
      });
      remaining = remaining.slice(link.length);
      continue;
    }

    // *italic* (bold より後でチェックし、** を巻き込まないように)
    const italicMatch = remaining.match(/^\*([^*\n]+?)\*/);
    if (italicMatch) {
      pushFormatted(result, italicMatch[1], { italic: true }, entries);
      remaining = remaining.slice(italicMatch[0].length);
      continue;
    }

    // plain text: 次の特殊記号まで取り込む
    const nextSpecial = remaining.search(/\*\*|`|\[|\*/);
    if (nextSpecial === -1) {
      pushFormatted(result, remaining, {}, entries);
      break;
    } else if (nextSpecial === 0) {
      // 特殊記号で始まるが match できなかった（未クローズ）→ 1文字だけ plain として消費
      pushText(result, remaining[0]);
      remaining = remaining.slice(1);
    } else {
      pushFormatted(result, remaining.slice(0, nextSpecial), {}, entries);
      remaining = remaining.slice(nextSpecial);
    }
  }

  return result.length > 0 ? result : [{ type: "text", text: "", styles: {} }];
}

// ─────────────────────────────────────────────
// ブロック
// ─────────────────────────────────────────────

export function headingBlock(level: number, text: string, stash?: StashEntry[]): Block {
  return {
    id: randomUUID(),
    type: "heading",
    props: makeProps({ level }),
    content: parseInlineContent(text, stash),
    children: [],
  };
}

export function paragraphBlock(text: string, stash?: StashEntry[]): Block {
  return {
    id: randomUUID(),
    type: "paragraph",
    props: makeProps(),
    content: parseInlineContent(text, stash),
    children: [],
  };
}

export function bulletListItemBlock(text: string, stash?: StashEntry[]): Block {
  return {
    id: randomUUID(),
    type: "bulletListItem",
    props: makeProps(),
    content: parseInlineContent(text, stash),
    children: [],
  };
}

/** 引用ブロック（BlockNote の quote は textAlignment を持たない） */
export function quoteBlock(text: string, stash?: StashEntry[]): Block {
  return {
    id: randomUUID(),
    type: "quote",
    props: { textColor: "default", backgroundColor: "default" },
    content: parseInlineContent(text, stash),
    children: [],
  };
}

/**
 * 引用の行（> …）なら、印を外した中身を返す。入れ子（> > …）の印もすべて外す。
 * 空白なしで数字・等号・小数点が続くもの（>100 K、>=5、>.5）は不等号とみなし、引用にしない。
 */
function quoteLineText(line: string): string | null {
  const m = /^ {0,3}>(?![\d=.])(.*)$/.exec(line);
  if (!m) return null;
  return m[1].replace(/^(?:\s*>(?![\d=.]))+/, "").trim();
}

export function codeBlock(lang: string, code: string): Block {
  return {
    id: randomUUID(),
    type: "codeBlock",
    // フェンスの言語名（bash・sh・env など）はエディタが描ける名前に読み替える。
    // そのまま入れると、ノートを開いたときに BlockNote が throw する
    props: { language: normalizeCodeLanguage(lang) },
    // コードブロックはインライン装飾を解釈しない（そのまま出力）
    content: [{ type: "text", text: code, styles: {} }],
    children: [],
  };
}

/** 図ブロック（Mermaid の文をそのまま持つ） */
export function diagramBlock(source: string): Block {
  return {
    id: randomUUID(),
    type: "diagram",
    props: { source, kind: "mermaid" },
    children: [],
  };
}

/** 数式ブロック（LaTeX はデリミタを除いた中身だけを持つ） */
export function mathBlock(latex: string): Block {
  return {
    id: randomUUID(),
    type: "math",
    props: { latex },
    children: [],
  };
}

/** "| a | b | c |" → ["a", "b", "c"] */
export function splitTableRow(line: string): string[] {
  return line
    .replace(/^\s*\|/, "")
    .replace(/\|\s*$/, "")
    .split("|")
    .map((c) => c.trim());
}

/** テーブルセパレータ行の判定（|---|---|---| 形式、: で alignment） */
export function isTableSeparator(line: string): boolean {
  return /^\s*\|[\s\-:|]+\|\s*$/.test(line) && /-/.test(line);
}

/**
 * 表のブロック。エディタ（BlockNote）が保存するのと同じ完全な形で書く
 * （表の props・列幅・セルは tableCell）。セルを素の配列にした短い形でも読めるが、
 * エディタが開いたときに完全な形へ直すので、ファイルの形と食い違う。
 */
export function tableBlock(rows: string[][], stash?: StashEntry[]): Block {
  const columnCount = rows.reduce((max, cells) => Math.max(max, cells.length), 0);
  return {
    id: randomUUID(),
    type: "table",
    props: { textColor: "default" },
    content: {
      type: "tableContent",
      columnWidths: Array.from({ length: columnCount }, () => null),
      rows: rows.map((cells) => ({
        cells: cells.map((cell) => ({
          type: "tableCell",
          content: parseInlineContent(cell, stash),
          props: {
            colspan: 1,
            rowspan: 1,
            backgroundColor: "default",
            textColor: "default",
            textAlignment: "left",
          },
        })),
      })),
    },
    children: [],
  };
}

/** 行がブロック数式の目印だけなら、その LaTeX を返す（数式ブロックにする行か） */
function soleDisplayMath(line: string, stash: StashEntry[]): string | null {
  const m = /^\s*\uFDD0(\d+)\uFDD1\s*$/.exec(line);
  const entry = m ? stash[Number(m[1])] : undefined;
  return entry && entry.kind === "math" && entry.display ? entry.latex : null;
}

/**
 * Markdown -> BlockNote ブロック配列の最小変換。
 * 対応: h1-h3, 箇条書き (-,*), 番号なしと番号付きは区別せず bulletListItem として扱う,
 *       フェンス付きコードブロック (```lang), 行に単独のブロック数式 ($$ … $$ / \[ … \]。
 *       複数行にまたがってよい) を math ブロックに, 引用 (> …) を quote ブロックに,
 *       空行区切りのパラグラフ。
 * それ以外はすべて paragraph として保持する。
 */
export function markdownToBlocks(md: string): Block[] {
  // 数式とタグを先に目印へ退避する（複数行の $$ … $$ も 1 つの目印になる）
  const { text, stash } = stashMathAndScripts(md.replace(/\r\n/g, "\n"));
  const lines = text.split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // コードブロック（中身は解釈しない。目印が紛れ込んでいたら元の表記に戻す）
    const fence = line.match(/^```(\w*)\s*$/);
    if (fence) {
      const lang = fence[1] || "text";
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const code = restoreRaw(buf.join("\n"), stash);
      // 言語が mermaid のフェンスは図ブロックにする（get_note が書く形の往復）
      blocks.push(lang.toLowerCase() === "mermaid" ? diagramBlock(code) : codeBlock(lang, code));
      continue;
    }

    // 数式ブロック（ブロック数式が行に単独で立っているとき）
    const displayLatex = soleDisplayMath(line, stash);
    if (displayLatex !== null) {
      blocks.push(mathBlock(displayLatex));
      i++;
      continue;
    }

    // 見出し
    const heading = parseHeadingLine(line);
    if (heading) {
      blocks.push(headingBlock(heading.level, heading.text, stash));
      i++;
      continue;
    }

    // テーブル（| col | col | ...  +  次行が |---|---| セパレータ）
    if (
      /^\s*\|(.+)\|\s*$/.test(line) &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const rows = [splitTableRow(line)];
      i += 2; // ヘッダー行とセパレータ行をスキップ
      while (i < lines.length && /^\s*\|(.+)\|\s*$/.test(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(tableBlock(rows, stash));
      continue;
    }

    // 箇条書き (ネスト非対応: 先頭記号をそのまま除去)
    if (/^\s*[-*]\s+/.test(line)) {
      blocks.push(bulletListItemBlock(line.replace(/^\s*[-*]\s+/, ""), stash));
      i++;
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      blocks.push(bulletListItemBlock(line.replace(/^\s*\d+\.\s+/, ""), stash));
      i++;
      continue;
    }

    // 引用。続く > の行は 1 つの引用にまとめる。印だけの行と、箇条書きの行では区切る
    if (quoteLineText(line) !== null) {
      let buf: string[] = [];
      const flush = () => {
        if (buf.length > 0) blocks.push(quoteBlock(buf.join(" "), stash));
        buf = [];
      };
      while (i < lines.length) {
        const quoted = quoteLineText(lines[i]);
        if (quoted === null) break;
        if (quoted === "" || /^(?:[-*]|\d+\.)\s+/.test(quoted)) flush();
        if (quoted !== "") buf.push(quoted);
        i++;
      }
      flush();
      continue;
    }

    // 空行はスキップ
    if (line.trim() === "") {
      i++;
      continue;
    }

    // パラグラフ (空行または別種ブロックまで連結)
    const buf = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^```/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^\s*\|.+\|\s*$/.test(lines[i]) &&
      soleDisplayMath(lines[i], stash) === null &&
      quoteLineText(lines[i]) === null
    ) {
      buf.push(lines[i]);
      i++;
    }
    blocks.push(paragraphBlock(buf.join(" "), stash));
  }

  if (blocks.length === 0) {
    blocks.push(paragraphBlock(""));
  }
  return blocks;
}
