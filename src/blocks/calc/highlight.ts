// 計算ブロックの式の色分け（1 行ぶんを片に分ける）
//
// ねらいは「入れ替える場所がひと目で分かること」。テンプレートにした計算を別のデータで
// 使うとき、直すのは表・列の名前（文字列）と数値なので、その 2 つに色を付ける。
// 関数名は読む手がかりとして色を付け、その行で決める変数の名前は太字にする。
// 単位（mmol など）は変数と見分けが付かないので、色を付けない。
//
// 式の評価（mathjs）とは無関係で、文字を読むだけ。注釈（# から行末）は呼び出し側が薄くする。

export type CalcTokenKind = "string" | "number" | "function" | "name";

/** 行の中の位置（from 以上 to 未満）と種類 */
export type CalcToken = { from: number; to: number; kind: CalcTokenKind };

const IDENT = /[\p{L}_][\p{L}\p{N}_]*/uy;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;

/** 1 行を片に分ける。行全体が注釈の行は、呼び出し側で除く */
export function tokenizeCalcLine(text: string): CalcToken[] {
  const tokens: CalcToken[] = [];
  let i = 0;
  // 行の最初の語か（「名前 = 式」の名前を見分ける）
  let first = true;
  while (i < text.length) {
    const c = text[i];
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (c === "#") break;
    if (c === '"') {
      // 閉じていない文字列は行末まで
      const close = text.indexOf('"', i + 1);
      const to = close < 0 ? text.length : close + 1;
      tokens.push({ from: i, to, kind: "string" });
      i = to;
      first = false;
      continue;
    }
    IDENT.lastIndex = i;
    const ident = IDENT.exec(text);
    if (ident) {
      const to = i + ident[0].length;
      let j = to;
      while (text[j] === " " || text[j] === "\t") j++;
      if (text[j] === "(") tokens.push({ from: i, to, kind: "function" });
      else if (first && text[j] === "=" && text[j + 1] !== "=") tokens.push({ from: i, to, kind: "name" });
      i = to;
      first = false;
      continue;
    }
    NUMBER.lastIndex = i;
    const num = NUMBER.exec(text);
    if (num) {
      tokens.push({ from: i, to: i + num[0].length, kind: "number" });
      i += num[0].length;
      first = false;
      continue;
    }
    i++;
    first = false;
  }
  return tokens;
}
