// グラフのノードのカードに置くリアクションのボタン（via = "graph"）。
// 保存先がリアクションに対応していないとき（Storybook など）は何も出さない。

import { ReactionButtons } from "./ReactionButtons";
import { reactionsAvailable, useReaction, type ReactionTarget } from "./reaction-store";

export function GraphReactionButtons({ target }: { target: ReactionTarget }) {
  const [value, toggle] = useReaction(target, "graph");
  if (!reactionsAvailable()) return null;
  return <ReactionButtons value={value} onToggle={toggle} className="shrink-0" />;
}
