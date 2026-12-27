// トピックの一覧に出す 1 文（「定義」の節の最初の文。節が無ければ本文の最初の文）。
//
// AI に渡す extractTopicOneLiner（wiki-service.ts）とは別にする。あちらは出典の @ もそのまま含み、
// 「.」で必ず切る（3.5 mm が「3.」になる）。人が読む一覧では、出典の印を除き、小数点では切らない。

import type { GraphiumDocument } from "../../lib/document-types";
import { inlineContentToText } from "../markdown-export/inline-text";
import { flattenColumns } from "./section-extract";

/** 一覧に持つ長さの上限（画面では 2 行で切る。文の終わりが無い本文でも長くしない） */
const LEAD_MAX_CHARS = 200;

/** 一文の終わりの候補。半角の . ! ? は、後ろが空白か文末のときだけ（小数・版番号・ファイル名で切らない） */
const SENTENCE_END = /[。！？]|[.!?](?=\s|$)/g;
/** 後ろのピリオドが文の終わりにならない語（Fig. 3 / et al. / U.S. など） */
const ABBREVIATION = /(?:^|[\s(（])(?:e\.g|i\.e|figs?|eqs?|refs?|et al|vs|cf|ca|approx|dr|prof|mr|mrs|ms|(?:[a-z]\.)+[a-z])$/i;

const SCRIPT_CHARS = "0123456789+-−=()";
const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾";
const SUBSCRIPT = "₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎";

type Block = { type?: string; content?: unknown };

/** 上付き・下付きを文字で表す（H₂O・10⁻³）。文字の無いもの（下付きの x など）が混ざるときは、そのまま */
function scriptText(text: string, styles: Record<string, unknown> | undefined): string {
  const table = styles?.superscript ? SUPERSCRIPT : styles?.subscript ? SUBSCRIPT : undefined;
  if (!table || [...text].some((ch) => !SCRIPT_CHARS.includes(ch))) return text;
  return [...text].map((ch) => table[SCRIPT_CHARS.indexOf(ch)]).join("");
}

/** 出典を示すために足した部分か（青い「@題」・灰色の注記とチャットの引用・URL そのもののリンク） */
function isCitation(c: any): boolean {
  if (c?.type === "text" && typeof c.text === "string") {
    if (c.styles?.textColor === "blue") return c.text.startsWith("@");
    if (c.styles?.textColor === "gray") return !!c.styles.italic || /^\s*[（(]/.test(c.text);
  }
  return c?.type === "link" && inlineContentToText(c.content) === c.href;
}

/** 出典の印を除いた、画面に出す文字 */
function plainText(block: Block): string {
  if (!Array.isArray(block.content)) return typeof block.content === "string" ? block.content.trim() : "";
  const body = block.content
    .filter((c) => !isCitation(c))
    .map((c: any) => (typeof c?.text === "string" ? { ...c, text: scriptText(c.text, c.styles) } : c));
  return inlineContentToText(body).replace(/\s+/g, " ").trim();
}

function firstSentence(text: string): string {
  let sentence = text;
  for (const m of text.matchAll(SENTENCE_END)) {
    const before = text.slice(0, m.index);
    // 略語の後と、小文字が続くとき（etc. などの後）は、まだ文の途中
    if (m[0] === "." && (ABBREVIATION.test(before) || /^\.\s+[a-z]/.test(text.slice(m.index)))) continue;
    sentence = text.slice(0, m.index! + 1);
    break;
  }
  return sentence.length > LEAD_MAX_CHARS ? `${sentence.slice(0, LEAD_MAX_CHARS)}…` : sentence;
}

/** トピックの一覧に出す 1 文。トピック以外と、文の無いページは undefined */
export function topicLeadOf(doc: GraphiumDocument): string | undefined {
  if (doc.wikiMeta?.kind !== "topic") return undefined;
  const blocks = flattenColumns(doc.pages?.[0]?.blocks ?? []) as Block[];
  let first: string | undefined;
  let inDefinition = false;
  for (const block of blocks) {
    if (block.type === "heading") {
      inDefinition = /^(定義|Definition|정의)$/i.test(plainText(block));
      continue;
    }
    if (!inDefinition && first !== undefined) continue;
    const text = plainText(block);
    // 出典の @ を除いて句点だけが残ったものは文に数えない
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    if (inDefinition) return firstSentence(text);
    first = firstSentence(text);
  }
  return first;
}
