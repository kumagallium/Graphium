// 最大化した近接グラフで、ノードをタップしたときにそのそばへ出す小さなカード。
// 見た目だけの部品（位置・開く処理は呼び出し側が決める）。
// 題・種類・リアクションのボタン（ナレッジとメモだけ）・「開く」を持つ。

import type { CSSProperties } from "react";
import { X } from "lucide-react";
import { IconButton } from "@/ui/icon-button";
import { GraphReactionButtons } from "../reactions/GraphReactionButtons";
import { useT } from "../../i18n";

export type GraphNodeCardProps = {
  /** フルタイトル（長ければ 2 行で省略） */
  title: string;
  /** 種類の短いラベル（ナレッジ・メモ・ノートなど） */
  kindLabel: string;
  /** リアクションの対象（wiki: / memo:）。null・未指定ならボタンを出さない */
  reactionTarget?: string | null;
  onOpen: () => void;
  onClose: () => void;
  /** 位置（コンテナの中での absolute の left / top など） */
  style?: CSSProperties;
};

export function GraphNodeCard({ title, kindLabel, reactionTarget, onOpen, onClose, style }: GraphNodeCardProps) {
  const t = useT();
  return (
    <div
      role="dialog"
      aria-label={t("graph.card.aria", { title })}
      data-graph-node-card
      className="absolute z-20 w-60 rounded-lg border border-border bg-background p-3 shadow-lg flex flex-col gap-2"
      style={style}
      // カードの操作が背景（最大化を閉じる・グラフの背景タップ）へ伝わらないようにする
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] text-muted-foreground">{kindLabel}</div>
          <div className="text-sm font-medium text-foreground leading-snug line-clamp-2 break-words" title={title}>
            {title}
          </div>
        </div>
        <IconButton size="sm" aria-label={t("common.close")} tooltip={t("common.close")} onClick={onClose} className="shrink-0 -mr-1 -mt-1">
          <X />
        </IconButton>
      </div>
      <div className="flex items-center justify-between gap-2">
        {reactionTarget ? <GraphReactionButtons target={reactionTarget} /> : <span />}
        <button
          type="button"
          onClick={onOpen}
          className="px-2.5 py-1 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer"
        >
          {t("graph.card.open")}
        </button>
      </div>
    </div>
  );
}
