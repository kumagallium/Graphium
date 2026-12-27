// ナレッジのページで、特別に扱う節の見出し

/** 「References / 関連 / 参考文献」など、buildRelationBlocks 側が自動生成する
 * セクションと衝突する見出しを判定する。LLM が誤ってこの種のセクションを
 * 出力したときに二重 References になるのを防ぐ（ページを組み立てるとき、この見出しの行は作らない）。 */
export function isReferencesHeading(heading: string): boolean {
  const h = heading.trim().toLowerCase();
  if (!h) return false;
  return (
    h === "references" ||
    h === "reference" ||
    h === "related" ||
    h === "see also" ||
    h === "関連" ||
    h === "参考" ||
    h === "参考文献" ||
    h === "出典"
  );
}

/** 「食い違い・未解決」の節の見出しの行（日英韓。改訂の指示が書かせる見出しと同じ）。
 * この節だけ、ページでは引用の後ろに資料の日付が付く */
export const DISAGREEMENT_HEADING_RE = /^#{1,6}\s*(食い違い|disagreements|견해\s*차이)/i;
