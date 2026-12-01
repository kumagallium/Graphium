// グラフの凡例に足す、リアクションの印の見本（納得 = 緑の灯り / ワクワク = 橙の灯り）。
// 見た目は graph-theme.ts の reactionMarkStyles に合わせる。

import { useT } from "../../i18n";
import { GRAPH_REACTION_CONVINCED_COLOR, GRAPH_REACTION_SPARK_COLOR } from "./graph-theme";

/** 灯りの見本。芯の点（ノード）のまわりに、色の付いた薄い円 */
function Halo({ color }: { color: string }) {
  return (
    <span
      className="inline-flex items-center justify-center rounded-full"
      // 73 = 灯りの濃さ（GRAPH_REACTION_HALO_OPACITY 0.45）の 16 進の透過
      style={{ width: 12, height: 12, background: `${color}73` }}
    >
      <span className="inline-block rounded-full bg-muted-foreground/60" style={{ width: 5, height: 5 }} />
    </span>
  );
}

export function ReactionLegendItems() {
  const t = useT();
  return (
    <>
      <span className="flex items-center gap-1">
        <Halo color={GRAPH_REACTION_CONVINCED_COLOR} />
        {t("reaction.convinced")}
      </span>
      <span className="flex items-center gap-1">
        <Halo color={GRAPH_REACTION_SPARK_COLOR} />
        {t("reaction.spark")}
      </span>
    </>
  );
}
