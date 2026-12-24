// ステップの既定の題（「ステップ N」）の見分け。
// ステップの帯と目次の両方が、番号を題と重ねて読ませないために使う。

/** 既定の題（どの言語で作ったステップでも） */
const DEFAULT_TITLE = /^(ステップ|Step|스텝)\s*\d+$/;

export function isDefaultStepTitle(title: string): boolean {
  return DEFAULT_TITLE.test(title);
}
