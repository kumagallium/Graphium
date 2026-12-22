// 修正案カードのストーリー
// - ノートへの複数の変更（未決）: 各行の「反映」「やめる」と、下の「すべて反映」
// - 反映済み・やめた・古い が混ざった状態（反映済みがあれば「元に戻す」）
// - スキルへの 1 件の書き換え（「すべて反映」は出ない）
// - 追加と削除
// - 計算式の書き直し案をチャットの列に置いた姿（長い行で列がはみ出さない）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { LocaleProvider } from "@/i18n";
import type { ChatEditProposal } from "../../../lib/document-types";
import { EditProposalCard, type EditProposalStatus } from "./EditProposalCard";
import { EditProposalList } from "./EditProposalList";
import type { ChartCardTable } from "./chart-style";

const NOTE: ChatEditProposal = {
  id: "p1",
  target: { kind: "note", id: "n1", title: "全粒粉 30% の食パン（2 回目）" },
  reason: "温度と時間を表の値にそろえ、こね上げ温度の記録が抜けていたので足します。",
  changes: [
    {
      id: "c1",
      op: "replace",
      before: "一次発酵: 30℃ で 50 分",
      after: "一次発酵: 28℃ で 60 分（表の条件に合わせた）",
      blockId: "x",
    },
    {
      id: "c2",
      op: "insert",
      before: "こね: 低速 3 分 → 中速 8 分",
      after: "こね上げ温度: 26℃",
      blockId: "x",
    },
    {
      id: "c3",
      op: "delete",
      before: "（メモ）あとで温度を確認する",
      blockId: "x",
    },
  ],
};

const SKILL: ChatEditProposal = {
  id: "p2",
  target: { kind: "skill", id: "s1", title: "実験ノートの書き方" },
  reason: "条件を表にまとめる指示を足し、出典の書き方を 1 つにそろえます。",
  changes: [
    {
      id: "c1",
      op: "replace",
      before: "- 条件は本文に書く\n- 出典は文末に書く",
      after: "- 条件（温度・時間・雰囲気）は表にまとめる\n- 出典は [Source: \"題\"] の形で、使った文の直後に書く",
      blockId: "x",
    },
  ],
};

// チャートの見た目の提案（前後の props.config から「変わる点」を作る。列の割り当ての変更は別枠で目立つ）
const chartConfig = (over: object, series: object) =>
  JSON.stringify({ chartType: "line", series: [series], ...over });
