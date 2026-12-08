// @vitest-environment jsdom
// チャートの案を実物の図で出すところ（表の集め方・after の読み書き・カードでの選び直し）
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../../i18n";
import type { ChatEditProposal } from "../../../lib/document-types";

// 図そのもの（ECharts）は描かず、渡された設定と、選び直しの口だけを見る
vi.mock("../../../blocks/chart/preview", () => ({
  ChartPreview: ({ config, onChange }: { config: { chartType: string }; onChange?: (c: unknown) => void }) => (
    <div data-testid="preview" data-type={config.chartType}>
      {onChange && (
        <button type="button" onClick={() => onChange({ ...config, chartType: "scatter" })}>
          to-scatter
        </button>
      )}
    </div>
  ),
}));

const { EditProposalCard } = await import("./EditProposalCard");
const { chartCardTables, newChartConfigOf, withNewChartConfig } = await import("./chart-style");

afterEach(cleanup);

const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => [{ type: "text", text: c, styles: {} }]) })) },
  children: [],
});

const config = (series: object[], over: object = {}) => JSON.stringify({ chartType: "line", series, ...over });

describe("chartCardTables", () => {
  const blocks = [table("t1", [["x", "y"], ["1", "2"], ["2", "4"]]), table("t2", [["a", "b"], ["0", "1"]])];

  it("案の系列が参照する表だけを、見出しと行で返す", () => {
    const out = chartCardTables(blocks, [config([{ sourceBlockId: "t1", xColumn: "x", yColumn: "y" }])]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("t1");
    expect(out[0].data.headers).toEqual(["x", "y"]);
    expect(out[0].data.rows).toEqual([["1", "2"], ["2", "4"]]);
  });

  it("素材の CSV と、文書に無い表・読めない案は含めない", () => {
    const out = chartCardTables(blocks, [
      config([{ sourceBlockId: "asset:abc", xColumn: "x", yColumn: "y" }, { sourceBlockId: "gone", xColumn: "x", yColumn: "y" }]),
      "{not json",
    ]);
    expect(out).toEqual([]);
  });
});

describe("新しいチャートの案の after", () => {
  const after = JSON.stringify({ type: "chart", props: { config: config([{ sourceBlockId: "t1", xColumn: "x", yColumn: "y" }]) } });

  it("設定を取り出し、選び直した設定で作り直す（ほかの項目はそのまま）", () => {
    expect(newChartConfigOf(after)).toContain('"sourceBlockId":"t1"');
    const next = withNewChartConfig(after, '{"chartType":"bar"}');
    expect(JSON.parse(next)).toEqual({ type: "chart", props: { config: '{"chartType":"bar"}' } });
  });

  it("チャートでない・読めない after は null", () => {
    expect(newChartConfigOf(JSON.stringify({ type: "image", props: { config: "{}" } }))).toBeNull();
    expect(newChartConfigOf("{")).toBeNull();
    expect(newChartConfigOf(undefined)).toBeNull();
  });
});

describe("カードでの選び直し", () => {
  const chartTables = [{ id: "t1", label: "表", data: { headers: ["x", "y"], rows: [["1", "2"]] } }];
  const proposal: ChatEditProposal = {
    id: "p",
    target: { kind: "note", id: "n1", title: "ノート" },
    changes: [
      {
        id: "c1",
        op: "block",
        blockId: "t1",
        before: "",
        after: JSON.stringify({ type: "chart", props: { config: config([{ sourceBlockId: "t1", xColumn: "x", yColumn: "y" }]) } }),
      },
    ],
  };
  const renderCard = (props: Partial<Parameters<typeof EditProposalCard>[0]>) =>
    render(
      <LocaleProvider>
        <EditProposalCard proposal={proposal} statuses={{}} onApply={() => {}} onDecline={() => {}} {...props} />
      </LocaleProvider>,
    );

  it("表が渡されれば図を出し、選び直すと作り直した after を返す", () => {
    const onEditAfter = vi.fn();
    renderCard({ chartTables, onEditAfter });
    expect(screen.getByTestId("preview").getAttribute("data-type")).toBe("line");
    fireEvent.click(screen.getByText("to-scatter"));
    expect(onEditAfter).toHaveBeenCalledTimes(1);
    const [id, after] = onEditAfter.mock.calls[0];
    expect(id).toBe("c1");
    expect(JSON.parse(newChartConfigOf(after)!).chartType).toBe("scatter");
  });

  it("選び直した after を出し、反映済みの案は選び直せない", () => {
    const edited = JSON.stringify({ type: "chart", props: { config: config([{ sourceBlockId: "t1", xColumn: "x", yColumn: "y" }], { chartType: "bar" }) } });
    renderCard({ chartTables, onEditAfter: () => {}, afterOverrides: { c1: edited }, statuses: { c1: "applied" } });
    expect(screen.getByTestId("preview").getAttribute("data-type")).toBe("bar");
    expect(screen.queryByText("to-scatter")).toBeNull();
  });

  it("表が無ければ図は出さず、使う列の箇条を出す（これまでどおり）", () => {
    renderCard({});
    expect(screen.queryByTestId("preview")).toBeNull();
    expect(screen.getByText("Data it draws")).toBeTruthy();
  });
});

describe("カードで選び直した見た目の案を反映する", () => {
  it("図の型と Y 列を選び直した after も、今の文書と照らして反映できる", async () => {
    const { applyEditChange } = await import("./edit-ops");
    const before = config([{ sourceBlockId: "t1", xColumn: "x", yColumn: "y" }]);
    const blocks = [
      table("t1", [["x", "y", "z"], ["1", "2", "3"]]),
      { id: "c", type: "chart", props: { config: before }, content: undefined, children: [] },
    ];
    const edited = config([{ sourceBlockId: "t1", xColumn: "x", yColumn: "z" }], { chartType: "scatter" });
    const r = applyEditChange(blocks, { op: "chart", blockId: "c", before, after: edited });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const saved = JSON.parse(r.blocks.find((b: { id: string }) => b.id === "c").props.config);
    expect(saved.chartType).toBe("scatter");
    expect(saved.series[0].yColumn).toBe("z");
  });

  it("表に無い列へ選び直した after は反映しない", async () => {
    const { applyEditChange } = await import("./edit-ops");
    const before = config([{ sourceBlockId: "t1", xColumn: "x", yColumn: "y" }]);
    const blocks = [
      table("t1", [["x", "y"], ["1", "2"]]),
      { id: "c", type: "chart", props: { config: before }, content: undefined, children: [] },
    ];
    const edited = config([{ sourceBlockId: "t1", xColumn: "x", yColumn: "nope" }]);
    expect(applyEditChange(blocks, { op: "chart", blockId: "c", before, after: edited }).ok).toBe(false);
  });
});

describe("選び直した after の持ち方（controller）", () => {
  it("未決の変更の after を覚え、反映に使う案に当てる（チャートの案だけ）", async () => {
    const { setEditedAfter, withEditedAfters } = await import("./controller");
    const p: ChatEditProposal = {
      id: "px",
      target: { kind: "note", id: "n1", title: "ノート" },
      changes: [
        { id: "cx-chart", op: "chart", blockId: "c", before: "{}", after: '{"chartType":"line"}' },
        { id: "cx-text", op: "replace", blockId: "b", before: "a", after: "b" },
      ],
    };
    setEditedAfter("cx-chart", '{"chartType":"scatter"}');
    setEditedAfter("cx-text", "書き換えてはいけない");
    const out = withEditedAfters(p);
    expect(out.changes[0].after).toBe('{"chartType":"scatter"}');
    expect(out.changes[1].after).toBe("b");
  });
});
