// 区切りテキスト → 表（純関数）
//
// エディタにも DOM にも依存しない。chart-data.ts と同じ方針で、
// 「テキスト → headers/rows」の変換だけをここに閉じ込めて単体テストできるようにする。
//
// 値はすべて文字列のまま返す。数値・日時の解釈はチャート側（chart-data.ts）が
// 既に持っているので、ここで型を推定して壊すことはしない。

import { yieldToEventLoop } from "./large-file";
import type { DelimitedImportOptions, ParsedDelimited } from "./types";

/** 改行コードの違い（CRLF / CR / LF）を吸収して行に割る */
export function splitLines(text: string): string[] {
  // 先頭 BOM はセル値に混ざると見出し名がずれるので落とす
  const body = text.replace(/^﻿/, "");
  return body.split(/\r\n|\r|\n/);
}

/** 引用の開き・閉じの前後にあれば、フィールドの境目とみなす文字 */
const FIELD_SEPARATORS = ",\t;|";
/** 引用が閉じるのを待つ行数の上限。壊れた引用符 1 つで残り全部を飲み込まないため */
const MAX_JOINED_LINES = 300;

/** from 以降で、引用を閉じる単独の " の位置（"" は中の引用符）。無ければ -1 */
function closingQuote(line: string, from: number): number {
  for (let i = line.indexOf('"', from); i !== -1; i = line.indexOf('"', i + 2)) {
    if (line[i + 1] !== '"') return i;
  }
  return -1;
}

/** from 以降に、フィールドの先頭で始まり、この行で閉じない引用があるか */
function opensQuote(line: string, from: number): boolean {
  for (let i = line.indexOf('"', from); i !== -1; i = line.indexOf('"', i + 1)) {
    if (i > 0 && !FIELD_SEPARATORS.includes(line[i - 1])) continue;
    const close = closingQuote(line, i + 1);
    if (close === -1) return true;
    i = close;
  }
  return false;
}

/** start 行で開いた引用が正しく閉じる最後の行。閉じなければ -1 */
function recordEnd(lines: string[], start: number): number {
  const limit = Math.min(lines.length, start + MAX_JOINED_LINES);
  for (let i = start + 1; i < limit; i++) {
    const close = closingQuote(lines[i], 0);
    if (close === -1) continue;
    const next = lines[i][close + 1];
    if (next !== undefined && !FIELD_SEPARATORS.includes(next)) return -1;
    if (!opensQuote(lines[i], close + 1)) return i;
  }
  return -1;
}

/** 物理行をレコードにまとめる。starts は各レコードが始まる物理行（0 起点） */
function joinRecords(lines: string[]): { records: string[]; starts: number[] } {
  const records: string[] = [];
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    starts.push(i);
    const end = opensQuote(lines[i], 0) ? recordEnd(lines, i) : -1;
    if (end === -1) {
      records.push(lines[i]);
    } else {
      records.push(lines.slice(i, end + 1).join("\n"));
      i = end;
    }
  }
  return { records, starts };
}

/** 引用の中の改行でつないだ「レコード」に割る（CSV・Excel のセル内改行のため） */
export function splitRecords(text: string): string[] {
  const lines = splitLines(text);
  return text.includes('"') ? joinRecords(lines).records : lines;
}

/** 新しく取り込む本文の数え方。セル内改行が無ければ undefined（保存する形を変えない） */
export function lineUnitFor(text: string): "record" | undefined {
  if (!text.includes('"')) return undefined;
  const lines = splitLines(text);
  return joinRecords(lines).records.length !== lines.length ? "record" : undefined;
}

/** 末尾の空行を除いた行数 */
export function contentLength(lines: string[]): number {
  let n = lines.length;
  while (n > 0 && lines[n - 1].trim() === "") n--;
  return n;
}

type LineOptions = Pick<DelimitedImportOptions, "lineUnit" | "headerRow" | "endRow" | "delimiter">;

/**
 * 以前の「データ表にする」は、終了行をレコード数で保存しながら物理行で読んでいたため、
 * セル内改行があると末尾の行が消えた。その形にぴったり合うときだけレコードで読み直す
 */
