// 古い案（取り込み済みの版より前を元にした案）を取り込むときの扱い。
// 2026-12-17、同じ表を replace する案を 2 つ続けて取り込むと、2 つ目が表の行の追加になり、表が二重になった。
import { describe, it, expect } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { applyRevisionEdits } from "../../mcp/note-revision-offer";
import { markdownToBlocks, type Block } from "../../mcp/markdown-to-blocks";
import { computeProposalDiff } from "../sharing/proposal-diff";
import { defaultProposalSelection, toggleProposalSelection } from "../sharing/proposal-selection";
import { applyProposalChanges } from "../sharing/proposal-apply";
import { isStaleOffer } from "./NoteRevisionOffersPanel";
import { docFromOfferPage } from "./offer-docs";

const doc = (blocks: Block[]): GraphiumDocument =>
  ({ version: 3, title: "t", pages: [{ id: "p1", title: "t", blocks }] }) as unknown as GraphiumDocument;

/** 案を取り込む（パネルと同じ組み立て・既定の選択） */
function prepare(mine: GraphiumDocument, base: Block[], proposed: Block[]) {
  const baseDoc = docFromOfferPage(mine, { title: "t", blocks: base } as never);
  const theirs = docFromOfferPage(mine, { title: "t", blocks: proposed } as never);
  const diff = computeProposalDiff({ base: baseDoc, mine, theirs });
  const selected = defaultProposalSelection(diff, { holdTableStructureOnConflict: true });
  return { diff, theirs, selected };
}

function tableRows(d: GraphiumDocument): string[] {
  const t = (d.pages[0].blocks as any[]).find((b) => b.type === "table");
  return t.content.rows.map((r: any) => r.cells.map((c: any) => (c.content ?? c).map((i: any) => i.text).join("")).join("|"));
}

describe("古い AI の改訂案の取り込み", () => {
  const base = markdownToBlocks("題の段落\n\n| 項目 | 値 |\n|---|---|\n| a | 1 |\n| b | 2 |\n\n終わりの段落");
  const tableId = (base.find((b: any) => b.type === "table") as any).id as string;
  const firstId = (base[0] as any).id as string;
  const offerA = applyRevisionEdits(base, [
    { op: "replace", blockId: tableId, markdown: "| 項目 | 値 |\n|---|---|\n| x | 10 |\n| y | 20 |" },
    { op: "replace", blockId: firstId, markdown: "題の段落 A" },
  ]).blocks;
  const offerB = applyRevisionEdits(base, [
    { op: "replace", blockId: tableId, markdown: "| 項目 | 値 |\n|---|---|\n| p | 100 |\n| q | 200 |" },
    { op: "replace", blockId: firstId, markdown: "題の段落 B" },
  ]).blocks;

  function adoptA(): GraphiumDocument {
    const mine = doc(base);
    const a = prepare(mine, base, offerA);
    expect(isStaleOffer(a.diff)).toBe(false);
    return applyProposalChanges({ mine, theirs: a.theirs, diff: a.diff, selected: a.selected }).doc;
  }

  it("1 つ目の案は、そのまま表を置き換える", () => {
    expect(tableRows(adoptA())).toEqual(["項目|値", "x|10", "y|20"]);
  });

  it("2 つ目（古い案）は、既定のままでは表が二重にならない", () => {
    const afterA = adoptA();
    const b = prepare(afterA, base, offerB);
    expect(isStaleOffer(b.diff)).toBe(true);
    const r = applyProposalChanges({ mine: afterA, theirs: b.theirs, diff: b.diff, selected: b.selected });
    expect(tableRows(r.doc)).toEqual(["項目|値", "x|10", "y|20"]);
    // 両方で変わった段落も既定では選ばない（先に取り込んだ方が残る）
    expect(JSON.stringify(r.doc.pages[0].blocks[0])).toContain("題の段落 A");
  });

  it("2 つ目の表にしたいときは、表の丸ごと置き換えを選べる", () => {
    const afterA = adoptA();
    const b = prepare(afterA, base, offerB);
    const table = b.diff.blocks.find((c) => c.kind === "table")!;
    const selected = toggleProposalSelection(b.diff, b.selected, table.id);
    const r = applyProposalChanges({ mine: afterA, theirs: b.theirs, diff: b.diff, selected });
    expect(tableRows(r.doc)).toEqual(["項目|値", "p|100", "q|200"]);
  });

  it("共有の「変更の提案」の既定（指定なし）は今まで通り", () => {
    const afterA = adoptA();
    const baseDoc = docFromOfferPage(afterA, { title: "t", blocks: base } as never);
    const theirs = docFromOfferPage(afterA, { title: "t", blocks: offerB } as never);
    const diff = computeProposalDiff({ base: baseDoc, mine: afterA, theirs });
    const table = diff.blocks.find((c) => c.kind === "table")!;
    const rowAdds = (table.cells ?? []).filter((c) => c.kind === "rowAdded").map((c) => c.id);
    const selected = defaultProposalSelection(diff);
    expect(rowAdds.every((id) => selected.has(id))).toBe(true);
  });
});
