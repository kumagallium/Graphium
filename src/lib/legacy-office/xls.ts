// Excel 5.0/95・97-2003（.xls）のセルの文字を取り出す（MS-XLS、BIFF5 / BIFF8）
//
// "Workbook"（95 以前は "Book"）ストリームに、種類・長さ・中身の並んだ記録が続く。
// 97 以降の文字列は、ブック全体で 1 つの共有の表（SST）に入り、UTF-16 か、その下位バイトだけ。
// 95 までの文字列は、ブックのコードページ（日本語なら 932）のバイト列。
//
// 数式は計算済みの値を使う。日付は .xlsx の取り込みと同じく通し番号のまま出す
// （表示形式を読み違えると、数値の意味を壊すため）。ふりがなは本文ではないので読まない。

import type { CompoundFile } from "./cfb";
import { dataView, decodeLowBytes, decoderForCodepage, decodeUtf16, tidyText } from "./binary";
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

const BIFF8 = 0x0600;
const BIFF5 = 0x0500;

type Rec = { type: number; at: number; data: Uint8Array };

type Sheet = { name: string; rows: Map<number, { col: number; text: string; isText: boolean }[]>; notes: string[] };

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

  const records = readRecords(stream);
  const first = records[0];
  if (!first || first.type !== REC.bof || first.data.length < 2) throw new LegacyOfficeError("unsupported-version");
  const version = dataView(first.data).getUint16(0, true);
  if (version !== BIFF8 && version !== BIFF5) throw new LegacyOfficeError("unsupported-version");
  const biff8 = version === BIFF8;

  let ansi = decoderForCodepage(1252);
  let shared: string[] = [];
  const sheetNames = new Map<number, string>();
  const sheets: Sheet[] = [];
  let sheet: Sheet | null = null;
  let depth = 0;
  let total = 0;
  /** 直前の数式の結果が文字列のとき、続く STRING 記録を入れるセル */
  let pendingString: { row: number; col: number } | null = null;

  const put = (row: number, col: number, text: string, isText: boolean) => {
    // 置かれているだけの空のセルは捨てる
    if (!sheet || !text.trim()) return;
    total += text.length + 1;
    let cells = sheet.rows.get(row);
    if (!cells) sheet.rows.set(row, (cells = []));
    cells.push({ col, text: text.replace(/\s*[\r\n]+\s*/g, " "), isText });
  };

  for (let i = 0; i < records.length && total < options.maxChars; i++) {
    const { type, at, data } = records[i];
    const view = dataView(data);
    /** この記録と、続く CONTINUE 記録（長い中身は 8 KB ごとに分かれている） */
    const segments = (): Uint8Array[] => {
      const out = [data];
      for (let j = i + 1; records[j]?.type === REC.continue; j++) out.push(records[j].data);
      return out;
    };
    /** BIFF8 / BIFF5 の「長さ 2 バイト＋文字」。offset は長さの位置 */
    const stringAt = (offset: number): string => {
      if (biff8) return new SegmentReader(segments(), offset).string();
      const length = view.getUint16(offset, true);
      return ansi.decode(data.subarray(offset + 2, offset + 2 + length));
    };

    try {
      switch (type) {
        case REC.bof:
          depth++;
          // シートの中のグラフも BOF で始まる。シートとして数えるのはいちばん外側だけ
          if (depth === 1) {
            const name = sheetNames.get(at);
            sheet = name === undefined ? null : { name, rows: new Map(), notes: [] };
            if (sheet) sheets.push(sheet);
          }
          break;
        case REC.eof:
          depth = Math.max(0, depth - 1);
          break;
        case REC.filepass:
          throw new LegacyOfficeError("encrypted");
        case REC.codepage: {
          const cp = view.getUint16(0, true);
          ansi = decoderForCodepage(cp === 0x8000 ? 10000 : cp === 0x8001 ? 1252 : cp);
          break;
        }
        case REC.boundsheet: {
          const length = data[6];
          const name = biff8
            ? data[7] & 1
              ? decodeUtf16(data.subarray(8, 8 + length * 2))
              : decodeLowBytes(data.subarray(8, 8 + length))
            : ansi.decode(data.subarray(7, 7 + length));
          sheetNames.set(view.getUint32(0, true), name);
          break;
        }
        case REC.sst:
          shared = readSharedStrings(segments(), options.maxChars);
          break;
        case REC.labelsst:
          put(view.getUint16(0, true), view.getUint16(2, true), shared[view.getUint32(6, true)] ?? "", true);
          break;
        case REC.label:
        case REC.rstring:
          put(view.getUint16(0, true), view.getUint16(2, true), stringAt(6), true);
          break;
        case REC.number:
          put(view.getUint16(0, true), view.getUint16(2, true), numberText(view.getFloat64(6, true)), false);
          break;
        case REC.rk:
          put(view.getUint16(0, true), view.getUint16(2, true), numberText(rkValue(view.getUint32(6, true))), false);
          break;
        case REC.mulrk: {
          const row = view.getUint16(0, true);
          const col = view.getUint16(2, true);
          for (let k = 0; 4 + k * 6 + 6 <= data.length - 2; k++) {
            put(row, col + k, numberText(rkValue(view.getUint32(4 + k * 6 + 2, true))), false);
          }
          break;
        }
        case REC.formula: {
          const row = view.getUint16(0, true);
          const col = view.getUint16(2, true);
          if (view.getUint16(12, true) !== 0xffff) put(row, col, numberText(view.getFloat64(6, true)), false);
          else if (data[6] === 0) pendingString = { row, col };
          else if (data[6] === 1) put(row, col, data[8] ? "TRUE" : "FALSE", false);
          break;
        }
        case REC.string:
          if (pendingString) put(pendingString.row, pendingString.col, stringAt(0), true);
          pendingString = null;
          break;
        case REC.boolerr:
          if (data[7] === 0) put(view.getUint16(0, true), view.getUint16(2, true), data[6] ? "TRUE" : "FALSE", false);
          break;
        case REC.txo: {
          // テキストボックスとコメントの文字。長さは TXO に、文字は続く CONTINUE に入る
          const length = biff8 && data.length >= 12 ? view.getUint16(10, true) : 0;
          if (sheet && length > 0) {
            const text = new SegmentReader(segments(), data.length).chars(length).trim();
            total += text.length;
            if (text) sheet.notes.push(text);
          }
          break;
        }
      }
    } catch (err) {
      // 1 つの記録が壊れていても、読めたところまでを返す
      if (!(err instanceof RangeError)) throw err;
    }
  }

  const text = sheets
    .map((s) => sheetText(s, options.textRowsOnly ?? false))
    .filter((t) => t.length > 0)
    .join("\n\n");
  return tidyText(text.slice(0, options.maxChars));
}

function sheetText(sheet: Sheet, textRowsOnly: boolean): string {
  const lines: string[] = [];
  for (const [, cells] of [...sheet.rows].sort((a, b) => a[0] - b[0])) {
    if (textRowsOnly && !cells.some((c) => c.isText)) continue;
    lines.push(cells.sort((a, b) => a.col - b.col).map((c) => c.text).join("\t"));
  }
  const body = [...lines, ...sheet.notes].join("\n");
  return body ? `--- ${sheet.name} ---\n${body}` : "";
}

function readRecords(stream: Uint8Array): Rec[] {
  const view = dataView(stream);
  const out: Rec[] = [];
  let at = 0;
  while (at + 4 <= stream.length) {
    const type = view.getUint16(at, true);
    const length = view.getUint16(at + 2, true);
    // 末尾の余り（0 で埋まっている）と、途中で切れた記録で止まる
    if ((type === 0 && length === 0) || at + 4 + length > stream.length) break;
    out.push({ type, at, data: stream.subarray(at + 4, at + 4 + length) });
    at += 4 + length;
  }
  return out;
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
      out.push(s);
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
