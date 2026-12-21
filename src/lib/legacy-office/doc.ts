// Word 97-2003（.doc）の本文を取り出す（MS-DOC）
//
// 本文は "WordDocument" ストリームの中に、いくつかの断片（ピース）に分かれて置かれている。
// 並び順と置き場所は "0Table" / "1Table" ストリームの断片表（PlcPcd）が持つ。断片ごとに
// UTF-16 か 1 バイト文字（windows-1252）かが決まっていて、日本語は必ず UTF-16 の側に入る。
//
// 取り出すのは文字だけ。書式（上付き・下付きを含む）と画像は読まない。
// 脚注・ヘッダー・コメント・テキストボックスの文字は、本文の後ろに同じ並びで続いている。

import type { CompoundFile } from "./cfb";
import { dataView, decodeUtf16, tidyText } from "./binary";
import { LegacyOfficeError } from "./error";

const WORD97_IDENT = 0xa5ec;
/** Word 6.0 / 95。本文の置き方が違うので読まない */
const WORD95_IDENT = 0xa5dc;
const FLAG_ENCRYPTED = 0x0100;
const FLAG_TABLE1 = 0x0200;
/** FIB の中の、断片表の位置（fcClx / lcbClx） */
const FC_CLX = 0x01a2;
const LCB_CLX = 0x01a6;
const PIECE_COMPRESSED = 0x40000000;

/** 見る断片の数の上限（保存を重ねた文書でも数千） */
const MAX_PIECES = 200_000;

const ansi = new TextDecoder("windows-1252");

export function readDocText(file: CompoundFile, maxChars: number): string {
  const word = file.stream("WordDocument");
  if (!word || word.length < LCB_CLX + 4) throw new LegacyOfficeError("corrupt");
  const fib = dataView(word);
  const ident = fib.getUint16(0, true);
  if (ident === WORD95_IDENT) throw new LegacyOfficeError("unsupported-version");
  if (ident !== WORD97_IDENT) throw new LegacyOfficeError("corrupt");
  const flags = fib.getUint16(0x0a, true);
  if (flags & FLAG_ENCRYPTED) throw new LegacyOfficeError("encrypted");

  const table = file.stream(flags & FLAG_TABLE1 ? "1Table" : "0Table");
  if (!table) throw new LegacyOfficeError("corrupt");
  const pieces = findPieceTable(table, fib.getUint32(FC_CLX, true), fib.getUint32(LCB_CLX, true));
  const view = dataView(pieces);
  const count = Math.floor((pieces.length - 4) / 12);
  const limit = Math.min(count, MAX_PIECES);

  const parts: string[] = [];
  let total = 0;
  for (let i = 0; i < limit && total < maxChars; i++) {
    const chars = view.getUint32((i + 1) * 4, true) - view.getUint32(i * 4, true);
    if (chars <= 0) continue;
    const fc = view.getUint32((count + 1) * 4 + i * 8 + 2, true);
    const compressed = (fc & PIECE_COMPRESSED) !== 0;
    const start = compressed ? (fc & 0x3fffffff) >>> 1 : fc & 0x3fffffff;
    const end = start + chars * (compressed ? 1 : 2);
    // 1 つの断片がファイルの外を指していたら、そこだけ読まずに続ける
    if (end > word.length) continue;
    const raw = word.subarray(start, Math.min(end, start + (maxChars - total) * 2));
    parts.push(compressed ? ansi.decode(raw) : decodeUtf16(raw));
    total += chars;
  }
  return tidyText(cleanDocText(parts.join("")).slice(0, maxChars));
}

/** Clx の中から断片表を探す（前に書式の断片 Prc が並んでいることがある） */
function findPieceTable(table: Uint8Array, start: number, size: number): Uint8Array {
  const end = start + size;
  if (size === 0 || end > table.length) throw new LegacyOfficeError("corrupt");
  const view = dataView(table);
  let at = start;
  while (at + 5 <= end) {
    const kind = table[at];
    if (kind === 1) {
      at += 3 + view.getUint16(at + 1, true);
    } else if (kind === 2) {
      const length = view.getUint32(at + 1, true);
      if (length < 16 || at + 5 + length > end) break;
      return table.subarray(at + 5, at + 5 + length);
    } else break;
  }
  throw new LegacyOfficeError("corrupt");
}

/**
 * Word の制御文字を、読める文字に置き換える。
 * フィールドは 0x13 命令 0x14 結果 0x15 の形で、命令（HYPERLINK "…" や PAGE）は本文ではないので落とす
 */
export function cleanDocText(text: string): string {
  const out: string[] = [];
  /** 入れ子のフィールドごとに、いま命令の側にいるか */
  const fields: boolean[] = [];
  let hidden = 0;
  let from = 0;
  // eslint-disable-next-line no-control-regex
  const control = /[\x00-\x1f\xad]/g;
  for (let m = control.exec(text); m; m = control.exec(text)) {
    if (hidden === 0) out.push(text.slice(from, m.index));
    from = m.index + 1;
    const code = m[0].charCodeAt(0);
    if (code === 0x13) {
      fields.push(true);
      hidden++;
    } else if (code === 0x14) {
      if (fields[fields.length - 1]) {
        fields[fields.length - 1] = false;
        hidden--;
      }
    } else if (code === 0x15) {
      if (fields.pop()) hidden--;
    } else if (hidden === 0) {
      // 表のセルの終わり（0x07）はタブ、行の終わり（0x07 がもう 1 つ続く）・段落・改ページは改行にする。
      // 空のセルでも 0x07 が続くので、そこで行が分かれる（文字は落ちない。見分けるには段落の書式が要る）
      if (code === 0x07) out.push(text.charCodeAt(m.index - 1) === 0x07 ? "\n" : "\t");
      else if (code === 0x09) out.push("\t");
      else if (code >= 0x0a && code <= 0x0d) out.push("\n");
      else if (code === 0x0e) out.push("\n");
      else if (code === 0x1e) out.push("-");
      // それ以外（画像・脚注の印・任意ハイフン）は落とす
    }
  }
  if (hidden === 0) out.push(text.slice(from));
  return out.join("");
}
