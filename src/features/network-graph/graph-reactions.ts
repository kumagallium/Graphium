// グラフ（近接グラフ・全体グラフ）にリアクションの印を掛ける。
//
// 印は cytoscape のクラスの付け外しだけで表す（配置は動かさない）。見た目は graph-theme.ts の
// reactionMarkStyles。リアクションが付く対象はナレッジ（wiki:）とメモ（memo:）だけ。

import type cytoscape from "cytoscape";
import { reactionTargetForWiki, type ReactionTarget } from "../reactions/reaction-store";
import type { ReactionValue } from "../reactions/ReactionButtons";
import { ownGet } from "../../lib/own-table";

type ReactionMap = Readonly<Record<ReactionTarget, readonly ReactionValue[]>>;

/** 印のクラス名（納得 = 輪 / ワクワク = 灯り / dim = リアクションの無いものを引く） */
export const REACTION_CLASS: Record<ReactionValue, string> = {
  convinced: "reaction-convinced",
  spark: "reaction-spark",
};
const DIM_CLASS = "reaction-dim";
const ALL_CLASSES = `${REACTION_CLASS.convinced} ${REACTION_CLASS.spark} ${DIM_CLASS}`;

/**
 * グラフのノードに対応するリアクションの対象。付けられない（ノート・素材・まとめノードなど）は null。
 * wiki ノードは id が素の noteId、メモは id が `memo:<captureId>`（`memos:` のまとめは対象外）。
 */
export function reactionTargetForGraphNode(id: string, isWiki: boolean): ReactionTarget | null {
  if (isWiki) return reactionTargetForWiki(id);
  if (id.startsWith("memo:")) return id;
  return null;
}

/** 表示中のノードのどれかにリアクションが付いているか */
export function graphHasReactions(nodes: readonly { id: string; isWiki?: boolean }[], reactions: ReactionMap): boolean {
  return nodes.some((n) => {
    const target = reactionTargetForGraphNode(n.id, !!n.isWiki);
    return target !== null && (ownGet(reactions, target)?.length ?? 0) > 0;
  });
}

/**
 * 今のリアクションを cy に掛け直す。毎回、前の印を全部外してから付ける（付け外しだけ。配置は動かさない）。
 * dimOthers が true のときは、リアクションの無いノードと、その端につながる線を引く。
 * 見えないダミー（cluster-hub / cluster-edge）には触らない。
 */
export function applyReactionMarks(cy: cytoscape.Core, reactions: ReactionMap, opts: { dimOthers: boolean }): void {
  cy.batch(() => {
    cy.nodes().forEach((n) => {
      if (n.hasClass("cluster-hub")) return;
      n.removeClass(ALL_CLASSES);
      const target = reactionTargetForGraphNode(n.id(), !!n.data("isWiki"));
      const kinds = target ? ownGet(reactions, target) ?? [] : [];
      for (const k of kinds) n.addClass(REACTION_CLASS[k]);
      if (opts.dimOthers && kinds.length === 0) n.addClass(DIM_CLASS);
    });
    cy.edges().forEach((e) => {
      if (e.hasClass("cluster-edge")) return;
      e.removeClass(DIM_CLASS);
      if (opts.dimOthers && (e.source().hasClass(DIM_CLASS) || e.target().hasClass(DIM_CLASS))) e.addClass(DIM_CLASS);
    });
  });
}
