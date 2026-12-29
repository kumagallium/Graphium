// 属性ラベル「項目名: 値」の分け方。画面と MCP の両方が使うので、依存を持たせない

/** 数の間のコロン（比・時刻）。数の直前が英字なら名前の一部（D50: 3 など）なので数えない */
const NUMBER_COLON = /(?<![A-Za-z\d.])\d+(?:\.\d+)?\s*[:：]\s*\d/;
/** 両側が数字ではないコロン */
const WORD_COLON = /(?<![\d\s])\s*[:：]|[:：]\s*(?![\d\s])/;

/** 比の右の 1 項。数だけ（％と括弧書きは添えてよい） */
const RATIO_NUMBER = /^\s*\d+(?:\.\d+)?\s*%?\s*(?:[(（][^()（）]*[)）])?\s*$/;
/** 化学式・記号のような名前 */
const SYMBOL_NAME = /^[A-Za-z0-9₀-₉()[\].·+\- ]+$/;

/**
 * 「Ca : Co = 3 : 4」のような仕込み比。「=」の左の名前と右の数が同じ個数で並ぶ。
 * 「雰囲気: Ar/H2 = 95:5」の先頭は項目名なので、迷う形は比にしない（今までどおり割る）
 */
function isNamedRatio(label: string): boolean {
  const sides = label.split(/[=＝]/);
  if (sides.length !== 2) return false;
  const [names, numbers] = sides.map((side) => side.split(/[:：]/));
  if (names.length < 2 || names.length !== numbers.length) return false;
  if (names.some((n) => n.trim() === "") || !numbers.every((n) => RATIO_NUMBER.test(n))) return false;
  const colon = label.search(/[:：]/);
  // 「名前: 」の形（前に空白が無く、後ろに空白がある半角コロン）
  if (label[colon] === ":") return !(/\S/.test(label[colon - 1] ?? "") && /\s/.test(label[colon + 1] ?? ""));
  // 全角コロンは日本語の項目名にも使うので、左がどれも記号のときだけ
  return names.every((n) => SYMBOL_NAME.test(n.trim()));
}

/**
 * /^([^:：]{1,24})[:：]\s*(.+)$/ と同じ結果（値の後ろに改行があると正規表現は長い空白で 2 乗になる）。
 * m[2] は呼び元が trim する前提の形
 */
function matchAttrLabel(label: string): [string, string, string] | null {
  const head = /^([^:：]{1,24})[:：]/.exec(label);
  if (!head) return null;
  const rest = label.slice(head[0].length);
  if (rest === "") return null;
  const value = rest.slice(Math.min(rest.length - rest.trimStart().length, rest.length - 1));
  return /[\n\r\u2028\u2029]/.test(value) ? null : [label, head[1], value];
}

/** 「key: value」形式の属性ラベルを 2 列表示用に分解する（全角コロン対応）。
 *  コロンが無い / key が長すぎる（文中コロンの誤爆）場合は value のみ扱い。
 *  比や時刻（混合比 1:3、Mg : Si = 2 : 1）は割らずに全体を値にする。 */
export function splitAttrLabel(label: string): { key: string | null; value: string } {
  const m = matchAttrLabel(label);
  if (m && !isNamedRatio(label)) {
    const colon = label.search(/[:：]/);
    // 最初のコロンが数の間にある
    const ratio = NUMBER_COLON.exec(label);
    const insideNumbers = !!ratio && ratio.index + ratio[0].search(/[:：]/) === colon;
    // 「=」より前に、数の間でないコロンがもう 1 つある（Mg : Si : Sn = …）
    const again = WORD_COLON.test(label.slice(colon + 1).split(/[=＝]/)[0]);
    if (!insideNumbers && !again) return { key: m[1].trim(), value: m[2].trim() };
  }
  return { key: null, value: label };
}
