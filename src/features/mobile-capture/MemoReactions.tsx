// メモ 1 件のリアクションのボタン（カード・リストの行・サイドピークで共通）。
// リアクションを付けられない保存先では何も出さない。

import { ReactionButtons } from "../reactions/ReactionButtons";
import { reactionTargetForMemo, reactionsAvailable, useReaction } from "../reactions/reaction-store";

export function MemoReactions({
  captureId,
  via,
  quiet,
}: {
  captureId: string;
  via: "list" | "peek" | "connections";
  /** 付いていないボタンは、マウスを載せたときだけ出す（つなげたメモの一覧） */
  quiet?: boolean;
}) {
  const [value, toggle] = useReaction(reactionTargetForMemo(captureId), via);
  if (!reactionsAvailable()) return null;
  return <ReactionButtons value={value} onToggle={toggle} quiet={quiet} />;
}
