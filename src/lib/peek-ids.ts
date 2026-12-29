// ピークで開く id のうち、ノートではないもの（保存しない・読み取り専用）の見分け方。
// ピーク（features/index-table/side-peek.tsx）と、それを開く側（テンプレート）の両方が使うので、
// 重い部品を引き込まないよう小さく分けておく。

/**
 * テンプレートをピークで見るときの id の頭。ノートではないので読み込みは cachedDoc だけで行い、
 * 保存・別ウィンドウは出さない（features/template/template-view.ts）
 */
export const TEMPLATE_PEEK_PREFIX = "template-peek:";

/** 見本のノートをピークで見るときの id の頭（features/examples/examples.ts） */
export const EXAMPLE_PEEK_PREFIX = "example-peek:";

/** ノートとして保存されていないもの（テンプレート・見本）。リンク・フォルダ・別ウィンドウ・⋯ を持たない */
export function isNonNotePeekId(noteId: string): boolean {
  return noteId.startsWith(TEMPLATE_PEEK_PREFIX) || noteId.startsWith(EXAMPLE_PEEK_PREFIX);
}

/** 自動で残る控えをピークで見るときの id の頭（features/version-snapshots/checkpoint-store.ts） */
export const CHECKPOINT_PEEK_PREFIX = "checkpoint:";

/** 過去の時点の内容（手動で残した版・自動の控え）。index に無いのでフル画面では開けない */
export function isPastContentPeekId(noteId: string): boolean {
  return noteId.startsWith("snapshot:") || noteId.startsWith(CHECKPOINT_PEEK_PREFIX);
}

/** 保存しない（読み取り専用の）ピーク: 版・控え・テンプレート・見本 */
export function isReadOnlyPeekId(noteId: string): boolean {
  return isPastContentPeekId(noteId) || isNonNotePeekId(noteId);
}
