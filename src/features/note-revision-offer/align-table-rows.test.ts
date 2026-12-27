// 案の表の行を、元の表の行と対応させる（1 セルの直しが、全部の行の入れ替えに見えないように）
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { normalizeTableRowIdentities, tableRowIdentityOfCell } from "../../lib/table-row-identity";
import { applyProposalChanges } from "../sharing/proposal-apply";
import { computeProposalDiff } from "../sharing/proposal-diff";
import { defaultProposalSelection } from "../sharing/proposal-selection";
import { offerDocs } from "./offer-docs";
import type { NoteRevisionOffer } from "./offer-file";

const table = (rows: string[][]) => ({
  id: "t", type: "table", props: {}, children: [],
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => (c ? [{ type: "text", text: c, styles: {} }] : [])) })) },
});
const doc = (rows: string[][]) =>
  ({ version: 5, title: "題", pages: [{ id: "p", title: "題", blocks: [table(rows)], labels: {}, provLinks: [], knowledgeLinks: [] }] }) as unknown as GraphiumDocument;
const offer = (base: any[], proposed: string[][]) =>
  ({ base: { title: "題", blocks: base }, proposed: { title: "題", blocks: [table(proposed)] } }) as unknown as NoteRevisionOffer;
const diffOf = (o: NoteRevisionOffer, mine: GraphiumDocument) => {
  const docs = offerDocs(o, mine);
  return { diff: computeProposalDiff({ base: docs.base, mine, theirs: docs.theirs }), theirs: docs.theirs };
};
const cellsOf = (o: NoteRevisionOffer, mine: GraphiumDocument) =>
  diffOf(o, mine).diff.blocks.flatMap((b) => b.cells ?? []).map((c) => [c.kind, c.by]);

const ROWS = [["パン", "分"], ["A", "25"], ["B", "20"]];
const FIXED = [["パン", "分"], ["A", "28"], ["B", "20"]];

describe("改訂案の表の行の対応", () => {
  it("保存済みの表の 1 セルを直す案は、1 セルの変更になる。取り込んでも行の識別子は残る", () => {
    const mine = normalizeTableRowIdentities(doc(ROWS));
    const o = offer(mine.pages[0].blocks, FIXED);
    expect(cellsOf(o, mine)).toEqual([["cellModified", "theirs"]]);
    const { diff, theirs } = diffOf(o, mine);
    const next = applyProposalChanges({ mine, theirs, diff, selected: defaultProposalSelection(diff) }).doc;
    const ids = (d: GraphiumDocument) => (d.pages[0].blocks[0] as any).content.rows.map((r: any) => tableRowIdentityOfCell(r.cells[0]));
    expect(ids(next)).toEqual(ids(mine));
  });

  it("識別子が付く前のノートへの案でも、食い違いに見えない", () => {
    expect(cellsOf(offer([table(ROWS)], FIXED), normalizeTableRowIdentities(doc(ROWS)))).toEqual([["cellModified", "theirs"]]);
  });

  it("足した行・消した行は、その行だけが出る", () => {
    const mine = normalizeTableRowIdentities(doc(ROWS));
    expect(cellsOf(offer(mine.pages[0].blocks, [["パン", "分"], ["A", "25"], ["C", "30"]]), mine).map(([k]) => k).sort()).toEqual(["rowAdded", "rowRemoved"]);
  });

  it("先頭列の文字が重なる行・先頭列が別の列になった表では、対応させない", () => {
    const same = normalizeTableRowIdentities(doc([["パン", "分"], ["A", "25"], ["A", "20"]]));
    expect(cellsOf(offer(same.pages[0].blocks, [["パン", "分"], ["A", "28"], ["A", "20"]]), same).some(([k]) => k === "rowAdded")).toBe(true);
    const mine = normalizeTableRowIdentities(doc(ROWS));
    expect(cellsOf(offer(mine.pages[0].blocks, [["番号", "分"], ["A", "25"], ["B", "20"]]), mine).some(([k]) => k === "rowAdded")).toBe(true);
  });
});
