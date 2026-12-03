// コードをフェンス（```言語 … ```）で囲んだ文字列にする（純ロジック）
//
// 中身に ``` があると、固定の ``` ではフェンスがそこで閉じてしまい、あとの行が本文として読まれる。
// 外側のフェンスは「中の最長の連続バッククォート + 1（最低 3）」にして、中身では閉じないようにする
// （src/mcp/note-text.ts と同じ決まり）。

/** 中身が閉じられないバッククォートの数（最低 3） */
export function fenceLengthFor(code: string): number {
  let longest = 0;
  for (const run of code.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return Math.max(3, longest + 1);
}

/** 言語つきのコードフェンス 1 つ。中身が空白だけなら空文字 */
export function fencedCode(language: string, code: string): string {
  if (!code.trim()) return "";
  const fence = "`".repeat(fenceLengthFor(code));
  return `${fence}${language}\n${code}\n${fence}`;
}
