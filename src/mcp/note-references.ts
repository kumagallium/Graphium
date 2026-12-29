// AI が書くノート・改訂案の参考文献を、本文の [1] と末尾の一覧にする。
//
// 出典は、Graphium の中のノート（id）・外のページ（url）・題だけ（紙の資料など）の 3 とおり。
// 本文の番号は AI に数えさせず、`[[cite:N]]`（N は citations の並び順。1 から）を番号に置き換える。

import { randomUUID } from "node:crypto";
import { foldTitleSpaces } from "../lib/blank-text";
import type { BlockLink } from "../lib/block-link-types";
import { isReferencesHeading, referenceRowNumber, REFERENCES_HEADING } from "../lib/note-references";
import { sanitizeOfferText } from "../features/material-offer/offer-file";
import { makeProps, type Block } from "./markdown-to-blocks";
import { canonicalIdResolver, readNote } from "./vault";

/** 引いた資料。id・url・title のどれか 1 つは要る */
export type CitationInput = {
  /** Graphium のノート・ページの id */
  id?: string;
  /** 外のページのアドレス（http / https） */
  url?: string;
  title?: string;
};

export type Reference = {
  label: string;
  /** 実在するノート・ページの id（@リンクにする） */
  noteId?: string;
  url?: string;
};

export class CitationError extends Error {}

/** 出典を読む。実在しない id は落とさず、文字のまま残す */
export function resolveReferences(
  citations: readonly CitationInput[] | undefined,
  root: string,
  /** ノートは、渡された題でなく今の題で書く（リンクの記録を持てない改訂案で、題から行き先を引けるように） */
  { useNoteTitle = false }: { useNoteTitle?: boolean } = {},
): Reference[] {
  if (!citations?.length) return [];
  const canonical = canonicalIdResolver(root);
  return citations.map((given, i) => {
    // 一覧に出す文字は、題でも id・アドレスでも、制御文字と書字方向の文字を落とす
    const clean = (s: string) => foldTitleSpaces(sanitizeOfferText(foldTitleSpaces(s)));
    const title = clean(given.title ?? "");
    const givenUrl = given.url?.trim() ?? "";
    const url = givenUrl ? webUrl(givenUrl) : "";
    if (url === null) throw new CitationError(`citations[${i}]: url は http / https だけです`);
    const givenId = given.id?.trim() ?? "";
    const id = givenId ? canonical(givenId) || givenId : "";
    const note = id ? readNote(id, root) : null;
    const label = (useNoteTitle && note?.title) || title || clean(note?.title || givenUrl || id);
    if (!label) throw new CitationError(`citations[${i}]: id・url・title のどれかを渡してください`);
    return { label, ...(note ? { noteId: id } : url ? { url } : {}) };
  });
}

/** http / https のアドレスを正規の形にする（見えない文字は % の形になる）。ほかは null */
function webUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) && !/\s/.test(url) ? parsed.href : null;
  } catch {
    return null;
  }
}

/** 番号の置き場所の目印（私用領域の文字）。Markdown の記法と混ざらない */
const MARK_OPEN = "\uE0F0";
const MARK_CLOSE = "\uE0F1";

/**
 * `[[cite:N]]` を、Markdown の変換を通る目印にする。numbers[i] は citations[i] の番号。
 * 先に `[1]` と書くと、直後に半角の括弧があるときにリンク（`[1](…)`）として読まれて文字が消えるので、
 * 変換のあとに finishCiteMarks で番号の文字にする。コードの中はそのまま残す
 */
export function markCites(markdown: string, numbers: readonly number[]): string {
  return markdown
    .replace(/[\uE0F0\uE0F1]/g, "")
    .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|\[\[cite: *(\d+) *\]\]/g, (mark, n?: string) => {
      if (n === undefined) return mark;
      const number = numbers[Number(n) - 1];
      if (number === undefined) throw new CitationError(`${mark}: citations に ${n} 番目の資料がありません`);
      return `${MARK_OPEN}${number}${MARK_CLOSE}`;
    });
}

/** 目印を番号の文字（[1]）にする */
export function finishCiteMarks<T>(value: T): T {
  if (typeof value === "string") return value.replace(/\uE0F0(\d+)\uE0F1/g, "[$1]") as T;
  if (Array.isArray(value)) return value.map(finishCiteMarks) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, finishCiteMarks(v)])) as T;
  }
  return value;
}

const plain = (text: string) => ({ type: "text", text, styles: {} });

export function referencesHeadingBlock(): Block {
  return { id: randomUUID(), type: "heading", props: makeProps({ level: 2 }), content: [plain(REFERENCES_HEADING)], children: [] } as Block;
}