const CHART: ChatEditProposal = {
  id: "p3",
  target: { kind: "note", id: "n1", title: "測定 3 回目" },
  reason: "横軸を逆向きにし、誤差の列を足します。",
  changes: [
    {
      id: "c1",
      op: "chart",
      blockId: "x",
      before: chartConfig({}, { sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta" }),
      after: chartConfig(
        { xAxisDetail: { inverse: true }, yAxisName: "level", aspect: "wide" },
        { sourceBlockId: "t1", xColumn: "alpha", yColumn: "gamma", errorColumn: "delta", lineType: "dashed" },
      ),
    },
  ],
};

// マニュアルの図（英語 UI・パン作りの世界観）。scripts/manual-screenshots-chart-types.mjs で撮る
const CHART_BREAD: ChatEditProposal = {
  id: "p4",
  target: { kind: "note", id: "n1", title: "Whole wheat loaf, second bake" },
  reason: "Adds the standard deviation as error bars and draws the line in table order.",
  changes: [
    {
      id: "c1",
      op: "chart",
      blockId: "x",
      before: chartConfig({ yAxisName: "Height (mm)" }, { sourceBlockId: "t1", xColumn: "time_min", yColumn: "height_mean_mm" }),
      after: chartConfig(
        { yAxisName: "Dough height (mm)", xAxisName: "Time (min)", aspect: "wide" },
        { sourceBlockId: "t1", xColumn: "time_min", yColumn: "height_mean_mm", errorColumn: "height_sd_mm", connect: "data" },
      ),
    },
  ],
};

// 新しいチャートを足す提案（op: "block"）。使う列と、既定から変える見た目が出る
const NEW_CHART: ChatEditProposal = {
  id: "p5",
  target: { kind: "note", id: "n1", title: "測定 3 回目" },
  reason: "測定の曲線を上に、目印の位置を下に細い縦線で並べます。",
  changes: [
    {
      id: "c1",
      op: "block",
      blockId: "t1",
      before: "",
      after: JSON.stringify({
        type: "chart",
        props: {
          config: JSON.stringify({
            chartType: "line",
            xAxisName: "position",
            panels: { rows: 2, cols: 1, joinVertical: true, joinHorizontal: false, showPanelLabels: false, labelPosition: "top-left" },
            series: [
              { sourceBlockId: "t1", xColumn: "alpha", yColumn: "beta", showSymbol: false },
              { sourceBlockId: "t2", xColumn: "delta", yColumn: "epsilon", showSymbol: false, type: "bar", barWidth: "line", panelIndex: 1 },
            ],
          }),
        },
      }),
    },
  ],
};

// マニュアルの図（英語 UI・パン作りの世界観）。scripts/manual-screenshots-chart-types.mjs で撮る。
// 同じ設定のチャートを、同じスクリプトが本物のアプリに入れて撮る（chart-curve-and-lines.png）
const NEW_CHART_BREAD: ChatEditProposal = {
  id: "p6",
  target: { kind: "note", id: "n1", title: "Whole wheat loaf, second bake" },
  reason: "Draws the oven temperature on top and each burst of steam below as a thin line, on one time axis.",
  changes: [
    {
      id: "c1",
      op: "block",
      blockId: "t1",
      before: "",
      after: JSON.stringify({
        type: "chart",
        props: {
          config: JSON.stringify({
            chartType: "line",
            xAxisName: "Time (min)",
            panels: { rows: 2, cols: 1, joinVertical: true, joinHorizontal: false, showPanelLabels: false, labelPosition: "top-left" },
            series: [
              { sourceBlockId: "t1", xColumn: "time_min", yColumn: "oven_temp_C", showSymbol: false },
              { sourceBlockId: "t2", xColumn: "time_min", yColumn: "steam_ml", type: "bar", barWidth: "line", panelIndex: 1 },
            ],
          }),
        },
      }),
    },
  ],
};

// 実物の図で描くための表（パン作りの見本）。t1 = 焼成の記録、t2 = スチームの記録
const BREAD_TABLES: ChartCardTable[] = [
  {
    id: "t1",
    label: "Bake log",
    data: {
      headers: ["time_min", "oven_temp_C", "height_mean_mm", "height_sd_mm"],
      rows: [
        ["0", "250", "42", "1.2"],
        ["5", "246", "55", "1.8"],
        ["10", "238", "71", "2.1"],
        ["15", "231", "83", "2.4"],
        ["20", "226", "88", "2.0"],
        ["25", "223", "89", "1.7"],
        ["30", "221", "89", "1.6"],
      ],
    },
  },
  {
    id: "t2",
    label: "Steam log",
    data: {
      headers: ["time_min", "steam_ml"],
      rows: [
        ["0", "30"],
        ["2", "20"],
        ["8", "15"],
      ],
    },
  },
];

function Interactive({
  initial,
  initialStatuses = {},
  chartTables,
}: {
  initial: ChatEditProposal;
  initialStatuses?: Record<string, EditProposalStatus>;
  chartTables?: ChartCardTable[];
}) {
  const [statuses, setStatuses] = useState(initialStatuses);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const set = (ids: string[], status: EditProposalStatus) =>
    setStatuses((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, status])) }));
  return (
    <EditProposalCard
      proposal={initial}
      statuses={statuses}
      onApply={(ids) => set(ids, "applied")}
      onDecline={(ids) => set(ids, "declined")}
      onUndo={(ids) => set(ids, "pending")}
      onOpenTarget={() => {}}
      chartTables={chartTables}
      afterOverrides={overrides}
      onEditAfter={chartTables ? (id, after) => setOverrides((prev) => ({ ...prev, [id]: after })) : undefined}
    />
  );
}

const meta: Meta = {
  title: "Molecules/EditProposalCard",
  decorators: [
    (Story) => (
      <LocaleProvider>
        <div style={{ padding: 24, width: 420, background: "var(--paper)" }}>
          <Story />
        </div>
      </LocaleProvider>
    ),
  ],
};
export default meta;

type Story = StoryObj;

export const NoteChanges: Story = { render: () => <Interactive initial={NOTE} /> };

export const MixedStatus: Story = {
  render: () => (
    <Interactive initial={NOTE} initialStatuses={{ c1: "applied", c2: "stale", c3: "declined" }} />
  ),
};

export const SkillRewrite: Story = { render: () => <Interactive initial={SKILL} /> };

export const ChartStyle: Story = { render: () => <Interactive initial={CHART} /> };

export const ChartStyleManual: Story = {
  name: "Manual (English, bread world)",
  render: () => <Interactive initial={CHART_BREAD} chartTables={BREAD_TABLES} />,
};

export const NewChart: Story = { render: () => <Interactive initial={NEW_CHART} /> };

export const NewChartManual: Story = {
  name: "Manual new chart (English, bread world)",
  render: () => <Interactive initial={NEW_CHART_BREAD} chartTables={BREAD_TABLES} />,
};