function truncatedRecords(lines: string[], options: LineOptions): string[] | null {
  if (options.headerRow !== 1 || options.delimiter !== "comma") return null;
  if (contentLength(lines) <= options.endRow) return null;
  const { records } = joinRecords(lines);
  return contentLength(records) === options.endRow ? records : null;
}

/** 保存された読み方の headerRow / endRow が指す単位で、本文を行に割る */
export function linesFor(text: string, options: LineOptions): string[] {
  if (options.lineUnit === "record") return splitRecords(text);
  const lines = splitLines(text);
  if (!text.includes('"')) return lines;
  return truncatedRecords(lines, options) ?? lines;
}

/**
 * 物理行で数えた読み方を、レコードで数える形に直す（取り込みの開き直し用）。
 * 本文にセル内改行が無ければ、そのまま返す
 */
export function toRecordOptions<T extends LineOptions>(text: string, options: T): T {
  if (options.lineUnit === "record" || !text.includes('"')) return options;
  const lines = splitLines(text);
  const { records, starts } = joinRecords(lines);
  if (records.length === lines.length) return options;
  if (truncatedRecords(lines, options)) return { ...options, lineUnit: "record" };
  // その物理行を含むレコードの番号（1 起点）
  const recordOf = (row: number) => {
    let n = 0;
    while (n < starts.length && starts[n] <= row - 1) n++;
    return Math.max(1, n);
  };
  return {
    ...options,
    headerRow: recordOf(options.headerRow),
    endRow: recordOf(options.endRow),
    lineUnit: "record",
  };
}

/** その設定で実際に使う区切り文字。custom が空なら null（＝区切らない） */
export function resolveDelimiter(
  options: Pick<DelimitedImportOptions, "delimiter" | "customDelimiter">
): string | null {
  switch (options.delimiter) {
    case "comma":
      return ",";
    case "tab":
      return "\t";
    case "space":
      return " ";
    case "custom": {
      const c = options.customDelimiter ?? "";
      return c.length > 0 ? c[0] : null;
    }
  }
}

/**
 * 1 行を区切り文字で分割する。
 *
 * ダブルクォートは RFC 4180 相当で扱う（`"a,b"` は 1 セル、`""` はエスケープされた `"`）。
 * 装置出力はクォートしないことが多いが、同じ入口で .csv も受けるため素通しにはしない。
 * collapse が真なら連続した区切りを 1 つとみなし、両端の区切りも落とす
 * （空白 3 個で桁を揃えた固定幅出力を空セルだらけにしないため）。
 */
export function splitLine(
  line: string,
  delimiter: string,
  collapse: boolean
): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' && current === "") {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      cells.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current);

  if (!collapse) return cells.map((c) => c.trim());

  // 連続区切り由来の空セルだけを落とす。中身のあるセルの間に挟まる空セルも
  // 「連続した区切り」なので同じ扱いでよい（先頭・末尾のインデントも消える）。
  return cells.map((c) => c.trim()).filter((c) => c !== "");
}

/** その行がその設定で何列になるか（範囲・区切りの自動推定で使う） */
export function countFields(
  line: string,
  delimiter: string,
  collapse: boolean
): number {
  if (line.trim() === "") return 0;
  return splitLine(line, delimiter, collapse).length;
}

/** 列数の最頻値（同数なら多い方）。表の列数をデータ行の実態に合わせるために使う */
function modeWidth(widths: number[]): number {
  const counts = new Map<number, number>();
  for (const w of widths) counts.set(w, (counts.get(w) ?? 0) + 1);
  let best = 0;
  let bestCount = 0;
  for (const [w, c] of counts) {
    if (c > bestCount || (c === bestCount && w > best)) {
      best = w;
      bestCount = c;
    }
  }
  return best;
}

/** 範囲・区切りの解決結果。同期版・非同期版・件数・標本で同じ規則を使うための共通部分 */
type Plan = {
  headerLines: string[];
  footerLines: string[];
  /** 区切りが無い・範囲が不正なときは null（表にならない） */
  body: { delimiter: string; headerIdx: number; endIdx: number } | null;
};

