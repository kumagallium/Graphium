// 回答の引用を、論文の形（本文の [1] と、末尾の参考一覧）で見せるための組み立て。
//
// 本文の保存形式は変えない（`[Source: "題"]` のまま。ノートへの挿入・ナレッジ化・グラフが読む）。
// 回答を作ったときに、引用された断片（AI に渡した文）を ChatMessage.citations に添え、
// 表示のときに番号へ置き換える。古い会話には断片が無いので、番号と参考一覧だけになる。

import type { AnswerCitations, CitedPassage } from "../../lib/document-types";
import { passagesByNumber } from "../wiki/injected-passages";

/** 残す断片の長さの上限。ページを丸ごと読んだときは、答えに近い所だけを残す */
const MAX_PASSAGE_CHARS = 700;
/** 1 つの回答に残す断片の数の上限 */
const MAX_PASSAGES = 40;

/** normalizeWikiCitations が書く形（引用の数を揃えるため、向こうと同じ形だけを数える） */
const SOURCE_MARK = /\[Source: "([^"\n]{1,500})"\]/g;
/** 番号の置き場所の印（私用領域の文字）。`<START>通し番号<END>` */
const START = "\uE000";
const END = "\uE001";
const MARK_TOKEN = /\uE000(\d+)\uE001/g;
/** 引用だけが並ぶ節。末尾の「ノート内の知識」と、AI がそれをまねて書いたもの */
const KNOWLEDGE_SECTION = /\n\n---\n\*\*[^\n*]{1,80}\*\*\n((?: {2}- \[Source: "[^"\n]{1,500}"\](?:\n|$))+)/g;

/** 2 文字ずつの組。空白・記号の違いと全角半角はならす */
function bigrams(text: string): Set<string> {
  const flat = text.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  const out = new Set<string>();
  for (let i = 0; i + 2 <= flat.length; i++) out.add(flat.slice(i, i + 2));
  return out;
}

/** 答えの文と資料の行の近さ（0〜1） */
function closeness(claim: Set<string>, line: string): number {
  const own = bigrams(line);
  let shared = 0;
  for (const b of own) if (claim.has(b)) shared++;
  return shared < 3 ? 0 : shared / Math.sqrt(own.size * claim.size);
}

/**
 * 断片の中で、答えの文にいちばん近い行。近い行が無ければ -1。
 * AI がどの行を根拠にしたかは分からないので、画面では「近い行」と言う
 */
export function closestLine(passage: string, claim: string): { index: number; score: number } {
  const wanted = bigrams(claim);
  let best = { index: -1, score: 0.15 };
  passage.split("\n").forEach((line, index) => {
    if (/^#{1,6}\s/.test(line)) return;
    const score = closeness(wanted, line);
    if (score > best.score) best = { index, score };
  });
  return best.index < 0 ? { index: -1, score: 0 } : best;
}

/** 末尾の、test に当たる文字を落とす（正規表現の $ は、長い並びで時間が 2 乗になる） */
function trimEndOf(text: string, test: RegExp): string {
  let end = text.length;
  while (end > 0 && test.test(text[end - 1])) end--;
  return text.slice(0, end);
}

/** at の手前の、同じ行の文字（長い行は後ろの 1000 字） */
function lineBefore(content: string, at: number): string {
  const near = content.slice(Math.max(0, at - 1000), at);
  return near.slice(near.lastIndexOf("\n") + 1);
}

/** 引用の印の直前の文（印の前で区切りが来ていれば、その前の文） */
function claimBefore(content: string, at: number): string {
  const text = trimEndOf(lineBefore(content, at).replace(SOURCE_MARK, ""), /[\s。．.!?！？]/);
  const cut = Math.max(...["。", "．", "！", "？", ". ", "! ", "? "].map((s) => text.lastIndexOf(s)));
  return text.slice(cut + 1);
}

/** 長い本文から、近い行のまわりだけを取る */
function clip(text: string, line: number): string {
  if (text.length <= MAX_PASSAGE_CHARS) return text;
  const lines = text.split("\n");
  const from = Math.max(line, 0);
  let [start, end] = [from, from + 1];
  let size = lines[from].length;
  for (let grew = true; grew; ) {
    grew = false;
    if (end < lines.length && size + lines[end].length < MAX_PASSAGE_CHARS) {
      size += lines[end++].length + 1;
      grew = true;
    }
    if (start > 0 && size + lines[start - 1].length < MAX_PASSAGE_CHARS) {
      size += lines[--start].length + 1;
      grew = true;
    }
  }
  return lines.slice(start, end).join("\n").slice(0, MAX_PASSAGE_CHARS);
}

/**
 * 回答に添える、引用された断片を作る。
 * @param content 引用を正規化した本文
 * @param cited   本文の引用の順に、AI が付けた番号（題で引いたものは番号なし）
 * @param context AI に渡した文脈（番号付きの見出しを含む）
 * @param titles  attached は会話に添えたノートの題、refs は題 → 参照。題だけの引用が、
 *                同じ題の別の資料を指していないかを確かめるのに使う
 */
export function collectAnswerCitations(
  content: string,
  cited: readonly { title: string; number?: number }[],
  context: string,
  titles: { attached?: readonly string[]; refs?: ReadonlyMap<string, string> } = {},
): AnswerCitations | undefined {
  const given = passagesByNumber(context);
  if (given.size === 0) return undefined;
  const passages: CitedPassage[] = [];
  const marks: number[] = [];
  const add = (entry: CitedPassage): number => {
    const at = passages.findIndex((p) => p.title === entry.title && p.ref === entry.ref && p.text === entry.text);
    return at >= 0 ? at : passages.push(entry) - 1;
  };
  const found = [...content.matchAll(SOURCE_MARK)];
  cited.forEach((c, i) => {
    // 題だけの引用は、同じ題のものが 1 つに決まるときだけ、渡した断片に結び付ける
    const other = titles.refs?.get(c.title);
    const titled = [...given.values()].flat().filter((p) => p.title === c.title);
    const byTitle = titles.attached?.includes(c.title) ? [] : titled.filter((p) => !other || other === p.ref);
    const candidates = c.number !== undefined ? given.get(c.number) ?? [] : byTitle;
    const claim = found[i] ? claimBefore(content, found[i].index) : "";
    const ranked = candidates
      .map((p) => ({ p, ...closestLine(p.text, claim) }))
      .sort((a, b) => b.score - a.score);
    const top = ranked[0];
    if (!top || (c.number === undefined && new Set(candidates.map((p) => p.ref)).size > 1)) {
      // 道具が返した番号など、渡した文の控えが無いもの。同じ記録と分かれば、文なしで結び付ける
      if (c.number !== undefined && other && titled.length > 0 && titled.every((p) => p.ref === other)) {
        marks.push(add({ title: c.title, ref: other, text: "" }));
        return;
      }
      // 同じ題のものがほかにあって決められないことを残す（題で引いて、別の資料を開かないように）
      if (titled.length > 0) add({ title: c.title, text: "" });
      marks.push(-1);
      return;
    }
    const text = clip(top.p.text, top.index);
    // 上限を超えた分は、どの記録かだけを残す
    const full = passages.length < MAX_PASSAGES || passages.some((p) => p.ref === top.p.ref && p.text === text);
    marks.push(add({ title: c.title, ref: top.p.ref, ...(full && top.p.blockId ? { blockId: top.p.blockId } : {}), text: full ? text : "" }));
  });
  return passages.length > 0 ? { passages, marks } : undefined;
}

export type CitationMarkInfo = {
  /** 参考一覧の番号 */
  number: number;
  title: string;
  ref?: string;
  /** AI に渡した文。古い会話や、題だけで引いた引用には無い */
  passage?: CitedPassage;
  /** passage の中の、答えに近い行。無ければ -1 */
  line: number;
  /** 同じ題の別の資料を引いていて、どれを指すか決められない */
  unsure?: true;
  /** 番号に替える前の文字（コードの中では、これに戻す） */
  raw: string;
};

export type CitationReference = { number: number; title: string; ref?: string; unsure?: true };

export type PreparedAnswer = {
  /** 引用を番号の置き場所の印に替えた本文 */
  text: string;
  marks: CitationMarkInfo[];
  references: CitationReference[];
};

/** コードの中の引用は文字のまま残す（図・HTML・Python の中身を変えない） */
const CODE = /```[\s\S]*?(?:```|$)|(?<=^|\n)~~~[\s\S]*?(?:\n~~~|$)|`[^`\n]*`/g;

/** 引用だけの節が、本文の終わりか次の節の前にあるか（本文の途中の一覧は、文が指していることがあるので動かさない） */
function endsSection(content: string, to: number): boolean {
  let at = to;
  while (at < content.length && /\s/.test(content[at])) at++;
  return at === content.length || content.startsWith("---\n", at);
}

/** 手前の語に続けて番号を置くと、番号まで URL・メールのリンクに含まれる */
function endsWithAddress(before: string): boolean {
  let start = before.length;
  while (start > 0 && !/\s/.test(before[start - 1])) start--;
  const word = before.slice(start);
  return word.includes("://") || word.includes("@") || /www\./i.test(word);
}

/** 表示のために、回答の引用に番号を振る */
export function prepareAnswerCitations(raw: string, citations?: AnswerCitations): PreparedAnswer {
  const content = raw.replace(/[\uE000\uE001]/g, "");
  if (!content.includes('[Source: "')) return { text: raw, marks: [], references: [] };
  const spans = (re: RegExp) => [...content.matchAll(re)].map((m) => [m.index, m.index + m[0].length] as const);
  const code = spans(CODE);
  const inCode = (at: number) => code.some(([from, to]) => from <= at && at < to);
  // 引用だけの節は、参考一覧へ移す
  const sections = spans(KNOWLEDGE_SECTION).filter(([from, to]) => !inCode(from) && endsSection(content, to));

  const passages = citations?.passages ?? [];
  const references: CitationReference[] = [];
  const referenceOf = (title: string, own?: string): CitationReference => {
    // 断片の控えがある回答で、この引用だけ断片が分からず、同じ題の別の引用があるときは、同じ資料と決めつけない
    const unsure = !own && passages.some((p) => p.title === title);
    const hit = references.find((r) => (own ? r.ref === own : !r.ref && r.title === title));
    if (hit) return hit;
    const added: CitationReference = { number: references.length + 1, title, ...(own ? { ref: own } : {}), ...(unsure ? { unsure } : {}) };
    references.push(added);
    return added;
  };

  const marks: CitationMarkInfo[] = [];
  const listed: string[] = [];
  let text = "";
  let last = 0;
  let sectionAt = 0;
  let previous = "";
  const dropSections = (until: number) => {
    for (; sectionAt < sections.length && sections[sectionAt][0] < until; sectionAt++) {
      text += `${content.slice(last, sections[sectionAt][0])}\n\n`;
      last = sections[sectionAt][1];
      previous = "";
    }
  };
  [...content.matchAll(SOURCE_MARK)].forEach((m, i) => {
    const title = m[1];
    dropSections(m.index);
    if (m.index < last) {
      listed.push(title);
      return;
    }
    if (inCode(m.index)) return;
    // 題が違えば、控えとの対応がずれている（使わない）
    const index = citations?.marks[i] ?? -1;
    const own = passages[index]?.title === title ? passages[index] : undefined;
    const reference = referenceOf(title, own?.ref);
    const between = content.slice(last, m.index);
    last = m.index + m[0].length;
    // 同じ資料の同じ所を続けて引いたときは、番号を 1 つにする
    const key = `${reference.number}:${own ? index : -1}`;
    if (previous === key && !between.trim()) {
      marks[marks.length - 1].raw += between + m[0];
      return;
    }
    previous = key;
    // 番号は前の文字に付ける。行の頭（箇条書きの記号の後など）と URL の直後では空白を残す
    const kept = trimEndOf(between, /[ \t]/);
    const before = trimEndOf(lineBefore(content, m.index), /\s/);
    const address = endsWithAddress(before);
    const keepSpace = address || /^[\s>|]*(?:[-*+]|\d{1,9}[.)]|#{1,6})?$/.test(before);
    text += keepSpace ? between : kept;
    if (address && kept === between) text += " ";
    // 太字の記号の隣では、幅の無い空白を挟む（cjk-bold.ts と同じ。解析のあとで取り除かれる）
    if (/[*_]$/.test(text.slice(-1))) text += "\uFEFF";
    text += `${START}${marks.length}${END}`;
    if (/^[*_]/.test(content.slice(last, last + 1))) text += "\uFEFF";
    marks.push({
      number: reference.number,
      title,
      ...(own?.ref ? { ref: own.ref } : {}),
      ...(own?.text ? { passage: own } : {}),
      ...(reference.unsure ? { unsure: true as const } : {}),
      line: own ? closestLine(own.text, claimBefore(content, m.index)).index : -1,
      raw: (keepSpace ? "" : between.slice(kept.length)) + m[0],
    });
  });
  dropSections(content.length);
  text += content.slice(last);
  for (const title of listed) {
    if (!references.some((r) => r.title === title)) referenceOf(title);
  }
  return { text: text.trimEnd(), marks, references };
}

/** 文字列を、文字と番号の置き場所に分ける（番号は marks の添字） */
export function splitCitationTokens(text: string): (string | number)[] {
  if (!text.includes(START)) return [text];
  return text.split(MARK_TOKEN).map((part, i) => (i % 2 ? Number(part) : part));
}

/** 番号の置き場所を、元の文字に戻す */
export function restoreCitations(text: string, marks: readonly CitationMarkInfo[]): string {
  if (!text.includes(START)) return text;
  return text.replace(/\uFEFF?\uE000(\d+)\uE001\uFEFF?/g, (_all, n: string) => marks[Number(n)]?.raw ?? "");
}