export const ChartStyleApplied: Story = {
  render: () => <Interactive initial={CHART} initialStatuses={{ c1: "applied" }} />,
};

/** 新しいチャートの案を、実物の図で（図の型・列をその場で選び直せる） */
export const NewChartWithPreview: Story = {
  render: () => <Interactive initial={NEW_CHART_BREAD} chartTables={BREAD_TABLES} />,
};

/** 見た目の変更の案を、変わった後の実物の図で（変わる点の箇条はその下に残る） */
export const ChartStyleWithPreview: Story = {
  render: () => <Interactive initial={CHART_BREAD} chartTables={BREAD_TABLES} />,
};

/** 反映済みの案は、図だけ（選び直しの欄は出ない） */
export const NewChartAppliedWithPreview: Story = {
  render: () => <Interactive initial={NEW_CHART_BREAD} chartTables={BREAD_TABLES} initialStatuses={{ c1: "applied" }} />,
};

/** 計算ブロックの式の書き直し（長い行を含む）。チャートと同じ測定のデモ（パン作りの世界観） */
const CALC_REWRITE: ChatEditProposal = {
  id: "p-calc",
  target: { kind: "note", id: "n1", title: "全粒粉 30% の食パン（2 回目）" },
  reason: "焼成温度ごとの膨らみを、生地の水分量でそろえて比べられるようにします。",
  changes: [
    {
      id: "c1",
      op: "calc",
      blockId: "calc-1",
      before: [
        "# 膨らみの比",
        "h0 = col(\"Bake log second round with whole wheat\", \"#Height before baking/(cm)\") * 1 cm",
        "h1 = col(\"Bake log second round with whole wheat\", \"#Height after baking/(cm)\") * 1 cm",
        "rise = h1 / h0",
      ].join("\n"),
      after: JSON.stringify({
        name: "水分量でそろえた膨らみの比",
        source: [
          "# 生地の水分量でそろえる。水分量は仮の値です。手元の生地に合わせて置き換えてください（この計算では温度によらず一定としています）",
          "water = 0.72",
          "h0 = col(\"Bake log second round with whole wheat\", \"#Height before baking/(cm)\") * 1 cm",
          "h1 = col(\"Bake log second round with whole wheat\", \"#Height after baking/(cm)\") * 1 cm",
          "rise_per_water = (h1 / h0) / water",
        ].join("\n"),
      }),
    },
  ],
};

/**
 * チャットの回答の下に置いたときの姿。メッセージ列（items-start の flex 列・狭い幅）に、
 * 実物の EditProposalList で置く。長い式の行で列が横にはみ出さないことを見る
 */
export const CalcRewriteInChatColumn: Story = {
  render: () => (
    <div data-testid="chat-column" className="flex flex-col items-start overflow-x-auto" style={{ width: 360 }}>
      <div className="max-w-[90%] rounded-lg bg-muted px-3 py-2 text-sm">式を書き直す案です。下のカードから適用できます。</div>
      <EditProposalList proposals={[CALC_REWRITE]} />
    </div>
  ),
};

// Python ブロックを足す提案（op: "block"、type: "python"）。コードと、名前で使う表、動かないことの注記が出る
const NEW_PYTHON: ChatEditProposal = {
  id: "p-py",
  target: { kind: "note", id: "n1", title: "パン教室の材料費（見本）" },
  reason: "材料の表から、教室ごとの合計の表を作ります。",
  changes: [
    {
      id: "c1",
      op: "block",
      blockId: "t-materials",
      before: "",
      after: JSON.stringify({
        type: "python",
        props: {
          tables: ["t-materials"],
          code: [
            "import pandas as pd",
            "# 材料の表を読み、金額を数にする",
            'df = pd.DataFrame(tables["材料"])',
            'df["金額"] = pd.to_numeric(df["金額"], errors="coerce")',
            "# 教室ごとに合計し、新しい表にする",
            'summary = df.groupby("教室", as_index=False)["金額"].sum()',
            'tables["教室ごとの合計"] = summary',
            "print(summary)",
          ].join("\n"),
        },
      }),
    },
  ],
};

/** チャットの列に置いた、Python を足す案（実物の EditProposalList で） */
export const NewPythonInChatColumn: Story = {
  render: () => (
    <div className="flex flex-col items-start overflow-x-auto" style={{ width: 360 }}>
      <div className="max-w-[90%] rounded-lg bg-muted px-3 py-2 text-sm">教室ごとの合計の表を作る Python の案です。</div>
      <EditProposalList proposals={[NEW_PYTHON]} />
    </div>
  ),
};