function planParse(lines: string[], options: DelimitedImportOptions): Plan {
  const delimiter = resolveDelimiter(options);
  const headerIdx = Math.max(0, options.headerRow - 1);
  const endIdx = Math.min(lines.length - 1, options.endRow - 1);

  const headerLines = lines.slice(0, headerIdx);
  const footerLines = endIdx + 1 < lines.length ? lines.slice(endIdx + 1) : [];

  if (delimiter === null || headerIdx > endIdx || headerIdx >= lines.length) {
    return { headerLines, footerLines, body: null };
  }
  return { headerLines, footerLines, body: { delimiter, headerIdx, endIdx } };
}

/**
 * 列数を揃えるために足してよい空セルの上限。短い行が多いと、小さい本文からでも
 * 「列数 × 行数」のセルができて固まる。全行が埋まった表は、大きくてもここに当たらない。
 * 大きな本文はもともと行数もセルも多いので、本文の文字数の 10 倍までは許す。
 * 値は、足す量を実測して決めた（2,000 万セルで約 2 秒・約 200 MB。5,000 万セルでは約 440 MB）。
 * 見出しが 60 列で各行が 2 セルの 10 万行（580 万セル）のような、行の後ろを省いた表は通す
 */
export const MAX_PADDED_CELLS = 20_000_000;

/** 足す空セルが多すぎるか。chars は本文の文字数のおおよそ */
export function padsTooMuch(padded: number, chars: number): boolean {
  return padded > MAX_PADDED_CELLS && padded > chars * 10;
}

/** 本文の行の文字数のおおよそ（値の長さ + 区切りと改行） */
function approxChars(rows: string[][]): number {
  let n = 0;
  for (const cells of rows) for (const cell of cells) n += cell.length + 1;
  return n;
}

/** 見出しと生の行を、列数を揃えた結果にする（全変換・標本で共通） */
function assemble(plan: Plan, rawHeaders: string[], rawRows: string[][]): ParsedDelimited {
  const width = Math.max(
    rawHeaders.length,
    modeWidth(rawRows.map((r) => r.length))
  );
  let padded = 0;
  for (const cells of rawRows) padded += Math.max(0, width - cells.length);
  // 超えるときは表にしない（素材の本文は変えない）
  if (padded > MAX_PADDED_CELLS && padsTooMuch(padded, approxChars(rawRows))) return emptyParsed(plan);
  // 列数がすでに合っている行は作り直さない（中身は同じ。数十万行で配列をもう 1 組
  // 作ると、最後の一息で固まり、メモリも倍になる）
  const fit = (cells: string[]) =>
    cells.length === width ? cells : Array.from({ length: width }, (_, c) => cells[c] ?? "");

  return {
    headers: fit(rawHeaders),
    rows: rawRows.map(fit),
    headerLines: plan.headerLines,
    footerLines: plan.footerLines,
  };
}

const emptyParsed = (plan: Plan): ParsedDelimited => ({
  headers: [],
  rows: [],
  headerLines: plan.headerLines,
  footerLines: plan.footerLines,
});

/**
 * 設定に従って本文を表に変換する。
 *
 * 列数は「見出しの列数」と「データ行の列数の最頻値」の大きい方に揃える
 * （足りない側は空セルで埋める）。揃えないと BlockNote のテーブルが行ごとに
 * 列数の違う壊れた表になる。
 *
 * 見出しに合わせて切らないのは、`(hkl)` 列に `(0,0,2)` が入っているような
 * クォート無しの CSV でデータの後半が黙って消えるため。ずれたまま出せば
 * プレビューで気づいて区切り文字を直せるが、消えた値は取り戻せない。
 */
export function parseDelimited(
  text: string,
  options: DelimitedImportOptions
): ParsedDelimited {
  return parseDelimitedLines(linesFor(text, options), options);
}

/** 分割済みの行（linesFor の結果）から変換する版。大きな本文を何度も割り直さないために分けてある */
export function parseDelimitedLines(
  lines: string[],
  options: DelimitedImportOptions
): ParsedDelimited {
  const plan = planParse(lines, options);
  if (!plan.body) return emptyParsed(plan);
  const { delimiter, headerIdx, endIdx } = plan.body;

  const rawHeaders = splitLine(lines[headerIdx], delimiter, options.collapseConsecutive);
  const rawRows: string[][] = [];
  for (let i = headerIdx + 1; i <= endIdx; i++) {
    const line = lines[i];
    // 範囲内の空行はデータではないので落とす（末尾の改行で空行が入りやすい）
    if (line.trim() === "") continue;
    rawRows.push(splitLine(line, delimiter, options.collapseConsecutive));
  }
  return assemble(plan, rawHeaders, rawRows);
}

