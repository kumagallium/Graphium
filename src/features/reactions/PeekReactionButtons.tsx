// ピークの見出しに置くリアクションのボタン。引用・グラフ・検索のどこから開いても、出会った場所でリアクションできる。
// 保存先がリアクションに対応していないとき（Storybook など）は何も出さない。

import { ReactionButtons } from "./ReactionButtons";
import { reactionsAvailable, useReaction, type ReactionTarget } from "./reaction-store";

export function PeekReactionButtons({ target }: { target: ReactionTarget }) {
  const [value, toggle] = useReaction(target, "peek");
  if (!reactionsAvailable()) return null;
  return <ReactionButtons value={value} onToggle={toggle} className="shrink-0" />;
}
