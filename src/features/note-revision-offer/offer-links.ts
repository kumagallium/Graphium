// 改訂案が足した「@題」の行を、つながりとして記録する形にする（純粋な関数）。
//
// 題だけでも開けるが、記録が無いと、相手の題が変わったときや同じ題のノートがあるときに追えず、
// グラフの線にもならない。案のファイルは MCP のほかからも書けるので、見えている題と、手元のノートの
// 題が同じときだけ記録する（別のノートへこっそりつながない）。

import type { BlockLink } from "../../lib/block-link-types";
import type { NoteRevisionOffer } from "./offer-file";

type NoteRef = { noteId: string; title: string; wikiKind?: string; source?: string };

function blockIds(blocks: readonly any[], out: Map<string, any> = new Map()): Map<string, any> {
  for (const b of blocks ?? []) {
    if (!b || typeof b !== "object") continue;
    if (typeof b.id === "string") out.set(b.id, b);
    if (Array.isArray(b.children)) blockIds(b.children, out);
  }
  return out;
}

/** 取り込みで新しく入った行のぶんだけ、張るリンクを返す */
export function adoptedOfferLinks(
  offer: Pick<NoteRevisionOffer, "links">,
  before: readonly any[],
  after: readonly any[],
  notes: readonly NoteRef[],
): { link: BlockLink; label: string }[] {
  if (!offer.links?.length) return [];
  const had = blockIds(before);
  const now = blockIds(after);
  // 1 つの行に 1 本だけ
  const once = new Map(offer.links.map((l) => [l.blockId, l]));
  return [...once.values()].flatMap(({ blockId, noteId }) => {
    const block = now.get(blockId);
    const note = notes.find((n) => n.noteId === noteId);
    if (!block || had.has(blockId) || !note?.title || !Array.isArray(block.content)) return [];
    const shown = block.content.some((c: any) => c?.type === "text" && c.styles?.textColor === "blue" && c.text === `@${note.title}`);
    if (!shown) return [];
    return [{
      label: note.title,
      link: {
        id: crypto.randomUUID(),
        sourceBlockId: blockId,
        targetBlockId: "",
        targetNoteId: noteId,
        type: "reference",
        layer: "knowledge",
        createdBy: "ai",
        // 取り込みを元に戻したら、記録も外れる（回答の反映と同じ扱い）
        fromAnswer: note.wikiKind || note.source === "ai" ? "knowledge" : "record",
      } as BlockLink,
    }];
  });
}
