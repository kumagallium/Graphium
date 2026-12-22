// 表の文字（CSV・TSV・.xls など）から、言葉で探すのに要る行だけを残す
//
// 測定データは数値だけの行が何百万行も続く。そのまま検索の索引に載せると、索引とメモリが膨らむ
// だけで、言葉で探すときには何の役にも立たない。そこで次の 2 つを省く:
//   1. 言葉（文字）の無い行
//   2. 言葉の並びが前に出た行と同じで、数値だけが違う行（「12.1, OK」「12.4, OK」…）。最初の 1 行を残す

/**
 * 1 つの表から索引に載せる文字数の上限。全行が別の言葉の 40 MB の CSV で測ると、
 * 200 万字では索引のメモリが 1 ファイル 80 MB 増えた。その 10 分の 1 に抑える（1 行 30 字なら 6,000 行ほど）
 */
export const SEARCHABLE_ROWS_MAX_CHARS = 200_000;

/** 言葉の始まり。指数表記（1.0E-5）の E と、日時（2024-01-01T12:00:00Z）の T・Z は言葉とみなさない */
const WORD = String.raw`(?<!\d)\p{L}|(?![eE][+-]?\d|T\d\d:|Z(?![\p{L}\d]))\p{L}`;
const HAS_WORD = new RegExp(WORD, "u");
const CELL_BREAK = /[\t,;|]/;

/** 言葉のある行だけを、同じ言葉の並びは 1 度だけ返す。text の改行は \n か \r\n */
export function searchableRows(text: string, maxChars = SEARCHABLE_ROWS_MAX_CHARS): string {
  // 数値の行を 1 行ずつ調べず、次の言葉まで一息に飛ばす
  const word = new RegExp(WORD, "gu");
  const seen = new Set<string>();
  const out: string[] = [];
  let total = 0;
  for (let m = word.exec(text); m && total < maxChars; m = word.exec(text)) {
    const start = text.lastIndexOf("\n", m.index) + 1;
    const next = text.indexOf("\n", m.index);
    const end = next < 0 ? text.length : next;
    word.lastIndex = end;
    const line = text.slice(start, Math.min(end, start + maxChars - total));
    const key = line
      .split(CELL_BREAK)
      .filter((cell) => HAS_WORD.test(cell))
      .map((cell) => cell.trim())
      .join("\t");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line.trimEnd());
    total += line.length + 1;
  }
  return out.join("\n");
}
