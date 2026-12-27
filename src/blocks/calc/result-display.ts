// 計算ブロックの結果欄に出す文字を縮める（表示だけ。コピーと保存は元の文字のまま）
//
// 列の計算は 1 行に数十〜数十万の値が並び、結果欄（幅の 45% まで）に収まらない。
// 右端だけ見せると、どこから始まる列なのか・何個あるのかが分からない。
// 長い配列は「先頭 2 個・…・末尾 1 個」に縮め、個数を別に返す（呼び出し側が添える）。
//
// 設計の決め事:
// - 分けるのは一番外側の配列のカンマだけ。行列（[[1, 2], [3, 4]]）は行を 1 個と数える。
//   mathjs の文字列（"a, b"）の中のカンマでは分けない
// - 縮めるのは、要素が SHORTEN_FROM 個以上のときだけ。数個なら全部見せたほうが読める
// - 縮めた配列の値がすべて同じ単位なら、単位は最後に 1 回だけ書く
//   （[6.95 mm^2 / s, 6.7 mm^2 / s, …] → [6.95, 6.7, …] mm^2 / s）
// - 有効数字が DISPLAY_DIGITS より多い数は、表示だけ DISPLAY_DIGITS 桁に丸める
//   （16.030472 → 16.03）。単位の指数（mm^2）や名前の中の数字（x1）は触らない

/** 表示する有効数字の桁数 */
export const DISPLAY_DIGITS = 5;

// 前が文字・小数点・^ でない数（単位の指数 m^2、名前の x1 を拾わない）
const NUMBER_IN_TEXT = /(?<![\w.^])-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?(?![\w.])/gi;

/** 有効数字の桁数 */
function significantDigits(numText: string): number {
  const mantissa = numText.replace(/^-/, "").split(/e/i)[0].replace(".", "");
  return mantissa.replace(/^0+/, "").replace(/(?<!0)0+$/, "").length || 1;
}

/** 1 つの数を DISPLAY_DIGITS 桁に丸めた文字（桁が少なければそのまま） */
function roundNumberText(numText: string): string {
  if (significantDigits(numText) <= DISPLAY_DIGITS) return numText;
  const n = Number(numText);
  if (!Number.isFinite(n)) return numText;
  const exp = /e/i.test(numText) || (n !== 0 && (Math.abs(n) < 1e-3 || Math.abs(n) >= 1e5));
  if (exp) {
    const [m, e] = n.toExponential(DISPLAY_DIGITS - 1).split("e");
    return `${m.replace(/\.0+$|(?<![.0])0+$/, "")}e${e}`;
  }
  return n.toPrecision(DISPLAY_DIGITS).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** 文字の中の数を、表示用に丸める */
export function roundForDisplay(text: string): string {
  return text.replace(NUMBER_IN_TEXT, roundNumberText);
}

/** これ以上の要素数の配列を縮める */
export const SHORTEN_FROM = 5;

export type ResultDisplay = {
  /** 結果欄に出す文字 */
  text: string;
  /** 縮めたときだけ、一番外側の配列の要素数 */
  count?: number;
};

/** 一番外側の配列の要素（前後の空白を除く）。配列でなければ null */
export function topLevelItems(text: string): string[] | null {
  const s = text.trim();
  if (!s.startsWith("[") || !s.endsWith("]")) return null;
  const body = s.slice(1, -1);
  if (body.trim() === "") return [];
  const items: string[] = [];
  let depth = 0;
  let inString = false;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "[" || c === "(" || c === "{") depth++;
    else if (c === "]" || c === ")" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      items.push(body.slice(start, i).trim());
      start = i + 1;
    }
    // 括弧の対応が崩れていたら、配列として扱わない
    if (depth < 0) return null;
  }
  if (depth !== 0 || inString) return null;
  items.push(body.slice(start).trim());
  return items;
}

const NUMBER_WITH_UNIT = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)\s+(\S.*)$/i;

/** 全要素が「数 単位」で単位がそろっていれば、その単位。そろっていなければ null */
function commonUnit(items: string[]): string | null {
  let unit: string | null = null;
  for (const item of items) {
    const m = NUMBER_WITH_UNIT.exec(item);
    if (!m) return null;
    if (unit === null) unit = m[2];
    else if (unit !== m[2]) return null;
  }
  return unit;
}

/** 結果欄に出す形にする */
export function displayResult(text: string): ResultDisplay {
  const items = topLevelItems(text);
  if (!items || items.length < SHORTEN_FROM) return { text: roundForDisplay(text) };
  const unit = commonUnit(items);
  const shown = [items[0], items[1], items[items.length - 1]].map((x) => (unit ? NUMBER_WITH_UNIT.exec(x)![1] : x));
  const body = `[${shown[0]}, ${shown[1]}, …, ${shown[2]}]`;
  return { text: roundForDisplay(unit ? `${body} ${unit}` : body), count: items.length };
}
