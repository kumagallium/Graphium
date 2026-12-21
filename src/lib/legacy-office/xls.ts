// Excel 5.0/95・97-2003（.xls）のセルの文字を取り出す（MS-XLS、BIFF5 / BIFF8）
//
// "Workbook"（95 以前は "Book"）ストリームに、種類・長さ・中身の並んだ記録が続く。
// 97 以降の文字列は、ブック全体で 1 つの共有の表（SST）に入り、UTF-16 か、その下位バイトだけ。
// 95 までの文字列は、ブックのコードページ（日本語なら 932）のバイト列。
//
// 数式は計算済みの値を使う。日付は .xlsx の取り込みと同じく通し番号のまま出す
// （表示形式を読み違えると、数値の意味を壊すため）。ふりがなは本文ではないので読まない。

import type { CompoundFile } from "./cfb";
import { dataView, decodeLowBytes, decoderForCodepage, decodeUtf16, joinLines, tidyText } from "./binary";
import { LegacyOfficeError } from "./error";

const REC = {
  formula: 0x0006,
  eof: 0x000a,
  filepass: 0x002f,
  continue: 0x003c,
  codepage: 0x0042,
  boundsheet: 0x0085,
  mulrk: 0x00bd,
  rstring: 0x00d6,
  sst: 0x00fc,
  labelsst: 0x00fd,
  txo: 0x01b6,
  number: 0x0203,
  label: 0x0204,
  boolerr: 0x0205,
  string: 0x0207,
  rk: 0x027e,
  bof: 0x0809,
} as const;

/** 読む種類。書式など、ほかの記録は中身を見ずに飛ばす */
const WANTED = new Set<number>(Object.values(REC));

const BIFF8 = 0x0600;
const BIFF5 = 0x0500;

type Cell = { col: number; text: string };
type Sheet = { name: string; rows: Map<number, Cell[]>; notes: string[] };

/** シートの数の上限と、1 つの文字列が続いてよい記録（CONTINUE）の数の上限 */
const MAX_SHEETS = 4096;
const MAX_SEGMENTS = 100_000;
/** 壊れた記録がこれだけあったら、残りは読まない（何百万個も並べた細工で止まらないように） */
const MAX_BROKEN = 1000;

export type XlsTextOptions = {
  maxChars: number;
  /**
   * 文字のセルが 1 つも無い行（測定値だけの行）を省く。検索の索引に使う。
   * 数値の並びは言葉で探すものではなく、大きな測定データを載せると索引が膨らむため
   */
  textRowsOnly?: boolean;
};

export function readXlsText(file: CompoundFile, options: XlsTextOptions): string {
  const stream = file.stream("Workbook") ?? file.stream("Book");
  if (!stream) throw new LegacyOfficeError("corrupt");
  const view = dataView(stream);
  if (stream.length < 8 || view.getUint16(0, true) !== REC.bof) throw new LegacyOfficeError("unsupported-version");
  const version = view.getUint16(4, true);
  if (version !== BIFF8 && version !== BIFF5) throw new LegacyOfficeError("unsupported-version");

  const book: Book = { stream, view, biff8: version === BIFF8, shared: [], sheets: new Map(), chars: options.maxChars };
  if (options.textRowsOnly) {
    // 先に文字だけを集め、2 回目で、文字のあった行の数値を足す。
    // 数値だけの行を一度もためないので、何百万セルの測定データでもメモリを使わない
    scan(book, "text");
    scan(book, "numbers-beside-text");
  } else scan(book, "all");

  const text = [...book.sheets.values()]
    .map(sheetText)
    .filter((t) => t.length > 0)
    .join("\n\n");
  return tidyText(text.slice(0, options.maxChars));
}

type Book = {
  stream: Uint8Array;
  view: DataView;
  biff8: boolean;
  /** 共有の文字列の表 */
  shared: string[];
  /** シートの始まる位置 → 読んだ中身。文字か数値が 1 つでもあったシートだけが入る */
  sheets: Map<number, Sheet>;
  /** あと何文字まで取り出すか */
  chars: number;
};

