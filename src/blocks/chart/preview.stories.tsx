// チャートのプレビュー（ChartPreview）のストーリー。
// ノートの外（チャットの案のカード・MCP Apps）で、ノートのチャートと同じ図を描けるかと、
// 図の型・列を選び直す欄の見た目を確かめる。データはパン作りの見本。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import "../../app.css";
import { DEFAULT_CHART_CONFIG, type ChartBlockConfig } from "./chart-config";
import { ChartPreview, type ChartPreviewTable } from "./preview";

const fermentation: ChartPreviewTable = {
  id: "tbl-ferment",
  label: "発酵の記録",
  data: {
    headers: ["経過時間 (分)", "体積・加水 70% (mL)", "体積・加水 75% (mL)", "室温 (℃)"],
    rows: [
      ["0", "310", "305", "26"],
      ["15", "340", "350", "26"],
      ["30", "385", "410", "27"],
      ["45", "430", "470", "27"],
      ["60", "470", "520", "27"],
      ["75", "505", "555", "28"],
      ["90", "520", "570", "28"],
    ],
  },
};

/** 加水率ごとに何回か焼いた記録（箱ひげ図用。1 行 = 1 回） */
const repeats: ChartPreviewTable = {
  id: "tbl-repeats",
  label: "焼き上がりの記録",
  data: {
    headers: ["加水率", "焼き上がりの高さ (cm)"],
    rows: [
      ["70%", "11.2"], ["70%", "11.8"], ["70%", "10.9"], ["70%", "11.5"], ["70%", "12.0"],
      ["75%", "12.4"], ["75%", "13.1"], ["75%", "12.0"], ["75%", "12.8"], ["75%", "13.6"],
      ["80%", "12.9"], ["80%", "11.7"], ["80%", "13.8"], ["80%", "12.2"], ["80%", "14.1"],
    ],
  },
};

const baking: ChartPreviewTable = {
  id: "tbl-bake",
  label: "焼成の記録",
  data: {
    headers: ["焼き時間 (分)", "中心温度 (℃)"],
    rows: [
      ["0", "28"],
      ["5", "45"],
      ["10", "68"],
      ["15", "86"],
      ["20", "95"],
      ["25", "97"],
    ],
  },
};

const lineConfig: ChartBlockConfig = {
  ...DEFAULT_CHART_CONFIG,
  chartType: "line",
  series: [
    { sourceBlockId: fermentation.id, xColumn: "経過時間 (分)", yColumn: "体積・加水 70% (mL)" },
    { sourceBlockId: fermentation.id, xColumn: "経過時間 (分)", yColumn: "体積・加水 75% (mL)" },
  ],
};

function Adjustable({ initial, tables }: { initial: ChartBlockConfig; tables: ChartPreviewTable[] }) {
  const [config, setConfig] = useState(initial);
  return <ChartPreview config={config} tables={tables} onChange={setConfig} />;
}

const meta: Meta<typeof ChartPreview> = {
  title: "Chart/ChartPreview",
  component: ChartPreview,
  parameters: { layout: "padded" },
};
export default meta;
type Story = StoryObj<typeof ChartPreview>;

/** 図だけ（調整の欄なし）。ノートのチャートと同じ描き方になる */
export const ReadOnly: Story = {
  render: () => (
    <div style={{ width: 520 }}>
      <ChartPreview config={lineConfig} tables={[fermentation]} />
    </div>
  ),
};

/** 調整の欄つき。図の型と X・Y の列を選び直すと、その場で描き直す */
export const Adjustable_: Story = {
  name: "Adjustable",
  render: () => (
    <div style={{ width: 520 }}>
      <Adjustable initial={lineConfig} tables={[fermentation]} />
    </div>
  ),
};

/** 2 つの表から 1 本ずつ。系列ごとに列の欄が並ぶ */
export const TwoTables: Story = {
  render: () => (
    <div style={{ width: 520 }}>
      <Adjustable
        initial={{
          ...DEFAULT_CHART_CONFIG,
          chartType: "scatter",
          series: [
            { sourceBlockId: fermentation.id, xColumn: "経過時間 (分)", yColumn: "体積・加水 75% (mL)" },
            { sourceBlockId: baking.id, xColumn: "焼き時間 (分)", yColumn: "中心温度 (℃)" },
          ],
        }}
        tables={[fermentation, baking]}
      />
    </div>
  ),
};

/** 箱ひげ図（加水率ごと）。X の列の欄は出ない */
export const BoxByGroup: Story = {
  render: () => (
    <div style={{ width: 520 }}>
      <Adjustable
        initial={{
          ...DEFAULT_CHART_CONFIG,
          chartType: "box",
          series: [{ sourceBlockId: repeats.id, xColumn: "", yColumn: "焼き上がりの高さ (cm)", groupColumn: "加水率" }],
        }}
        tables={[repeats]}
      />
    </div>
  ),
};

/** 読めない列（数値でない）を選んだとき */
export const NoData: Story = {
  render: () => (
    <div style={{ width: 520 }}>
      <Adjustable
        initial={{ ...lineConfig, series: [{ sourceBlockId: repeats.id, xColumn: "焼き上がりの高さ (cm)", yColumn: "加水率" }] }}
        tables={[repeats]}
      />
    </div>
  ),
};

/**
 * 置き先に入った姿（見本）: チャットの右パネルの幅（約 360px）の案のカードに入れたところ。
 * カードの枠と見出し・ボタンは配置を見るための仮のもの（本物の EditProposalCard へは次の段で入れる）
 */
export const InChatCard: Story = {
  render: () => (
    <div style={{ width: 360 }} className="rounded-lg border border-border bg-card p-3 text-sm shadow-sm">
      <p className="pb-2 text-xs font-medium text-foreground">新しいチャートの案 · 発酵の記録の下に追加</p>
      <Adjustable initial={lineConfig} tables={[fermentation]} />
      <div className="flex justify-end gap-2 pt-3">
        <button type="button" className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted">
          閉じる
        </button>
        <button type="button" className="rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground">
          反映
        </button>
      </div>
    </div>
  ),
};