/** 一覧の 1 行（「[1] @題」「[2] 題（リンク）」「[3] 題」） */
export function referenceRow(number: number, ref: Reference): { block: Block; link?: BlockLink } {
  const id = randomUUID();
  const label = ref.noteId
    ? { type: "text", text: `@${ref.label}`, styles: { textColor: "blue" } }
    : ref.url
      ? { type: "link", href: ref.url, content: [plain(ref.label)] }
      : plain(ref.label);
  const block = { id, type: "paragraph", props: makeProps(), content: [plain(`[${number}] `), label], children: [] } as Block;
  if (!ref.noteId) return { block };
  return {
    block,
    link: {
      id: randomUUID(),
      sourceBlockId: id,
      targetBlockId: "",
      targetNoteId: ref.noteId,
      type: "reference",
      layer: "knowledge",
      createdBy: "ai",
    },
  };
}

type AnyBlock = Record<string, any>;

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c: any) => (c?.type === "link" ? textOf(c.content) : typeof c?.text === "string" ? c.text : "")).join("");
}

/** 参考文献の節（最後のもの）。heading は見出しの位置、end は節の次のブロックの位置 */
export function findReferenceSection(blocks: readonly Block[]): { heading: number; end: number } | null {
  const list = blocks as readonly AnyBlock[];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.type !== "heading" || !isReferencesHeading(textOf(list[i].content))) continue;
    const level = Number(list[i].props?.level) || 1;
    let end = i + 1;
    while (end < list.length && !(list[end]?.type === "heading" && (Number(list[end].props?.level) || 1) <= level)) end += 1;
    return { heading: i, end };
  }
  return null;
}

/** 一覧と本文で使っている番号の最大。参考文献の節が無いノートの [3] は番号とみなさない（0 を返す） */
export function lastReferenceNumber(blocks: readonly Block[]): number {
  if (!findReferenceSection(blocks)) return 0;
  let last = 0;
  const walk = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    const v = value as AnyBlock;
    if (v.type === "text" && typeof v.text === "string" && !v.styles?.code) {
      for (const m of v.text.matchAll(/\[(\d{1,3})\]/g)) last = Math.max(last, Number(m[1]));
    }
    walk(v.content);
    walk(v.rows);
    walk(v.cells);
    walk(v.children);
  };
  walk(blocks);
  return last;
}

export type NumberingContext = {
  /** この直しで書き換える・消すブロックの id（その行の番号は使い回さない） */
  touched?: ReadonlySet<string>;
  /** 一覧の行の id → 指しているノートの id（リンクの記録） */
  rowNotes?: ReadonlyMap<string, string>;
  /** ほかに使われている番号の最大（同じノートの、取り込みを待っている案） */
  after?: number;
};

/** 既にある番号に続けて番号を振る。一覧に同じ資料があれば、その番号を使う */
export function numberReferences(
  blocks: readonly Block[],
  refs: readonly Reference[],
  { touched, rowNotes, after = 0 }: NumberingContext = {},
): { numbers: number[]; added: { number: number; ref: Reference }[] } {
  const known = new Map<string, number>();
  const section = findReferenceSection(blocks);
  if (section) {
    for (const row of blocks.slice(section.heading + 1, section.end) as AnyBlock[]) {
      const text = textOf(row?.content);
      const number = referenceRowNumber(text);
      if (number === null || touched?.has(row.id)) continue;
      const title = text.replace(/^\s*\[\d+\]\s*/, "").trim();
      const link = Array.isArray(row.content) ? row.content.find((c: any) => c?.type === "link") : undefined;
      const noteId = rowNotes?.get(row.id);
      const key = noteId
        ? `id:${noteId}`
        : link
          ? `url:${webUrl(String(link.href)) ?? link.href}`
          : title.startsWith("@") ? `note:${title.slice(1)}` : `text:${title}`;
      if (!known.has(key)) known.set(key, number);
    }
  }
  // 行を消したあとの本文に残った番号とも重ねない
  let last = Math.max(after, lastReferenceNumber(blocks));
  const added: { number: number; ref: Reference }[] = [];
  const numbers = refs.map((ref) => {
    const key = ref.noteId ? `id:${ref.noteId}` : ref.url ? `url:${ref.url}` : `text:${ref.label}`;
    // リンクの記録が無い行（改訂案で足した行）は、題で同じノートとみなす
    const hit = known.get(key) ?? (ref.noteId ? known.get(`note:${ref.label}`) : undefined);
    if (hit !== undefined) return hit;
    last += 1;
    known.set(key, last);
    added.push({ number: last, ref });
    return last;
  });
  return { numbers, added };
}

/** 一覧に行を足す位置: 番号のある最後の行の後ろ。無ければ節の終わり（末尾の空の段落の前） */
export function referenceRowPosition(blocks: readonly Block[], section: { heading: number; end: number }): number {
  const list = blocks as readonly AnyBlock[];
  for (let i = section.end - 1; i > section.heading; i -= 1) {
    if (referenceRowNumber(textOf(list[i]?.content)) !== null) return i + 1;
  }
  let at = section.end;
  while (at > section.heading + 1 && list[at - 1]?.type === "paragraph" && !list[at - 1].children?.length && !textOf(list[at - 1].content).trim()) at -= 1;
  return at;
}
