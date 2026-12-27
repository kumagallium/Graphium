// 抜き出しで作ったトピックページの整理（POST /api/wiki/organize-topic）のプロンプトと応答の
// 正規化。LLM には番号と見出しだけを返させ、本文はクライアントが元の行のまま組み立てる。

import { generationLanguageName } from "../../lib/language.js";
import { SOURCE_CITATION_RE } from "../../lib/source-citations.js";
import { extractJsonObjectFromProse } from "./llm-json.js";
import { stripMarkupPairs } from "../../lib/safe-text.js";

export const ORGANIZE_STEPS = ["small", "outline", "assign", "order", "keep", "dependent"] as const;
export type OrganizeStep = (typeof ORGANIZE_STEPS)[number];

export type OrganizeOutput =
  | { sections: Array<{ heading: string; ids: number[] }>; duplicates: number[][] }
  | { headings: string[] }
  | { assign: number[] }
  | { ids: number[]; duplicates: number[][] }
  | { keep: number[] }
  | { dependent: number[] };

const MAX_HEADING_LENGTH = 80;
const MIN_OUTLINE_HEADINGS = 2;
const MAX_OUTLINE_HEADINGS = 12;
/** outline は見出しを決めるだけなので、文は先頭だけ見せる */
const OUTLINE_SENTENCE_LENGTH = 70;

export function isOrganizeStep(value: unknown): value is OrganizeStep {
  return (ORGANIZE_STEPS as readonly unknown[]).includes(value);
}

const DUP_RULE = `"duplicates": each group lists sentences that state the SAME fact. The first number is the one to keep; choose the most complete one. Put a sentence in a group ONLY if it adds nothing beyond the kept sentence: no extra number, unit, condition, name, year, cause or example. When in doubt, do not mark it.`;

export function buildOrganizeSystemPrompt(step: OrganizeStep, language: string): string {
  const name = generationLanguageName(language);
  // 英語の見出しに 12 文字は短すぎるので、語数で言う
  const headingLength = language.startsWith("en") ? "at most 4 words" : "at most 12 characters";
  const headingRule = `Write each heading in ${name}, ${headingLength}.`;
  switch (step) {
    case "small":
      return `You organize one knowledge page. You are given its title and a numbered list of sentences that were extracted independently from different parts of one source, so the order is rough and some sentences repeat each other.

You do NOT write or rewrite any sentence. You only return numbers.

Return ONE JSON object and nothing else:
{"sections":[{"heading":"<short heading>","ids":[<numbers in reading order>]}],"duplicates":[[<keep>,<drop>,<drop>...]]}

Rules:
- "sections": group the sentences into 2-8 sections by subject and put them in a natural reading order (definition and overview first, then mechanism/structure, properties with numbers, variants, history, applications, problems/safety, as far as they apply). Inside a section, order the numbers so related sentences sit next to each other. ${headingRule}
- ${DUP_RULE}
- Every number must appear exactly once: either in "sections", or as a dropped number in "duplicates". Kept numbers appear in "sections".
- Do not invent numbers that are not in the list.`;
    case "outline":
      return `You plan the sections of one long knowledge page. You are given its title and a numbered list of its sentences (each cut short). Do NOT write sentences.

Return ONE JSON object and nothing else: {"headings":["<heading>", ...]}

Rules:
- 6 to 12 headings that together cover every sentence, in a natural reading order. The FIRST heading is the definition/overview and the basics (principle, structure) come before market, policy, disposal and recycling (definition and overview first, then principle/structure, materials or variants, performance with numbers, manufacturing, history, applications, market, problems/safety, recycling, research, as far as they apply).
- Each heading names ONE subject. Never use catch-all headings such as "その他", "詳細", "概要と詳細" or "補足".
- ${headingRule}`;
    case "assign":
      return `You sort sentences of one knowledge page into its sections. You are given the page title, the numbered section headings (H1, H2, ...), and a numbered list of sentences. Do NOT write sentences.

Return ONE JSON object and nothing else: {"assign":{"<sentence number>":<heading number>, ...}}

Rules:
- Give every sentence number exactly one heading number: the section a reader would look in for that fact.
- Use only the heading numbers given.`;
    case "order":
      return `You order the sentences of ONE section of a knowledge page. You are given the page title, the section heading, and a numbered list of sentences. The sentences were extracted independently, so the order is rough and some repeat each other. Do NOT write sentences.

Return ONE JSON object and nothing else: {"order":[<numbers in reading order>],"duplicates":[[<keep>,<drop>,<drop>...]]}

Rules:
- "order": put related sentences next to each other, general statements before details, older years before newer ones.
- ${DUP_RULE}
- Every number must appear exactly once: either in "order", or as a dropped number in "duplicates". Kept numbers appear in "order".`;
    case "keep":
      return `You choose which sentences must stay on the overview page of a subject. You are given the page title and a numbered list of sentences. Each of them is also available on a more specific page, so it will be REMOVED from the overview page unless you keep it. Do NOT write sentences.

Return ONE JSON object and nothing else: {"keep":[<numbers>]}

Keep a sentence when a reader of the overview page needs it to understand the subject as a whole:
- what it is: definition, other names, who named it, how it differs from neighbouring things
- how it works in one or two sentences, and its typical composition or structure
- the milestones of its history: first discovery or proposal, first working device, first commercial product, major prizes
- the headline numbers and limits: theoretical limit, typical performance range, dominant market share
- the main kinds or generations, one sentence each (not their details)
- the main risks, problems and how it ends its life, one sentence each
Do not keep details of one material, one variant, one company, one country or one process step: those belong on the specific page. Usually 15-30% of the list is kept.`;
    case "dependent":
      return `You find sentences that cannot be understood without the sentence right before them. You are given a page title and a numbered list of sentences in their original order. Do NOT write sentences.

Return ONE JSON object and nothing else: {"dependent":[<numbers>]}

List a sentence number when the sentence needs the sentence immediately before it to be understood correctly:
- it has no explicit subject and continues the previous sentence's subject
- it points back with words such as 同年, 同社, 同地域, 同製品, これ, それ, この, その, これら, 前者, 後者, 彼ら, 当時, 次いで, "this", "these", "it", "they", "the company", "the same year"
- it starts with a connective that only makes sense after the previous sentence: しかし, そのため, このため, また, さらに, 一方, ただし, なお, したがって, そこで
Do not list a sentence that names its own subject and can be read alone. Never list number 1.`;
  }
}

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

