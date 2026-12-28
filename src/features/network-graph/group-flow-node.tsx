// 計画ノートの工程フロー専用: 表ごとの帯（グループ）ノード。
//
// 表が 2 つ以上ある計画ノートで、工程ノードを表単位の帯で束ねる
// （plan-flow-groups.proposal.stories.tsx ストーリー 1 で合意した見た目）。
// React Flow の親ノード（parentId）にはしない。位置と大きさは中の工程ノードを
// 囲む矩形として flow-bands.ts が決める（工程を動かすと帯が付いてくる）。
// 選択・ドラッグ・接続はできない、ただの背景の帯。
// ノード型名は "group" にしない — React Flow の既定 CSS（.react-flow__node-group）が
// 黒い枠と灰色の背景を当ててしまう。"band" として登録し、見た目はこの中で全部決める。

import type { Node, NodeProps } from "@xyflow/react";
import { ChevronsDownUp, FileText } from "lucide-react";
import { t } from "../../i18n";
import type { FlowNoteRef } from "./activity-graph-adapter";

/** 色相は表の並び順で等間隔に振る（同じ計画の中で見分けがつくことを優先） */
export const GROUP_HUES = [150, 30, 275, 200, 340, 80];

export function groupNodeColors(index: number): { fill: string; stroke: string; ink: string } {
  const h = GROUP_HUES[index % GROUP_HUES.length];
  // 色相は帯ごと、彩度と明度は表示の明暗で替える（値は app.css の --flow-band-*）
  const tone = (part: "fill" | "stroke" | "ink") => `hsl(${h}, var(--flow-band-${part}-s), var(--flow-band-${part}-l))`;
  return { fill: tone("fill"), stroke: tone("stroke"), ink: tone("ink") };
}

export type GroupNodeData = {
  label: string;
  index: number;
  /** 印（枠をブランドグリーンにする） */
  highlight?: "focus" | "here";
  /** 工程ノートを開くボタン（系譜の手順の全体）。あれば帯のラベルの右に出す */
  openRef?: FlowNoteRef;
  openLabel?: string;
  onOpenRef?: (ref: FlowNoteRef) => void;
  /** 入れ子の深さ（一番外が 0）。奇数は白系の塗りにして外側と見分ける */
  depth?: number;
  /** 「畳む」ボタンの対象（入れ子で開いた工程）。押下は onOpenRef(collapseRef) */
  collapseRef?: FlowNoteRef;
  collapseLabel?: string;
};

export type GroupFlowNode = Node<GroupNodeData, "band">;

export function GroupFlowNode({ data }: NodeProps<GroupFlowNode>) {
  const colors = groupNodeColors(data.index);
  const label = data.label.trim() || t("planFlow.tableN", { n: String(data.index + 1) });
  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        borderRadius: 12,
        border: data.highlight ? "2px solid var(--color-primary)" : `1px dashed ${colors.stroke}`,
        background: (data.depth ?? 0) % 2 === 1 ? "var(--color-card)" : colors.fill,
        boxSizing: "border-box",
        // 帯はただの背景。ポインタを通さないと帯の内側の余白クリックが
        // 「ノード上」扱いになり、onPaneClick（線のメニューを閉じる等）や
        // パン・矩形選択の起点が効かなくなる
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 10,
          left: 14,
          fontSize: 12,
          fontWeight: 700,
          color: colors.ink,
          pointerEvents: "none",
          display: "flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        {label}
        {data.openRef && data.onOpenRef && (
          <button
            type="button"
            // 帯の背景はポインタを通さないが、ボタンだけは押せるようにする。ドラッグ・パンの邪魔をしない
            className="nodrag nopan"
            aria-label={data.openLabel}
            data-tooltip={data.openLabel}
            onClick={(event) => {
              event.stopPropagation();
              data.onOpenRef?.(data.openRef!);
            }}
            style={{
              pointerEvents: "auto",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 3,
              border: `1px solid ${colors.stroke}`,
              borderRadius: 6,
              background: "var(--color-card)",
              color: colors.ink,
              cursor: "pointer",
            }}
          >
            <FileText size={12} />
          </button>
        )}
        {data.collapseRef && data.onOpenRef && (
          <button
            type="button"
            className="nodrag nopan"
            aria-label={data.collapseLabel}
            data-tooltip={data.collapseLabel}
            onClick={(event) => {
              event.stopPropagation();
              data.onOpenRef?.(data.collapseRef!);
            }}
            style={{
              pointerEvents: "auto",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 3,
              border: `1px solid ${colors.stroke}`,
              borderRadius: 6,
              background: "var(--color-card)",
              color: colors.ink,
              cursor: "pointer",
            }}
          >
            <ChevronsDownUp size={12} />
          </button>
        )}
      </div>
    </div>
  );
}
