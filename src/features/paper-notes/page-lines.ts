// 手書きのページの書き起こし（1 行ずつの文）と、写真の中の位置を結ぶ計算

/**
 * 写真の中のおおよその位置 [left, top, width, height]（写真の幅・高さを 1 とする）。分からなければ null。
 * 5 つ目は行の傾き（右へ 1 画素進むと下がる画素数。写真から行を見つけたときだけ付く）。枠は中心を軸に回す
 */
export type LineBox = [left: number, top: number, width: number, height: number, tilt?: number] | null;

export const UNREAD_MARK = "[?]";

/** 読めなかった所（[?]）の、文の中での開始位置 */
export function findUnread(text: string): number[] {
  const out: number[] = [];
  for (let i = text.indexOf(UNREAD_MARK); i >= 0; i = text.indexOf(UNREAD_MARK, i + UNREAD_MARK.length)) out.push(i);
  return out;
}

/** カーソルの位置が何行目か（0 から）と、その行の中での割合（0〜1。拡大の中心を決めるのに使う） */
export function lineAt(text: string, pos: number): { index: number; ratio: number } {
  const p = Math.max(0, Math.min(pos, text.length));
  // lastIndexOf の第 2 引数は負の数が 0 に丸められるので、先頭のときは切り出して探す
  const start = text.slice(0, p).lastIndexOf("\n") + 1;
  const nl = text.indexOf("\n", p);
  const length = (nl < 0 ? text.length : nl) - start;
  return { index: text.slice(0, start).split("\n").length - 1, ratio: length > 0 ? (p - start) / length : 0 };
}

/**
 * 書き起こしを直したあとの各行に、元の行の位置を引き継ぐ。
 * 変わっていない行は前後から突き合わせ、間は同じ文の行を手がかりにそろえる。
 * 書き換えた行・分けた行は元の行の位置を使い、足しただけの行は null
 */
export function carryLineBoxes(before: string, after: string, boxes: LineBox[]): LineBox[] {
  if (before === after) return boxes;
  const a = before.split("\n");
  const b = after.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const from = matchLines(midA, midB);
  return b.map((_, i) => {
    if (i < head) return boxes[i] ?? null;
    if (i >= b.length - tail) return boxes[i - b.length + a.length] ?? null;
    const j = from[i - head];
    return j === null ? null : (boxes[head + j] ?? null);
  });
}

/** b の各行が a のどの行から来たか。同じ文の行（最長共通部分列）を固定し、間の行は並び順に割り当てる */
function matchLines(a: string[], b: string[]): (number | null)[] {
  const len = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
    }
  }
  const out = new Array<number | null>(b.length).fill(null);
  let [i, j, gapA, gapB] = [0, 0, 0, 0];
  const fillGap = () => {
    const n = i - gapA;
    for (let k = gapB; k < j; k++) if (n > 0) out[k] = gapA + Math.min(k - gapB, n - 1);
  };
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      fillGap();
      out[j] = i;
      gapA = ++i;
      gapB = ++j;
    } else if (len[i + 1][j] >= len[i][j + 1]) i++;
    else j++;
  }
  i = a.length;
  j = b.length;
  fillGap();
  return out;
}
