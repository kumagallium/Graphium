// ピークで開く id のうち、ノートではないもの（保存しない・読み取り専用）の見分け方。
// ピーク（features/index-table/side-peek.tsx）と、それを開く側（テンプレート）の両方が使うので、
// 重い部品を引き込まないよう小さく分けておく。

/**
 * テンプレートをピークで見るときの id の頭。ノートではないので読み込みは cachedDoc だけで行い、
 * 保存・別ウィンドウは出さない（features/template/template-view.ts）
 */
export const TEMPLATE_PEEK_PREFIX = "template-peek:";

/** 保存しない（読み取り専用の）ピーク: 手動で残した版と、テンプレート */
export function isReadOnlyPeekId(noteId: string): boolean {
  return noteId.startsWith("snapshot:") || noteId.startsWith(TEMPLATE_PEEK_PREFIX);
}
