// 旧形式の読み取りで共通に使う、範囲を確かめながらバイト列を読む小さな道具

/** 範囲の外を読もうとした（壊れたファイル）。DataView の RangeError もそのまま「読めない」として扱う */
export function dataView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

// TextDecoder の "utf-16le" は長い文字列でも速く、String.fromCharCode の引数の数の上限にも当たらない
const utf16 = new TextDecoder("utf-16le");

export function decodeUtf16(bytes: Uint8Array): string {
  return utf16.decode(bytes);
}

/** UTF-16 の下位バイトだけを並べたもの（上位は 0）。Excel と PowerPoint の「圧縮」文字列 */
export function decodeLowBytes(bytes: Uint8Array): string {
  const wide = new Uint8Array(bytes.length * 2);
  for (let i = 0; i < bytes.length; i++) wide[i * 2] = bytes[i];
  return decodeUtf16(wide);
}

/** Windows のコードページ番号 → TextDecoder の名前。どのブラウザ・Node（full ICU）にもあるものだけ */
const CODEPAGE_LABELS: Record<number, string> = {
  874: "windows-874",
  932: "shift_jis",
  936: "gbk",
  949: "euc-kr",
  950: "big5",
  1200: "utf-16le",
  1250: "windows-1250",
  1251: "windows-1251",
  1252: "windows-1252",
  1253: "windows-1253",
  1254: "windows-1254",
  1255: "windows-1255",
  1256: "windows-1256",
  1257: "windows-1257",
  1258: "windows-1258",
  10000: "macintosh",
  10001: "shift_jis",
  65001: "utf-8",
};

/** コードページ番号の読み手。知らない番号は西欧（windows-1252）として読む */
export function decoderForCodepage(codepage: number): TextDecoder {
  return new TextDecoder(CODEPAGE_LABELS[codepage] ?? "windows-1252");
}

/**
 * 行末の空白と、3 行以上続く空行を詰める。
 * 正規表現の `[ \t]+\n` は、改行の無い長い空白に当たると長さの 2 乗の時間がかかるので使わない
 */
export function tidyText(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 文字列の中の改行（と前後の空白）を、空白 1 つにする。tidyText と同じ理由で 1 回の走査で書く */
export function joinLines(text: string): string {
  if (!/[\r\n]/.test(text)) return text;
  return text
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .join(" ");
}
