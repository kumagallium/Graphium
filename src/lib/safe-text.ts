// AI が返した文や見出しを無害化するための、入力の長さに比例した時間で終わる処理
// （正規表現の後戻りで止まらないようにする）。

/**
 * `[[`・`]]`・バッククォート 3 連を取り除く。外したことで新しくできる組も残さない
 * （積みながら見るので 1 回の走査で済む）
 */
export function stripMarkupPairs(text: string): string {
  const out: string[] = [];
  for (const c of text) {
    if ((c === "[" || c === "]") && out[out.length - 1] === c) out.pop();
    else if (c === "`" && out[out.length - 1] === "`" && out[out.length - 2] === "`") out.length -= 2;
    else out.push(c);
  }
  return out.join("");
}
