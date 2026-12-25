// @vitest-environment jsdom
// 削除の項目に「下の段は残る」件数が出ることのテスト。

import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { LocaleProvider, t } from "../../i18n";
import type { GraphiumDocument } from "../../lib/document-types";
import { ProposalDiffPanel } from "./ProposalDiffPanel";
import { computeProposalDiff, summarizeProposalDiff } from "./proposal-diff";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const para = (id: string, children: any[] = []): any => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text: id, styles: {} }],
  children,
});

const doc = (blocks: any[]) =>
  ({ title: "t", pages: [{ id: "p", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }] }) as unknown as GraphiumDocument;

afterEach(cleanup);

describe("ProposalDiffPanel — 下の段が残る件数", () => {
  const mine = doc([para("P", [para("c1", [para("c2")])]), para("z")]);
  const theirs = doc([para("c1", [para("c2")]), para("z")]);
  const diff = computeProposalDiff({ base: mine, mine, theirs });

  const show = (selected: Set<string>) =>
    render(
      <LocaleProvider>
        <ProposalDiffPanel
          diff={diff}
          summary={summarizeProposalDiff(diff)}
          hasBase
          selectable
          selected={selected}
        />
      </LocaleProvider>,
    );

  it("削除の項目に、残るブロックの数を出す", () => {
    show(new Set(["block:P"]));
    expect(screen.getByTestId("proposal-diff-kept-below").textContent).toBe(
      t("proposal.diff.keptBelow", { count: "2" }),
    );
  });
});

describe("ProposalDiffPanel — 表のセルの行き先", () => {
  const text = (t: string) => ({ type: "text", text: t, styles: {} });
  const link = (t: string, href: string) => ({ type: "link", href, content: [text(t)] });
  const table = (rows: any[][][]) => ({
    id: "t1",
    type: "table",
    props: {},
    content: {
      type: "tableContent",
      rows: rows.map((cells) => ({ cells: cells.map((content) => ({ type: "tableCell", props: {}, content })) })),
    },
    children: [],
  });
  const head = [[text("name")], [text("source")]];

  it("行き先だけの差し替えは前後の行き先を、追加した行は行き先を出す", () => {
    const mine = doc([table([head, [[text("A")], [link("paper", "https://example.com/old")]]])]);
    const theirs = doc([
      table([
        head,
        [[text("A")], [link("paper", "https://example.com/new")]],
        [[text("B")], [text("see "), link("data", "https://example.com/b")]],
      ]),
    ]);
    const diff = computeProposalDiff({ base: mine, mine, theirs });
    render(
      <LocaleProvider>
        <ProposalDiffPanel diff={diff} summary={summarizeProposalDiff(diff)} hasBase />
      </LocaleProvider>,
    );
    expect(screen.getAllByTestId("proposal-diff-link").map((el) => el.textContent)).toEqual([
      " (→ https://example.com/old)",
      " (→ https://example.com/new)",
      " (data → https://example.com/b)",
    ]);
  });

  it("画像のファイルだけが違うセルは、前と後に印を添える", () => {
    const image = (fileId: string) => ({ type: "inlineImage", props: { fileId, name: "n.png" } });
    const mine = doc([table([head, [[text("A")], [image("f1")]]])]);
    const theirs = doc([table([head, [[text("A")], [image("f2")]]])]);
    const diff = computeProposalDiff({ base: mine, mine, theirs });
    render(
      <LocaleProvider>
        <ProposalDiffPanel diff={diff} summary={summarizeProposalDiff(diff)} hasBase />
      </LocaleProvider>,
    );
    const marked = screen.getAllByText(`[image: n.png] ${t("proposal.diff.otherImage")}`);
    expect(marked).toHaveLength(2);
  });

  const shownDestinations = (mine: GraphiumDocument, theirs: GraphiumDocument) => {
    const diff = computeProposalDiff({ base: mine, mine, theirs });
    render(
      <LocaleProvider>
        <ProposalDiffPanel diff={diff} summary={summarizeProposalDiff(diff)} hasBase />
      </LocaleProvider>,
    );
    return screen.getAllByTestId("proposal-diff-link").map((el) => el.textContent);
  };

  it("削除する行にあった行き先を出す", () => {
    // 行の識別子があり、案の側の行には無いので、削除と追加の項目になる
    const first = (identity?: string) => [
      { type: "text", text: "A", styles: identity ? { tableRowIdentity: identity } : {} },
    ];
    const mine = doc([table([head, [first("r1"), [link("paper", "https://example.com/gone")]]])]);
    const theirs = doc([table([head, [first(), [text("paper")]]])]);
    expect(shownDestinations(mine, theirs)).toEqual([" (→ https://example.com/gone)"]);
  });

  it("削除する列は、見出しとセルの行き先を出す", () => {
    const mine = doc([
      table([
        [[text("name")], [link("source", "https://example.com/head")]],
        [[text("A")], [link("paper", "https://example.com/cell")]],
      ]),
    ]);
    const theirs = doc([table([[[text("name")]], [[text("A")]]])]);
    expect(shownDestinations(mine, theirs)).toEqual([
      " (→ https://example.com/head)",
      " (→ https://example.com/cell)",
    ]);
  });
});

describe("ProposalDiffPanel — 親を外している追加", () => {
  const mine = doc([para("a")]);
  const theirs = doc([para("a"), para("n", [para("x")])]);
  const diff = computeProposalDiff({ base: mine, mine, theirs });

  const box = (selected: Set<string>, id: string) => {
    cleanup();
    render(
      <LocaleProvider>
        <ProposalDiffPanel
          diff={diff}
          summary={summarizeProposalDiff(diff)}
          hasBase
          selectable
          selected={selected}
        />
      </LocaleProvider>,
    );
    return screen.getByTestId(`proposal-select-${id}`) as HTMLInputElement;
  };

  it("下の段は押せない。親を入れると押せる", () => {
    expect(box(new Set(), "block:x").disabled).toBe(true);
    expect(box(new Set(), "block:n").disabled).toBe(false);
    expect(box(new Set(["block:n"]), "block:x").disabled).toBe(false);
  });
});
