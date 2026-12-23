// 欄に出して隠した表が飛び先になったとき（検索・リンク・コメント・来歴の図など）、
// そのステップを「表で開く」にして見せる。隠れたままだと scrollIntoView が何もしない。

import { STEP_HIDDEN_TABLE_CLASS } from "./step-fields-hidden-plugin";

export const REVEAL_TABLE_EVENT = "graphium:reveal-step-table";

/**
 * 飛ぶ直前に呼ぶ。飛び先が隠した表（の中）なら、欄（step-fields-view.tsx）が
 * 同期で表を出すので、続けて scrollIntoView できる。それ以外では何もしない。
 */
export function revealStepTable(target: Element | null | undefined): void {
  const hidden = target?.closest(`.${STEP_HIDDEN_TABLE_CLASS}`);
  if (hidden) window.dispatchEvent(new CustomEvent(REVEAL_TABLE_EVENT, { detail: hidden }));
}
