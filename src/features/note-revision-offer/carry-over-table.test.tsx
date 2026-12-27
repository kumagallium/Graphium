// @vitest-environment jsdom
// AI の改訂案で表を置き換えても、案が書けないリンク・画像・行の識別子は元のまま残る。

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { applyRevisionEdits } from "../../mcp/note-revision-offer";
import { applyProposalChanges } from "../sharing/proposal-apply";
import { computeProposalDiff } from "../sharing/proposal-diff";
import { defaultProposalSelection } from "../sharing/proposal-selection";
import { carryOverTableExtras } from "./carry-over-table";
import { NoteRevisionOffersPanel } from "./NoteRevisionOffersPanel";
import { type AdoptRevisionOfferRequest } from "./offer-docs";
import type { NoteRevisionOffer } from "./offer-file";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const txt = (text: string, identity?: string) => ({
  type: "text",
  text,
  styles: identity ? { tableRowIdentity: identity } : {},
});
const link = (text: string, href: string) => ({ type: "link", href, content: [txt(text)] });
const table = (rows: any[][][]): any => ({
  id: "t1",
  type: "table",
  props: {},
  content: {
    type: "tableContent",
    rows: rows.map((cells) => ({ cells: cells.map((content) => ({ type: "tableCell", props: {}, content })) })),
  },
  children: [],
});
const doc = (blocks: any[]): GraphiumDocument =>
  ({
    version: 6,
    title: "n",
    pages: [{ id: "main", title: "n", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-12-01T00:00:00Z",
    modifiedAt: "2026-12-01T00:00:00Z",
  }) as unknown as GraphiumDocument;

/** 見出しのリンク・先頭列が空の行のリンク・識別子のある行のリンク・画像 */
const BASE = [
  table([
    [[link("名前", "https://example.com/head")], [txt("出典")]],
    [[], [link("paper", "https://example.com/keep")]],
    [[txt("B", "r2")], [link("p2", "https://example.com/p2")]],
    [[txt("C", "r3")], [txt("図"), { type: "inlineImage", props: { fileId: "f1", name: "n.png" } }]],
  ]),
];

/** MCP と同じ経路で、表を Markdown で置き換えた案を作る */
const propose = (markdown: string) =>
  applyRevisionEdits(BASE as any, [{ op: "replace", blockId: "t1", markdown }]).blocks as any[];

const SAME = "| 名前 | 出典 |\n| --- | --- |\n|  | paper |\n| B | p2 |\n| C | 図 |";

function adopt(proposed: any[]) {
  const mine = doc(BASE);
  const theirs = doc(carryOverTableExtras(BASE, proposed) as any[]);
  const diff = computeProposalDiff({ base: doc(BASE), mine, theirs });
  const selected = defaultProposalSelection(diff, { holdTableStructureOnConflict: true });
  const result = applyProposalChanges({ mine, theirs, diff, selected });
  return { diff, rows: (result.doc.pages[0].blocks[0] as any).content.rows as any[] };
}

const contents = (rows: any[]) => rows.map((r) => r.cells.map((c: any) => c.content));

describe("carryOverTableExtras", () => {
  it("文字が同じ置き換えは、違いにならない", () => {
    const { diff, rows } = adopt(propose(SAME));
    expect(diff.blocks).toEqual([]);
    expect(contents(rows)).toEqual(contents(BASE[0].content.rows));
  });

  it("1 つのセルを直した案でも、ほかのセルのリンク・画像は残る", () => {
    const { diff, rows } = adopt(propose(SAME.replace("| paper |", "| paper |").replace("| B | p2 |", "| B | p3 |")));
    expect(diff.blocks[0].cells!.map((c) => c.kind).sort()).toEqual(["rowAdded", "rowRemoved"]);
    const all = JSON.stringify(rows);
    expect(all).toContain("https://example.com/head");
    expect(all).toContain("https://example.com/keep");
    expect(all).toContain('"fileId":"f1"');
    expect(all).toContain("p3");
  });

  it("案が書いたリンクは項目になり、ほかの行は元のまま", () => {
    const { diff, rows } = adopt(propose(SAME.replace("| paper |", "| [paper](https://example.com/new) |")));
    expect(diff.blocks[0].cells).toHaveLength(1);
    expect(diff.blocks[0].cells![0]).toMatchObject({ kind: "cellModified", by: "theirs" });
    expect(rows[1].cells[1].content).toEqual([link("paper", "https://example.com/new")]);
    expect(contents(rows).slice(2)).toEqual(contents(BASE[0].content.rows).slice(2));
  });

  it("文字を直したセルは、案の中身になる", () => {
    const { rows } = adopt(propose(SAME.replace("| paper |", "| paper 改 |")));
    expect(rows[1].cells[1].content).toEqual([txt("paper 改")]);
  });
});

describe("carryOverTableExtras — 別の行の行き先を付けない", () => {
  const head = [[txt("sample")], [txt("ref")], [txt("value")]];
  const row = (first: any[], href: string, value: string) => [first, [link("paper", href)], [txt(value)]];
  const plain = (first: string, value: string, ref = "paper") => [
    first ? [txt(first)] : [],
    [txt(ref)],
    [txt(value)],
  ];
  const one = "https://example.com/one";
  const two = "https://example.com/two";
  const sameLabel = [table([head, row([txt("A", "r1")], one, "10"), row([txt("A", "r2")], two, "20")])];
  const noLabel = [table([head, row([], one, "10"), row([], two, "20")])];
  const carried = (base: any[], rows: any[][][]) =>
    JSON.stringify(carryOverTableExtras(base, [table([head, ...rows])]));

  it("同じ文字の行が 2 つある表で、片方を消してもう片方を直す", () => {
    expect(carried(sameLabel, [plain("A", "21")])).not.toContain("https://");
  });

  it("同じ文字の行を並べ替えて直す", () => {
    expect(carried(sameLabel, [plain("A", "21"), plain("A", "11")])).not.toContain("https://");
  });

  it("先頭列が空の表で、上に行を足して値を直す", () => {
    const rows = [plain("", "5", "new"), plain("", "11"), plain("", "21")];
    expect(carried(noLabel, rows)).not.toContain("https://");
  });

  it("先頭列が空の表で、片方を消してもう片方を直す", () => {
    expect(carried(noLabel, [plain("", "21")])).not.toContain("https://");
  });

  it("案の側だけに同じ文字の行が増えたら、引き継がない", () => {
    const base = [table([head, row([txt("A", "r1")], one, "10")])];
    expect(carried(base, [plain("A", "99"), plain("A", "11")])).not.toContain("https://");
  });

  it("案が先頭に列を足したら、値を直した行には引き継がない", () => {
    const base = [table([head, row([txt("A", "r1")], one, "10"), row([txt("B", "r2")], two, "20")])];
    const proposed = table([
      [[txt("no")], ...head],
      [[txt("B")], ...plain("A", "11")],
      [[txt("A")], ...plain("B", "21")],
    ]);
    expect(JSON.stringify(carryOverTableExtras(base, [proposed]))).not.toContain("https://");
  });

  it("文字が 1 行ずつなら、直した行の変えていないセルは行き先が残る", () => {
    const base = [table([head, row([txt("A")], one, "10"), row([txt("B")], two, "20")])];
    const [result] = carryOverTableExtras(base, [table([head, plain("B", "21"), plain("A", "11")])]) as any[];
    expect(result.content.rows[1].cells[1].content).toEqual([link("paper", two)]);
    expect(result.content.rows[2].cells[1].content).toEqual([link("paper", one)]);
  });

  const withHead = (names: string[], ...rows: any[][][]) => table([names.map((n) => (n ? [txt(n)] : [])), ...rows]);

  it("値の列の見出しを変えて並べ替えても、比べる列が同じ行どうしでは付けない", () => {
    const proposed = withHead(["sample", "ref", "value (K)"], plain("A", "20"), plain("A", "10"));
    expect(JSON.stringify(carryOverTableExtras(sameLabel, [proposed]))).not.toContain("https://");
  });

  it("値の列を落として行を消しても、比べる列が同じ行どうしでは付けない", () => {
    const proposed = withHead(["sample", "ref"], [[txt("A")], [txt("paper")]]);
    expect(JSON.stringify(carryOverTableExtras(sameLabel, [proposed]))).not.toContain("https://");
  });

  it("値の列の見出しを変えても、比べる列の文字が 1 行ずつなら行き先と識別子が残る", () => {
    const base = [table([head, row([txt("A", "r1")], one, "10"), row([txt("B", "r2")], two, "20")])];
    const proposed = withHead(["sample", "ref", "value (K)"], plain("B", "20"), plain("A", "10"));
    const [result] = carryOverTableExtras(base, [proposed]) as any[];
    expect(result.content.rows[1].cells.slice(0, 2).map((c: any) => c.content)).toEqual([
      [txt("B", "r2")],
      [link("paper", two)],
    ]);
    expect(result.content.rows[2].cells[1].content).toEqual([link("paper", one)]);
  });

  it("比べる列が同じ行が複数でも、行き先がすべて同じなら行き先と識別子が残る", () => {
    const base = [table([head, row([txt("A", "r1")], one, "10"), row([txt("A", "r2")], one, "20")])];
    const proposed = withHead(["sample", "ref", "value (K)"], plain("A", "10"), plain("A", "20"));
    const [result] = carryOverTableExtras(base, [proposed]) as any[];
    expect(result.content.rows.slice(1).map((r: any) => r.cells.slice(0, 2).map((c: any) => c.content))).toEqual([
      [[txt("A", "r1")], [link("paper", one)]],
      [[txt("A", "r2")], [link("paper", one)]],
    ]);
  });

  it("比べる列が同じ行が複数で行き先が違えば、引き継がない", () => {
    const proposed = withHead(["sample", "ref", "value (K)"], plain("A", "10"), plain("A", "20"));
    expect(JSON.stringify(carryOverTableExtras(sameLabel, [proposed]))).not.toContain("https://");
  });

  it("先頭列の見出し名を変えただけなら、行き先が残る", () => {
    const base = [table([head, row([txt("A", "r1")], one, "10"), row([txt("B", "r2")], two, "20")])];
    const proposed = withHead(["sample name", "ref", "value"], plain("A", "10"), plain("B", "25"));
    const [result] = carryOverTableExtras(base, [proposed]) as any[];
    expect(result.content.rows[1].cells[1].content).toEqual([link("paper", one)]);
    expect(result.content.rows[2].cells[1].content).toEqual([link("paper", two)]);
  });

  it("見出しが空の先頭列に、見出しの空の番号列を足したら引き継がない", () => {
    const names = ["", "ref", "value"];
    const base = [withHead(names, row([txt("1")], one, "10"), row([txt("2")], two, "20"))];
    const proposed = withHead(
      ["", ...names],
      [[txt("1")], [txt("x")], [txt("paper")], [txt("20")]],
      [[txt("2")], [txt("y")], [txt("paper")], [txt("10")]],
    );
    expect(JSON.stringify(carryOverTableExtras(base, [proposed]))).not.toContain("https://");
  });

  it("見出しが空の先頭列でも、列を足していなければ行き先が残る", () => {
    const names = ["", "ref", "value"];
    const base = [withHead(names, row([txt("1")], one, "10"), row([txt("2")], two, "20"))];
    const [result] = carryOverTableExtras(base, [withHead(names, plain("1", "11"), plain("2", "20"))]) as any[];
    expect(result.content.rows[1].cells[1].content).toEqual([link("paper", one)]);
    expect(result.content.rows[2].cells[1].content).toEqual([link("paper", two)]);
  });
});

describe("NoteRevisionOffersPanel — 表の置き換え", () => {
  afterEach(() => cleanup());

  it("取り込みに渡す案は、元のリンクを引き継いでいる", async () => {
    const offer: NoteRevisionOffer = {
      version: 1,
      id: "rev-1",
      noteId: "n1",
      client: "Claude",
      offeredAt: "2026-12-08T09:00:00Z",
      base: { title: "n", blocks: BASE },
      proposed: { title: "n", blocks: propose(SAME.replace("| paper |", "| paper 改 |")) },
      summary: { replaced: 1, inserted: 0, deleted: 0, titleChanged: false },
    };
    const onAdopt = vi.fn(async (_req: AdoptRevisionOfferRequest) => ({ applied: 1, skipped: [] }));
    render(
      <LocaleProvider>
        <NoteRevisionOffersPanel offers={[offer]} resolveMine={async () => doc(BASE)} onAdopt={onAdopt} onDismiss={vi.fn()} />
      </LocaleProvider>,
    );
    const button = await screen.findByTestId("note-ai-revision-adopt");
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(onAdopt).toHaveBeenCalledTimes(1));
    const req = onAdopt.mock.calls[0][0];
    const result = applyProposalChanges(req);
    const all = JSON.stringify(result.doc.pages[0].blocks);
    expect(all).toContain("https://example.com/head");
    expect(all).toContain("https://example.com/p2");
    expect(all).toContain("paper 改");
  });
});