export function buildOrganizeUserMessage(
  step: OrganizeStep,
  title: string,
  sentences: string[],
  headings: string[] = [],
): string {
  // 出典の記法は見せない（クライアントが外して送るが、念のためここでも外す）
  const list = sentences
    .map((s, i) => {
      const claim = oneLine(s.replace(SOURCE_CITATION_RE, ""));
      return `${i + 1}: ${step === "outline" ? claim.slice(0, OUTLINE_SENTENCE_LENGTH) : claim}`;
    })
    .join("\n");
  const head = `Title: ${oneLine(title)}`;
  if (step === "assign") {
    return `${head}\n\nSections:\n${headings.map((h, i) => `H${i + 1}: ${oneLine(h)}`).join("\n")}\n\nSentences:\n${list}`;
  }
  if (step === "order" && headings.length > 0) {
    return `${head}\nSection: ${oneLine(headings[0])}\n\nSentences:\n${list}`;
  }
  return `${head}\n\nSentences:\n${list}`;
}

/** 見出しの無害化。使えなければ空文字 */
export function sanitizeHeading(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const text = stripMarkupPairs(raw.replace(/[\r\n]+/g, " "));
  return text.replace(/^[\s#]+/, "").trim().slice(0, MAX_HEADING_LENGTH).trim();
}

function numbers(value: unknown, count: number): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(Number).filter((x) => Number.isInteger(x) && x >= 1 && x <= count))];
}

/** 重複の組は、範囲外・整数でない・同じ番号が 1 つでもあれば組ごと捨てる（詰めると意味が変わる） */
const groups = (value: unknown, count: number): number[][] =>
  (Array.isArray(value) ? value : []).filter((g): g is number[] =>
    Array.isArray(g) && g.length >= 2 && new Set(g).size === g.length
    && g.every((x) => Number.isInteger(x) && x >= 1 && x <= count));

function normalize(
  step: OrganizeStep,
  value: Record<string, unknown>,
  count: number,
  headingCount: number,
): OrganizeOutput | null {
  switch (step) {
    case "small": {
      if (!Array.isArray(value.sections)) return null;
      const used = new Set<number>();
      const sections: Array<{ heading: string; ids: number[] }> = [];
      for (const s of value.sections as Array<{ heading?: unknown; ids?: unknown } | null>) {
        const heading = sanitizeHeading(s?.heading);
        const ids = numbers(s?.ids, count).filter((x) => !used.has(x));
        if (!heading || ids.length === 0) continue;
        ids.forEach((x) => used.add(x));
        sections.push({ heading, ids });
      }
      return sections.length ? { sections, duplicates: groups(value.duplicates, count) } : null;
    }
    case "outline": {
      if (!Array.isArray(value.headings)) return null;
      const headings = [...new Set(value.headings.map(sanitizeHeading).filter(Boolean))].slice(0, MAX_OUTLINE_HEADINGS);
      return headings.length >= MIN_OUTLINE_HEADINGS ? { headings } : null;
    }
    case "assign": {
      const raw = value.assign;
      if (!raw || typeof raw !== "object") return null;
      const assign = Array.from({ length: count }, (_, i) => {
        const v = (raw as Record<string, unknown>)[Array.isArray(raw) ? String(i) : String(i + 1)];
        const h = Number(String(v ?? "").replace(/^H/i, ""));
        return Number.isInteger(h) && h >= 1 && h <= headingCount ? h : 0;
      });
      return assign.some((h) => h > 0) ? { assign } : null;
    }
    case "order": {
      // LLM には "order" で返させ、応答では ids にそろえる
      if (!Array.isArray(value.order)) return null;
      return { ids: numbers(value.order, count), duplicates: groups(value.duplicates, count) };
    }
    case "keep":
      return Array.isArray(value.keep) ? { keep: numbers(value.keep, count) } : null;
    case "dependent":
      return Array.isArray(value.dependent) ? { dependent: numbers(value.dependent, count) } : null;
  }
}

/** LLM の応答を step の形に直す。形が合わなければ null */
export function parseOrganizeOutput(
  step: OrganizeStep,
  message: string,
  sentenceCount: number,
  headingCount: number,
): OrganizeOutput | null {
  const found = extractJsonObjectFromProse(message, (v) => normalize(step, v, sentenceCount, headingCount) !== null);
  return found ? normalize(step, found, sentenceCount, headingCount) : null;
}