/** 記録を頭から順に見て、セルを集める。記録は配列にためない（空の記録だけで 1,000 万個入るファイルを作れる） */
function scan(book: Book, mode: "all" | "text" | "numbers-beside-text"): void {
  const { stream, view, biff8 } = book;
  let ansi = decoderForCodepage(1252);
  const sheetNames = new Map<number, string>();
  let sheetAt: number | null = null;
  let depth = 0;
  /** 直前の数式の結果が文字列のとき、続く STRING 記録を入れるセル */
  let pendingString: { row: number; col: number } | null = null;

  const currentSheet = (): Sheet | null => {
    if (sheetAt === null) return null;
    let sheet = book.sheets.get(sheetAt);
    if (!sheet) book.sheets.set(sheetAt, (sheet = { name: sheetNames.get(sheetAt) ?? "", rows: new Map(), notes: [] }));
    return sheet;
  };
  const put = (row: number, col: number, text: string, isText: boolean) => {
    // 置かれているだけの空のセルは捨てる
    if (sheetAt === null || !text.trim()) return;
    if (mode === "text" ? !isText : mode === "numbers-beside-text" && (isText || !book.sheets.get(sheetAt)?.rows.has(row))) return;
    const { rows } = currentSheet()!;
    let cells = rows.get(row);
    if (!cells) rows.set(row, (cells = []));
    cells.push({ col, text: joinLines(text) });
    book.chars -= text.length + 1;
  };

  // いま見ている記録の、始まり・中身の始まり・中身の長さ・次の記録の位置。
  // 下の小さな関数を記録ごとに作り直さないよう、ループの外に置く
  let at = 0;
  let p = 0;
  let length = 0;
  let next = 0;
  let broken = 0;
  let sharedRead = false;
  /** 長さ（2 バイト）から始まる文字列 */
  const stringAt = (offset: number): string => {
    if (biff8) return new SegmentReader(segmentsFrom(book, at), offset - p).string();
    const start = offset + 2;
    return ansi.decode(stream.subarray(start, Math.min(next, start + view.getUint16(offset, true))));
  };
  const row = () => view.getUint16(p, true);
  const col = () => view.getUint16(p + 2, true);
  /** 記録の長さが足りないものは読まない（次の記録の中身を数値として拾わないため） */
  const has = (bytes: number) => length >= bytes;
  /** この行の数値を使うか。使わない行では、数値を文字に直す手間もかけない */
  const wantsNumbers = () =>
    mode === "all" || (mode === "numbers-beside-text" && sheetAt !== null && book.sheets.get(sheetAt)?.rows.has(row()) === true);

  while (at + 4 <= stream.length && book.chars > 0 && broken < MAX_BROKEN) {
    const type = view.getUint16(at, true);
    length = view.getUint16(at + 2, true);
    p = at + 4;
    next = p + length;
    // 末尾の余り（0 で埋まっている）と、途中で切れた記録で止まる
    if ((type === 0 && length === 0) || next > stream.length) break;
    if (!WANTED.has(type)) {
      at = next;
      continue;
    }

    try {
      switch (type) {
        case REC.bof:
          depth++;
          // シートの中のグラフも BOF で始まる。シートとして数えるのはいちばん外側だけ
          if (depth === 1) sheetAt = sheetNames.has(at) ? at : null;
          break;
        case REC.eof:
          depth = Math.max(0, depth - 1);
          break;
        case REC.filepass:
          throw new LegacyOfficeError("encrypted");
        case REC.codepage: {
          const cp = view.getUint16(p, true);
          ansi = decoderForCodepage(cp === 0x8000 ? 10000 : cp === 0x8001 ? 1252 : cp);
          break;
        }
        case REC.boundsheet: {
          if (!has(8) || sheetNames.size >= MAX_SHEETS) break;
          const chars = stream[p + 6];
          const name = biff8
            ? stream[p + 7] & 1
              ? decodeUtf16(stream.subarray(p + 8, Math.min(next, p + 8 + chars * 2)))
              : decodeLowBytes(stream.subarray(p + 8, Math.min(next, p + 8 + chars)))
            : ansi.decode(stream.subarray(p + 7, Math.min(next, p + 7 + chars)));
          sheetNames.set(view.getUint32(p, true), name);
          break;
        }
        case REC.sst:
          // ブックに 1 つだけ
          if (mode === "numbers-beside-text" || sharedRead || !has(8)) break;
          sharedRead = true;
          book.shared = readSharedStrings(segmentsFrom(book, at), book.chars);
          break;
        case REC.labelsst:
          if (has(10)) put(row(), col(), book.shared[view.getUint32(p + 6, true)] ?? "", true);
          break;
        case REC.label:
        case REC.rstring:
          if (has(8) && mode !== "numbers-beside-text") put(row(), col(), stringAt(p + 6), true);
          break;
        case REC.number:
          if (has(14) && wantsNumbers()) put(row(), col(), numberText(view.getFloat64(p + 6, true)), false);
          break;
        case REC.rk:
          if (has(10) && wantsNumbers()) put(row(), col(), numberText(rkValue(view.getUint32(p + 6, true))), false);
          break;
        case REC.mulrk:
          if (!has(6) || !wantsNumbers()) break;
          for (let k = 0; 4 + k * 6 + 6 <= length - 2; k++) {
            put(row(), col() + k, numberText(rkValue(view.getUint32(p + 4 + k * 6 + 2, true))), false);
          }
          break;
        case REC.formula:
          if (!has(14)) break;
          pendingString = null;
          if (view.getUint16(p + 12, true) !== 0xffff) {
            if (wantsNumbers()) put(row(), col(), numberText(view.getFloat64(p + 6, true)), false);
          } else if (stream[p + 6] === 0) pendingString = { row: row(), col: col() };
          else if (stream[p + 6] === 1) put(row(), col(), stream[p + 8] ? "TRUE" : "FALSE", false);
          break;
        case REC.string:
          if (pendingString && has(2) && mode !== "numbers-beside-text") put(pendingString.row, pendingString.col, stringAt(p), true);
          pendingString = null;
          break;
        case REC.boolerr:
          if (has(8) && stream[p + 7] === 0) put(row(), col(), stream[p + 6] ? "TRUE" : "FALSE", false);
          break;
        case REC.txo: {
          // テキストボックスとコメントの文字。長さは TXO に、文字は続く CONTINUE に入る
          const chars = biff8 && has(12) && mode !== "numbers-beside-text" ? view.getUint16(p + 10, true) : 0;
          if (sheetAt === null || chars === 0) break;
          const text = new SegmentReader(segmentsFrom(book, at), length).chars(chars).trim();
          if (text) currentSheet()!.notes.push(text);
          book.chars -= text.length + 1;
          break;
        }
      }
    } catch (err) {
      // 1 つの記録が壊れていても、読めたところまでを返す
      if (!(err instanceof RangeError)) throw err;
      broken++;
    }
    at = next;
  }
}