/** 非同期変換で、時間を見に行く間隔（行数）。performance.now() を毎行呼ばないため */
const ASYNC_CHECK_EVERY = 500;

/**
 * parseDelimitedLines と同じ結果を、描画に順番を譲りながら返す。
 *
 * 数十万行を一息で変換すると、その間アプリが固まる。一定行数ごとに経過時間を見て、
 * sliceMs を超えていたら譲る。結果は同期版と完全に同じ。
 *
 * shouldStop を渡すと、譲るたびに見て、true なら結果を返さず（null）抜ける。
 * 設定を変えた・ダイアログを閉じたなど、結果がもう要らない読み込みを途中で止めるため
 */
export async function parseDelimitedLinesAsync(
  lines: string[],
  options: DelimitedImportOptions,
  opts?: { sliceMs?: number }
): Promise<ParsedDelimited>;
export async function parseDelimitedLinesAsync(
  lines: string[],
  options: DelimitedImportOptions,
  opts: { sliceMs?: number; shouldStop: () => boolean }
): Promise<ParsedDelimited | null>;
export async function parseDelimitedLinesAsync(
  lines: string[],
  options: DelimitedImportOptions,
  opts?: { sliceMs?: number; shouldStop?: () => boolean }
): Promise<ParsedDelimited | null> {
  const sliceMs = opts?.sliceMs ?? 24;
  const plan = planParse(lines, options);
  if (!plan.body) return emptyParsed(plan);
  const { delimiter, headerIdx, endIdx } = plan.body;

  const rawHeaders = splitLine(lines[headerIdx], delimiter, options.collapseConsecutive);
  const rawRows: string[][] = [];
  let sliceStart = performance.now();
  for (let i = headerIdx + 1; i <= endIdx; i++) {
    const line = lines[i];
    if (line.trim() !== "") {
      rawRows.push(splitLine(line, delimiter, options.collapseConsecutive));
    }
    if ((i - headerIdx) % ASYNC_CHECK_EVERY === 0 && performance.now() - sliceStart > sliceMs) {
      await yieldToEventLoop();
      if (opts?.shouldStop?.()) return null;
      sliceStart = performance.now();
    }
  }
  return assemble(plan, rawHeaders, rawRows);
}

/**
 * 範囲内（見出し行の次〜終了行）の空でない行の数。セルには割らない。
 * parseDelimitedLines(...).rows.length と必ず一致する。区切りが無い・範囲が不正なら 0
 */
export function countDataRows(lines: string[], options: DelimitedImportOptions): number {
  const plan = planParse(lines, options);
  if (!plan.body) return 0;
  const { headerIdx, endIdx } = plan.body;
  let count = 0;
  for (let i = headerIdx + 1; i <= endIdx; i++) {
    if (lines[i].trim() !== "") count++;
  }
  return count;
}

/**
 * 範囲の先頭から maxRows 行だけ変換する（大きなファイルのプレビュー用）。
 * 列数はその標本から決める。headerLines / footerLines は全体の変換と同じ
 * （範囲の外の行なので、標本でも欠けない）。
 */
export function parseDelimitedSample(
  lines: string[],
  options: DelimitedImportOptions,
  maxRows: number
): ParsedDelimited {
  const plan = planParse(lines, options);
  if (!plan.body) return emptyParsed(plan);
  const { delimiter, headerIdx, endIdx } = plan.body;

  const rawHeaders = splitLine(lines[headerIdx], delimiter, options.collapseConsecutive);
  const rawRows: string[][] = [];
  for (let i = headerIdx + 1; i <= endIdx && rawRows.length < maxRows; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    rawRows.push(splitLine(line, delimiter, options.collapseConsecutive));
  }
  return assemble(plan, rawHeaders, rawRows);
}
