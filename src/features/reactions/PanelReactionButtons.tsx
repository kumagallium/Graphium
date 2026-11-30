// 右パネルのメモ一覧（素材・ノートに付けたメモ）の各メモに置くリアクションのボタン。
// 保存先がリアクションに対応していないとき（Storybook など）は何も出さない。

import { ReactionButtons } from "./ReactionButtons";
import { reactionsAvailable, reactionTargetForMemo, useReaction } from "./reaction-store";

export function PanelReactionButtons({ captureId }: { captureId: string }) {
  const [value, toggle] = useReaction(reactionTargetForMemo(captureId), "panel");
  if (!reactionsAvailable()) return null;
  return <ReactionButtons value={value} onToggle={toggle} className="shrink-0" />;
}