/** at の記録と、続く CONTINUE 記録の中身（長い中身は 8 KB ごとに分かれている） */
function segmentsFrom({ stream, view }: Book, at: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  do {
    const end = at + 4 + view.getUint16(at + 2, true);
    if (end > stream.length) break;
    // 先頭の記録は、空でも位置の基準になるので入れる
    if (out.length === 0 || end > at + 4) out.push(stream.subarray(at + 4, end));
    at = end;
  } while (at + 4 <= stream.length && view.getUint16(at, true) === REC.continue && out.length < MAX_SEGMENTS);
  return out;
}

function sheetText(sheet: Sheet): string {
  const lines: string[] = [];
  for (const [, cells] of [...sheet.rows].sort((a, b) => a[0] - b[0])) {
    lines.push(cells.sort((a, b) => a.col - b.col).map((c) => c.text).join("\t"));
  }
  const body = [...lines, ...sheet.notes].join("\n");
  return body ? `--- ${sheet.name} ---\n${body}` : "";
}

/** 数値を Excel と同じ 15 桁までの表記にする（0.1 + 0.2 の端数を出さない） */
function numberText(n: number): string {
  return Number.isFinite(n) ? String(Number(n.toPrecision(15))) : "";
}

/** RK 形式（30 ビットに詰めた数値）を戻す */
function rkValue(rk: number): number {
  let n: number;
  if (rk & 2) n = (rk | 0) >> 2;
  else {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setUint32(4, (rk & 0xfffffffc) >>> 0, true);
    n = buf.getFloat64(0, true);
  }
  return rk & 1 ? n / 100 : n;
}

function readSharedStrings(segments: Uint8Array[], maxChars: number): string[] {
  const reader = new SegmentReader(segments, 8);
  const count = dataView(segments[0]).getUint32(4, true);
  const out: string[] = [];
  let total = 0;
  try {
    while (out.length < count && total < maxChars) {
      const s = reader.string();
      total += s.length + 1;
      // 空白だけの長い文字列を大量のセルが指していても、セルごとに調べ直さずに済むよう、ここで空にする
      out.push(s.trim() ? s : "");
    }
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
  }
  return out;
}

/**
 * CONTINUE 記録をまたいで文字列を読む。
 * 文字の途中で記録が変わると、次の記録の先頭に「UTF-16 か、下位バイトだけか」の印が付き直す
 */
class SegmentReader {
  private index = 0;

  constructor(
    private readonly segments: Uint8Array[],
    private at: number,
  ) {}

  private advance(): void {
    while (this.at >= (this.segments[this.index]?.length ?? Infinity)) {
      this.at -= this.segments[this.index].length;
      this.index++;
    }
    if (this.index >= this.segments.length) throw new RangeError("out of segments");
  }

  private byte(): number {
    this.advance();
    return this.segments[this.index][this.at++];
  }

  private uint(bytes: number): number {
    let n = 0;
    for (let i = 0; i < bytes; i++) n += this.byte() * 2 ** (8 * i);
    return n;
  }

  /** 長さ（2 バイト）から始まる文字列。後ろに付く書式とふりがなは読み飛ばす */
  string(): string {
    const length = this.uint(2);
    const flags = this.byte();
    const runs = flags & 0x08 ? this.uint(2) : 0;
    const extra = flags & 0x04 ? this.uint(4) : 0;
    const text = this.characters(length, (flags & 1) !== 0);
    this.at += runs * 4 + extra;
    return text;
  }

  /** 印（1 バイト）から始まる文字の並び */
  chars(length: number): string {
    return this.characters(length, (this.byte() & 1) !== 0);
  }

  private characters(length: number, wide: boolean): string {
    let out = "";
    let left = length;
    while (left > 0) {
      const segment = this.segments[this.index];
      if (this.at >= segment.length) {
        this.advance();
        wide = (this.byte() & 1) !== 0;
        continue;
      }
      const width = wide ? 2 : 1;
      const take = Math.min(left, Math.floor((segment.length - this.at) / width));
      // UTF-16 の 1 文字の途中で記録が切れることは無い。切れていたら壊れている
      if (take === 0) throw new RangeError("split character");
      const raw = segment.subarray(this.at, this.at + take * width);
      out += wide ? decodeUtf16(raw) : decodeLowBytes(raw);
      this.at += take * width;
      left -= take;
    }
    return out;
  }
}
