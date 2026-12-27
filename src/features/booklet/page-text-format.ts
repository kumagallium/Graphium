// 綴じた PDF のページごとの文字の、保存の形（純関数だけ。アプリと MCP の両方が読む）。
//
// 正本は素材ごとの別ファイル（appData の `page-text-<fileId>`）。ページ数に上限は無い。
// 素材の索引の ocrText には、上限（MAX_OCR_TEXT_CHARS）に入る分だけ写しを置く。
// 写しは、別ファイルを知らない前の版と、素材の一覧で探すときのため。
// 1 本の文字にするときは、ページの頭に「[p. 12]」だけの行を置く。白紙のページは行だけが残る。

import { cutAt, MAX_OCR_TEXT_CHARS } from "../../lib/ocr-text";

const MARK = /^\[p\. (\d{1,5})\]$/;

/** ページの番号（1 始まり）→ 文字。空文字は、読んだが文字の無かったページ */
export type PageReadings = ReadonlyMap<number, string>;

export type PageText = { text: string; by?: string };
export type PageTexts = ReadonlyMap<number, PageText>;
export type PageTextFile = { version: 1; pages: Record<string, PageText> };

export const pageTextKey = (fileId: string) => `page-text-${fileId}`;

/** 1 本の文字を、ページごとに分ける */
export function parsePageReadings(text: string): PageReadings {
  const out = new Map<number, string>();
  let page = 0;
  let lines: string[] = [];
  const flush = () => { if (page > 0) out.set(page, lines.join("\n").trim()); };
  for (const line of text.split("\n")) {
    const m = MARK.exec(line.trim());
    if (!m) { lines.push(line); continue; }
    flush();
    page = Number(m[1]);
    lines = [];
  }
  flush();
  return out;
}

/** 本文に印と同じ形の行があると、ページの区切りと取り違えるので角括弧を外す */
export function cleanPageText(text: string): string {
  return text.split("\n").map((l) => (MARK.test(l.trim()) ? l.trim().slice(1, -1) : l)).join("\n").trim();
}

/** ページの順に 1 本につなぐ。max を渡すと、ページの切れ目で止める（後ろのページは入らない） */
export function joinPageTexts(pages: PageTexts, max = Infinity): string {
  let out = "";
  for (const [n, { text }] of [...pages].sort(([a], [b]) => a - b)) {
    const next = `${out ? `${out}\n\n` : ""}[p. ${n}]${text ? `\n${text}` : ""}`;
    if (next.length > max) return out || cutAt(next, max);
    out = next;
  }
  return out;
}

/** 索引に置く写し */
export const indexCopyOf = (pages: PageTexts): string => joinPageTexts(pages, MAX_OCR_TEXT_CHARS);

/** 別ファイルの中身を読む。無ければ空。知らない版・形の違うものは null（上書きしてはいけない） */
export function parsePageTextFile(raw: unknown): Map<number, PageText> | null {
  if (raw === null || raw === undefined) return new Map();
  const file = raw as Partial<PageTextFile>;
  if (typeof raw !== "object" || file.version !== 1 || typeof file.pages !== "object" || !file.pages) return null;
  const out = new Map<number, PageText>();
  for (const [key, value] of Object.entries(file.pages)) {
    if (!/^[1-9]\d{0,4}$/.test(key) || typeof value?.text !== "string") continue;
    out.set(Number(key), {
      text: cutAt(value.text, MAX_OCR_TEXT_CHARS),
      ...(typeof value.by === "string" && value.by ? { by: value.by.slice(0, 200) } : {}),
    });
  }
  return out;
}

export function toPageTextFile(pages: PageTexts): PageTextFile {
  return { version: 1, pages: Object.fromEntries([...pages].sort(([a], [b]) => a - b).map(([n, p]) => [String(n), p])) };
}

type Entry = { booklet?: unknown; ocrText?: unknown; ocrTextBy?: unknown };

/** 索引の写しにあるページ。綴じた PDF でない・AI の読みでないなら空 */
export function pageTextsInIndex(entry: Entry | undefined): Map<number, PageText> {
  const by = typeof entry?.ocrTextBy === "string" ? entry.ocrTextBy.trim().slice(0, 200) : "";
  if (!entry?.booklet || !by || typeof entry.ocrText !== "string") return new Map();
  return new Map([...parsePageReadings(entry.ocrText)].map(([n, text]) => [n, { text, by }]));
}

/** 別ファイルを正として、無いページだけ索引の写しで埋める（別ファイルができる前に読んだ PDF など） */
export function mergePageTexts(file: PageTexts, entry: Entry | undefined): Map<number, PageText> {
  return new Map([...pageTextsInIndex(entry), ...file]);
}
