// verdict が、検索結果でなく AI の知識だけで付いたものかを見分ける（画面の印に使う）。

import type { GroundingProfile } from "../../lib/document-types";

/** AI の知識で付けたのではないと分かっている照合元 */
const NOT_A_MODEL = new Set(["web-search", "distilled-kb@v1"]);

/**
 * - 印（fromModelKnowledge）がある判定
 * - 印が入る前に保存された判定のうち、照合元がモデル名のもの（検索に基づく判定は "web-search" と残る）
 *
 * 印が入る前に照合データ（"distilled-kb@v1"）から引いた判定は、元が何だったか残っていないので見分けられない。
 */
export function isFromModelKnowledge(
  validity: GroundingProfile["validity"] | undefined,
): boolean {
  if (!validity?.verdict) return false;
  if (validity.fromModelKnowledge) return true;
  return !!validity.checkedBy && !NOT_A_MODEL.has(validity.checkedBy);
}
