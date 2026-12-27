// 綴じた PDF（booklet）のページごとの AI の読みを、素材の読み（ocrText）1 本に並べる・取り出す（純関数）。
// ページの頭に「[p. 12]」だけの行を置く。どのページを読み終えたかも、この行から分かる
// （白紙のページは行だけが残る。読めなかったページには行が無いので、次に押したときに読み直せる）。

import { hasAiReading, type MediaIndexEntry } from "../asset-browser/media-index";

const MARK = /^\[p\. (\d{1,5})\]$/;

/** ページの番号（1 始まり）→ 読んだ文字 */
export type PageReadings = ReadonlyMap<number, string>;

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

/** 1 ページ分の読みを足す（同じページは置き換える）。ページの順に並べ直す */
export function mergePageReading(current: string, page: number, text: string): string {
  const pages = new Map(parsePageReadings(current));
  // 本文に印と同じ形の行があると、ページの区切りと取り違えるので角括弧を外す
  pages.set(page, text.split("\n").map((l) => (MARK.test(l.trim()) ? l.trim().slice(1, -1) : l)).join("\n").trim());
  return [...pages].sort(([a], [b]) => a - b).map(([n, body]) => (body ? `[p. ${n}]\n${body}` : `[p. ${n}]`)).join("\n\n");
}

/** 綴じた PDF の、AI が読んだページ。綴じた PDF でない・まだ読んでいないなら空 */
export function readingsOf(entry: MediaIndexEntry | undefined): PageReadings {
  return entry?.booklet && hasAiReading(entry) ? parsePageReadings(entry.ocrText ?? "") : new Map();
}

/** まだ AI が読んでいないページの番号 */
export function unreadPages(total: number, readings: PageReadings): number[] {
  return Array.from({ length: total }, (_, i) => i + 1).filter((n) => !readings.has(n));
}
