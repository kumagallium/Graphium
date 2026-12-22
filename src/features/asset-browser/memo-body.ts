/**
 * メモ本文と出典行を分ける。
 * フォーマット: `<本文>\n\n— <source>`（最後の区切りで分ける）。区切りが無ければ出典なし。
 */
export function splitMemoBody(text: string): { body: string; sourceLine: string | null } {
  const idx = text.lastIndexOf(`\n\n— `);
  if (idx < 0) return { body: text, sourceLine: null };
  return { body: text.slice(0, idx), sourceLine: text.slice(idx + 2) };
}
