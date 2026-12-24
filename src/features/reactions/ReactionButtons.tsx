// リアクション（自分ごとのリアクション）を付けるボタンと、付いたリアクションを見せるだけの小さな表示。
// リアクションは独立した 2 つ（spark = ワクワク / convinced = 納得）。両方付けられ、同じものをもう一度押すと外れる。
// 絵文字は使わず、アプリのほかのアイコンと同じ lucide の線のアイコンを使う（design.md の決定事項）。

import { Lightbulb, ThumbsUp } from "lucide-react";
import { IconButton } from "@/ui/icon-button";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n";

export type ReactionValue = "spark" | "convinced";

/** 付いているリアクションの集合（配列でも Set でも渡せる） */
export type ReactionSet = readonly ReactionValue[] | ReadonlySet<ReactionValue>;

function has(set: ReactionSet, v: ReactionValue): boolean {
  return Array.isArray(set) ? (set as readonly ReactionValue[]).includes(v) : (set as ReadonlySet<ReactionValue>).has(v);
}

const REACTIONS: { value: ReactionValue; Icon: typeof Lightbulb; label: string; hint: string; on: string; color: string }[] = [
  // 付いているときの色: ワクワク = 警告の橙、納得 = 主色の緑。どちらも既存のトークン
  // 並びは、たどる順（納得してから、ワクワクする）
  { value: "convinced", Icon: ThumbsUp, label: "reaction.convinced", hint: "reaction.convincedHint", on: "bg-accent text-primary hover:bg-accent hover:text-primary", color: "text-primary" },
  { value: "spark", Icon: Lightbulb, label: "reaction.spark", hint: "reaction.sparkHint", on: "bg-warning-bg text-warning hover:bg-warning-bg hover:text-warning", color: "text-warning" },
];

type ReactionButtonsProps = {
  /** 今付いているリアクション。何も付いていなければ空 */
  value: ReactionSet;
  /** 1 つの種類を付ける・外す（付いていれば外す、付いていなければ付ける） */
  onToggle: (reaction: ReactionValue) => void;
  size?: "sm" | "md";
  /**
   * 付いていないボタンを普段は隠し、親の `group/reactions` にマウスを載せたとき・キーで移ったときだけ出す。
   * 場所は空けておく（出ても行が動かない）。マウスの無い端末では場所ごと無くす（見えないボタンを押させない）
   */
  quiet?: boolean;
  className?: string;
};

export function ReactionButtons({ value, onToggle, size = "sm", quiet = false, className }: ReactionButtonsProps) {
  const t = useT();
  return (
    <div className={cn("inline-flex items-center gap-0.5", className)} role="group" aria-label={t("reaction.group")}>
      {REACTIONS.map(({ value: v, Icon, label, hint, on }) => {
        const pressed = has(value, v);
        return (
          <IconButton
            key={v}
            size={size}
            aria-label={t(label)}
            aria-pressed={pressed}
            tooltip={t(label)}
            tooltipUsage={pressed ? t("reaction.remove") : t(hint)}
            className={cn(
              "text-text-tertiary",
              pressed && on,
              quiet &&
                !pressed &&
                "opacity-0 focus-visible:opacity-100 group-hover/reactions:opacity-100 [@media(hover:none)]:hidden",
            )}
            onClick={(e) => {
              // 一覧の行の中に置くので、行を開く操作へ伝えない
              e.stopPropagation();
              onToggle(v);
            }}
          >
            <Icon fill={pressed ? "currentColor" : "none"} fillOpacity={pressed ? 0.18 : 0} />
          </IconButton>
        );
      })}
    </div>
  );
}

/** 付いたリアクションを見せるだけの表示（一覧の行・グラフの凡例など、押せない場所用）。何も付いていなければ何も出さない */
export function ReactionIndicator({ value, className }: { value: ReactionSet; className?: string }) {
  const t = useT();
  const active = REACTIONS.filter((r) => has(value, r.value));
  if (active.length === 0) return null;
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      {active.map((r) => (
        <span
          key={r.value}
          role="img"
          aria-label={t(r.label)}
          data-tooltip={t(r.label)}
          className={cn("inline-flex items-center [&_svg]:size-3.5", r.color)}
        >
          <r.Icon fill="currentColor" fillOpacity={0.18} />
        </span>
      ))}
    </span>
  );
}
