// 切り取って貼った（移した）ときに、コピーでは運ばないものを付け直す（メイン・サイドピーク共通）。
//
// 移しただけなら、表の名前・列の設定、画像のラベル、切り取りの外との線は元のまま残るのが当然。
// 一方、元のブロックが残っている（切り取りを取り消した・2 回目の貼り付け・文の一部の切り取り）
// ときに付け直すと二重になるので、コピーと同じ扱いにする。

import type { BlockLink } from "../block-link/link-types";
import type { MediaInlineLabel, TableMeta } from "../../lib/document-types";
import { ownGet } from "../../lib/own-table";
import type { GraphiumClipboardPayload } from "./clipboard";

export type CutMoveTarget = {
  noteId: string | null;
  getAllLinks: () => readonly BlockLink[];
  addLink: (link: Omit<BlockLink, "id">) => unknown;
  setTableMeta: (blockId: string, meta: TableMeta) => void;
  setMediaLabel: (blockId: string, entry: MediaInlineLabel) => void;
};

// 切り取り 1 回ぶんを貼った先の id。残っている間の貼り直しは 2 つ目なのでコピー扱いにする
// （貼り付けを取り消して消えていれば、もう一度移せる）
const pastedCuts = new Map<string, string[]>();

/**
 * @param idMap 切り取り前の id → 貼った先の id
 * @returns 移した画像の物の entityId（本文の値の付き先を保つため、印の再発番に渡す）
 */
export function applyCutMove(
  editor: any,
  payload: GraphiumClipboardPayload,
  idMap: ReadonlyMap<string, string>,
  target: CutMoveTarget,
): Map<string, string> {
  const kept = new Map<string, string>();
  const move = payload.move;
  if (!move || !editor) return kept;
  if (pastedCuts.get(move.token)?.some((id) => editor.getBlock?.(id))) return kept;

  const cut = new Set(payload.blockIds);
  /** 元が本文から無くなっていて、貼った先があるブロック */
  const moved = new Map([...idMap].filter(([from]) => cut.has(from) && !editor.getBlock?.(from)));
  if (moved.size === 0) return kept;
  pastedCuts.set(move.token, [...moved.values()]);
  const sameNote = move.noteId === target.noteId;

  for (const [from, to] of moved) {
    const meta = move.tableMeta && ownGet(move.tableMeta, from);
    if (meta) {
      // 行とノートの紐付けは、別のノートへは持ち出さない
      const { noteLinks, ...rest } = meta;
      target.setTableMeta(to, sameNote && noteLinks ? meta : rest);
    }
    const media = move.mediaLabels && ownGet(move.mediaLabels, from);
    if (media) {
      target.setMediaLabel(to, media);
      kept.set(media.entityId, media.entityId);
    }
  }

  const end = (id: string): string | null =>
    cut.has(id) ? (moved.get(id) ?? null) : editor.getBlock?.(id) ? id : null;
  const existing = target.getAllLinks();
  for (const { id: _id, ...link } of move.links) {
    const source = end(link.sourceBlockId);
    // ほかのノートを指す線の行き先は、そのまま。別のノートへ貼ったときは作らない
    if (link.targetNoteId && !(move.noteId !== null && sameNote)) continue;
    const dest = link.targetNoteId ? link.targetBlockId : end(link.targetBlockId);
    if (!source || !dest || !sameNote) continue;
    if (existing.some((l) => l.sourceBlockId === source && l.targetBlockId === dest && l.type === link.type)) continue;
    target.addLink({ ...link, sourceBlockId: source, targetBlockId: dest });
  }
  return kept;
}
