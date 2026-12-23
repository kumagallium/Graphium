// メモ 1 件のリアクションのボタン（カード・リストの行・サイドピークで共通）。
// リアクションを付けられない保存先では何も出さない。

import { ReactionButtons } from "../reactions/ReactionButtons";
import { reactionTargetForMemo, reactionsAvailable, useReaction } from "../reactions/reaction-store";

export function MemoReactions({ captureId, via }: { captureId: string; via: "list" | "peek" }) {
  const [value, toggle] = useReaction(reactionTargetForMemo(captureId), via);
  if (!reactionsAvailable()) return null;
  return <ReactionButtons value={value} onToggle={toggle} />;
}
