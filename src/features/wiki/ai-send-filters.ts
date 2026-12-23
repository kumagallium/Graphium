// AI に送る前に「参照しない」の分を落とす選別（純関数）。
// 判定そのものは呼び出し側が渡す（features/source-trust/ai-gate.ts の isNoteExcludedFromAi）。
// 呼ぶ前に ensureAiGate を待つこと。

type AtomMeta = { kind?: string; title: string };

/**
 * 洞察を作る段に渡す「既存の洞察」。
 * refs は題と id（atomize に送る）、docIds は重複・補強の照合先（当たると本文が判定に送られる）。
 * 外れた洞察はどちらにも入れない。ゴミ箱・アーカイブ（hiddenIds）は照合先からだけ外す
 */
export function pickExistingAtoms(
  wikiMetas: ReadonlyMap<string, AtomMeta>,
  hiddenIds: ReadonlySet<string>,
  isExcluded: (id: string) => boolean,
): { refs: { id: string; title: string }[]; docIds: Set<string> } {
  const refs: { id: string; title: string }[] = [];
  const docIds = new Set<string>();
  for (const [id, meta] of wikiMetas) {
    if (meta.kind !== "atom" || isExcluded(id)) continue;
    refs.push({ id, title: meta.title });
    if (!hiddenIds.has(id)) docIds.add(id);
  }
  return { refs, docIds };
}

/** 中身を読んで AI に送る前に、外れたページの id を落とす（洞察の作り直しの元の知見など） */
export function withoutExcludedIds(ids: readonly string[], isExcluded: (id: string) => boolean): string[] {
  return ids.filter((id) => !isExcluded(id));
}

/** 外れたページへのリンクに置く文字。数は「孤立しているか」の判定に使うので減らさない */
export const HIDDEN_RELATION = "(not shown)";

/** ページの写し（点検・洞察の段に送る）の「関連するページ」から、外れたページの id を伏せる */
export function maskExcludedRelations<T extends { relatedClaims: string[]; bodyPreview?: string }>(
  snapshots: T[],
  isExcluded: (id: string) => boolean,
  /** 本文の抜粋に残る、外した資料の「@題」を落とす（ai-gate の maskKnowledgeText） */
  maskText?: (text: string) => string,
): T[] {
  const masked = maskText
    ? snapshots.map((s) => (s.bodyPreview ? { ...s, bodyPreview: maskText(s.bodyPreview) } : s))
    : snapshots;
  return masked.map((s) =>
    s.relatedClaims.some(isExcluded)
      ? { ...s, relatedClaims: s.relatedClaims.map((id) => (isExcluded(id) ? HIDDEN_RELATION : id)) }
      : s,
  );
}
