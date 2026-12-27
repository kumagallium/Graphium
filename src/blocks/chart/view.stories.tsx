// チャートブロックのストーリー
// 記録テーブル（頭痛ダイアリー想定のサンプルデータ）を参照して描画する様子と、
// 複数テーブルの重ね描き・テーブル未選択のプレースホルダを目視確認する。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { Component, useState, type ReactNode } from "react";
import { SandboxEditor } from "../../base/editor";
import { chartBlock } from "./index";
import "../../app.css";
// SandboxEditor は note-app と同じ Context 群を要求する（step のストーリーと同じ理由）
import {
  LabelStoreProvider,
  ProvLabelsEnabledProvider,
} from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { TableMetaStoreProvider } from "../../features/table-meta/store";
import { MediaInlineLabelProvider } from "../../features/inline-label/media-store";
import { BlockAlignmentProvider } from "../../features/block-alignment/store";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { DEFAULT_CHART_CONFIG, type ChartBlockConfig, type ChartSeriesConfig } from "./chart-config";
import { ChartSettingsPanel } from "./chart-settings";
import { __setChartTypeProviderForTest } from "./chart-type-store";
import type { TableData } from "./chart-data";
import { primeAssetText } from "./asset-source";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 16, color: "#c26356", fontSize: 13 }}>
          <strong>描画エラー:</strong> {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

function EditorProviders({ children }: { children: ReactNode }) {
  return (
    <ProvLabelsEnabledProvider enabled={false}>
      <LabelStoreProvider>
        <LinkStoreProvider>
          <TableMetaStoreProvider>
            <MediaInlineLabelProvider>
              <BlockAlignmentProvider>
                <AiAssistantProvider aiAvailable={false}>{children}</AiAssistantProvider>
              </BlockAlignmentProvider>
            </MediaInlineLabelProvider>
          </TableMetaStoreProvider>
        </LinkStoreProvider>
      </LabelStoreProvider>
    </ProvLabelsEnabledProvider>
  );
}

const cell = (text: string) => [{ type: "text", text, styles: {} }];

/** 頭痛ダイアリー想定のサンプル記録テーブル（id 固定でチャートから参照する） */
function diaryTable(id: string) {
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [cell("日時"), cell("痛み"), cell("薬(錠)"), cell("気圧"), cell("メモ")] },
        { cells: [cell("2026-08-05 08:00"), cell("2"), cell("0"), cell("1015"), cell("")] },
        { cells: [cell("2026-08-06 07:30"), cell("6"), cell("1"), cell("1008"), cell("寝不足")] },
        { cells: [cell("2026-08-07 21:00"), cell("3"), cell("0"), cell("1013"), cell("")] },
        { cells: [cell("2026-08-08 09:10"), cell("4"), cell("1"), cell("1010"), cell("")] },
        { cells: [cell("2026-08-09 08:15"), cell("7"), cell("2"), cell("998"), cell("台風接近")] },
        { cells: [cell("2026-08-10 10:00"), cell("5"), cell("1"), cell("1002"), cell("")] },
        { cells: [cell("2026-08-11 07:45"), cell("2"), cell("0"), cell("1012"), cell("")] },
      ],
    },
  };
}

/** 別テーブル: 睡眠ログ（複数テーブル重ね描きのデモ用） */
function sleepTable(id: string) {
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [cell("日時"), cell("睡眠(h)")] },
        { cells: [cell("2026-08-05 08:00"), cell("7.5")] },
        { cells: [cell("2026-08-06 07:30"), cell("4.5")] },
        { cells: [cell("2026-08-07 21:00"), cell("7")] },
        { cells: [cell("2026-08-08 09:10"), cell("6")] },
        { cells: [cell("2026-08-09 08:15"), cell("5")] },
        { cells: [cell("2026-08-10 10:00"), cell("6.5")] },
        { cells: [cell("2026-08-11 07:45"), cell("8")] },
      ],
    },
  };
}

/**
 * XRD パターン想定のサンプル（2θ × 強度）。
 * ピークをガウス形で足して 10〜60° を 0.5° 刻みで作る。試料ごとに強度の桁を
 * 変えてあり、規格化しないと段の高さが揃わないことが見える。
 */
function xrdTable(id: string, peaks: Array<[number, number]>, background: number) {
  // Math.random だとストーリーを開くたび形が変わるので、決定的な擬似ノイズにする
  const noiseAt = (x: number) => {
    const v = Math.sin(x * 12.9898) * 43758.5453;
    return v - Math.floor(v);
  };
  const rows = [];
  for (let x = 10; x <= 60; x += 0.5) {
    let y = background * (0.8 + 0.4 * noiseAt(x));
    for (const [center, height] of peaks) {
      y += height * Math.exp(-((x - center) ** 2) / 0.6);
    }
    rows.push({ cells: [cell(x.toFixed(1)), cell(String(Math.round(y)))] });
  }
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [{ cells: [cell("2θ (deg)"), cell("Intensity")] }, ...rows],
    },
  };
}

type DemoOptions = {
  /** false = 読むだけの画面 */
  editable?: boolean;
  extraTables?: any[];
  /** 既定の頭痛ダイアリーの代わりに置くテーブル群 */
  baseTables?: any[];
  lead?: string;
  /** チャートをテーブルより前に置く（XRD は行数が多く、後ろだと見るのに延々スクロールする） */
  chartFirst?: boolean;
  /**
   * デモ枠の幅(px)を固定する（サイドピークのような狭い場所の再現）。
   * SandboxEditor は左右に 54px の余白を持つので、チャートブロックの幅は
   * この値 − 108 − 枠の padding と border（18）になる
   */
  width?: number;
  /** データのテーブルを隠す（図だけを並べて見るとき。図はテーブルがあれば描ける） */
  hideTables?: boolean;
};

const HIDE_TABLES_CLASS = "chart-demo-hide-tables";
const HIDE_TABLES_CSS = `.${HIDE_TABLES_CLASS} [data-content-type="table"] { display: none; }`;

function chartContent(config: Record<string, unknown>, opts: DemoOptions = {}) {
  const tables = [...(opts.baseTables ?? [diaryTable("diary-table-1")]), ...(opts.extraTables ?? [])];
  const chart = { type: "chart", props: { config: JSON.stringify(config) } };
  return [
    {
      type: "paragraph",
      content: cell(
        opts.lead ?? "頭痛ダイアリー（サンプル）。テーブルを編集するとチャートが追従する。"
      ),
    },
    ...(opts.chartFirst ? [chart, ...tables] : [...tables, chart]),
  ];
}

function ChartDemo({ config, ...opts }: { config: Record<string, unknown> } & DemoOptions) {
  return (
    <EditorProviders>
      {opts.hideTables && <style>{HIDE_TABLES_CSS}</style>}
      <div
        className={opts.hideTables ? HIDE_TABLES_CLASS : undefined}
        style={{
          ...(opts.width !== undefined ? { width: opts.width, flexShrink: 0 } : { maxWidth: 680 }),
          border: "1px solid #e5e7eb",
          borderRadius: 12,
          padding: 8,
        }}
      >
        <SandboxEditor blocks={[chartBlock]} initialContent={chartContent(config, opts)} editable={opts.editable ?? true} />
      </div>
    </EditorProviders>
  );
}

/** XRD スタックのストーリー 3 本で共有する試料・文献パターン */
const XRD_TABLES = [
  // 測定試料: カウント数が数千
  xrdTable(
    "xrd-sample",
    [
      [22.5, 3000],
      [28.3, 8000],
      [31.7, 4500],
      [40.2, 2200],
      [47.8, 1800],
      [55.1, 1200],
    ],
    120
  ),
  // 文献 A: 同じ相。桁が 2 つ小さい（規格化しないと潰れる）
  xrdTable(
    "xrd-ref-a",
    [
      [22.5, 40],
      [28.3, 100],
      [31.7, 62],
      [40.2, 25],
      [47.8, 20],
      [55.1, 14],
    ],
    1
  ),
  // 文献 B: 別の相。ピーク位置が一部ずれ、22.5° の反射を持たない
  xrdTable(
    "xrd-ref-b",
    [
      [26.6, 90],
      [31.7, 30],
      [36.1, 55],
      [47.8, 18],
      [52.4, 40],
    ],
    2
  ),
];

const XRD_LEAD = "XRD の測定パターンと参考文献 2 件を 1 つの図に積んで比べる。";

/** 参考文献の回折線（スティック）: ピーク位置と相対強度だけのスパースな表 */
function xrdStickTable(id: string) {
  const peaks: Array<[number, number]> = [
    [21.4, 12],
    [25.8, 30],
    [33.2, 4],
    [40.1, 100],
    [43.4, 42],
    [48.0, 55],
    [53.6, 3],
    [55.7, 5],
    // 表示範囲（20〜60°）の外にも回折線が続く — 文献データではふつうのこと
    [64.2, 18],
    [71.9, 9],
  ];
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [cell("2theta"), cell("I")] },
        ...peaks.map(([x, y]) => ({ cells: [cell(x.toFixed(1)), cell(String(y))] })),
      ],
    },
  };
}

/**
 * 熱電材料の温度依存性（σ・S・PF・κ）。物理量が違うので 1 枠に重ねられず、
 * 枠を分けて縦軸を保ったまま並べる図の例
 */
function thermoTable(id: string, header: string, at: (t: number) => number) {
  const rows = [];
  for (let temp = 300; temp <= 800; temp += 50) {
    rows.push({ cells: [cell(String(temp)), cell(at(temp).toFixed(2))] });
  }
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [{ cells: [cell("T (K)"), cell(header)] }, ...rows],
    },
  };
}

const THERMO_TABLES = [
  thermoTable("te-sigma", "sigma", (t) => 900 - 0.8 * (t - 300)),
  thermoTable("te-seebeck", "S", (t) => 90 + 0.22 * (t - 300)),
  thermoTable("te-pf", "PF", (t) => 0.6 + 0.0035 * (t - 300) - 0.0000045 * (t - 300) ** 2),
  thermoTable("te-kappa", "kappa", (t) => 3.2 - 0.0026 * (t - 300)),
];

const series = (list: ChartSeriesConfig[]) => list;

const meta: Meta = {
  title: "Blocks/ChartBlock",
  parameters: { layout: "padded" },
};
export default meta;

// 折れ線: 日時 × 痛みの時系列 + キャプション（学術スタイルの基本形）
export const Line: StoryObj = {
  name: "折れ線（日時 × 痛み、キャプション付き）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "diary-table-1", xColumn: "日時", yColumn: "痛み" },
          ]),
          caption: "8月上旬の頭痛強度の推移",
        }}
      />
    </ErrorBoundary>
  ),
};

// 2 系列 + 第 2 軸: 痛み（左軸 0-10）と気圧（右軸 ~1000 hPa）
export const TwoSeriesDualAxis: StoryObj = {
  name: "2 系列・2 軸（痛み左・気圧右）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "diary-table-1", xColumn: "日時", yColumn: "痛み" },
            { sourceBlockId: "diary-table-1", xColumn: "日時", yColumn: "気圧", axis: "right" },
          ]),
          yMin: "0",
          yMax: "10",
          caption: "頭痛強度と気圧の推移",
        }}
      />
    </ErrorBoundary>
  ),
};

// 複数テーブルの重ね描き: 頭痛ダイアリー + 睡眠ログ（eureco の複数ソース統合）
export const TwoTables: StoryObj = {
  name: "2 テーブル重ね（痛み × 睡眠ログ）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        extraTables={[sleepTable("sleep-table-1")]}
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "diary-table-1", xColumn: "日時", yColumn: "痛み" },
            {
              sourceBlockId: "sleep-table-1",
              xColumn: "日時",
              yColumn: "睡眠(h)",
              axis: "right",
              type: "bar",
            },
          ]),
          yMin: "0",
          yMax: "10",
          caption: "頭痛強度と睡眠時間 — 別テーブルからの重ね描き",
        }}
      />
    </ErrorBoundary>
  ),
};

// 分布: 痛みのヒストグラム（ビン連続・白区切り）
export const Histogram: StoryObj = {
  name: "分布（痛みのヒストグラム）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "histogram",
          series: series([
            { sourceBlockId: "diary-table-1", xColumn: "", yColumn: "痛み" },
          ]),
        }}
      />
    </ErrorBoundary>
  ),
};

// 散布図: 気圧 × 痛み（相関を見る）+ グリッド線オン
export const Scatter: StoryObj = {
  name: "散布図（気圧 × 痛み、グリッド線）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "scatter",
          series: series([
            { sourceBlockId: "diary-table-1", xColumn: "気圧", yColumn: "痛み" },
          ]),
          showGridX: true,
          showGridY: true,
        }}
      />
    </ErrorBoundary>
  ),
};

/** 見出しと行を文字列で渡して、チャートが参照するテーブルブロックを作る（合成データ用） */
function plainTable(id: string, headers: string[], rows: string[][]) {
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [headers, ...rows].map((r) => ({ cells: r.map((c) => cell(c)) })),
    },
  };
}

// 誤差棒: 折れ線と散布図に、同じ表の「誤差」列から縦のひげを重ねる（合成データ）
export const ErrorBars: StoryObj = {
  name: "誤差棒（折れ線＋散布図、誤差の列）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        hideTables
        lead="合成データ。系列ごとに「誤差の列」を選ぶと、± の縦のひげが描かれる。"
        baseTables={[
          plainTable(
            "err-table",
            ["x", "a", "a の誤差", "b", "b の誤差"],
            Array.from({ length: 8 }, (_, i) => [
              String(i + 1),
              (2 + i * 0.9 + Math.sin(i) * 0.4).toFixed(2),
              (0.3 + (i % 3) * 0.15).toFixed(2),
              (9 - i * 0.7 + Math.cos(i) * 0.3).toFixed(2),
              (0.2 + (i % 4) * 0.1).toFixed(2),
            ])
          ),
        ]}
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "err-table", xColumn: "x", yColumn: "a", errorColumn: "a の誤差" },
            {
              sourceBlockId: "err-table",
              xColumn: "x",
              yColumn: "b",
              errorColumn: "b の誤差",
              type: "scatter",
            },
          ]),
          xAxisName: "x",
          yAxisName: "y",
        }}
      />
    </ErrorBoundary>
  ),
};

// 行の順につなぐ線＋塗り＋縦横の目盛りを等しく: 往復する線を X で並べ替えずに描く（合成データ）
export const ConnectByRowOrderWithArea: StoryObj = {
  name: "行の順につなぐ線＋線の下を塗る（縦横の目盛りを等しく）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        hideTables
        lead="合成データ。「つなぎ方」を表の行の順にすると、往復する線が崩れない。"
        baseTables={[
          plainTable(
            "loop-table",
            ["x", "y"],
            Array.from({ length: 25 }, (_, i) => {
              const t = (i / 24) * Math.PI * 2;
              return [(Math.cos(t) * 2).toFixed(3), (Math.sin(t) * 1 + 1).toFixed(3)];
            })
          ),
        ]}
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "loop-table", xColumn: "x", yColumn: "y", connect: "data", area: true },
          ]),
          equalAspect: true,
          xAxisName: "x",
          yAxisName: "y",
        }}
      />
    </ErrorBoundary>
  ),
};

// 凡例をグラフ内（右上）に置き、縦に並べる
export const InsideLegend: StoryObj = {
  name: "凡例をグラフ内（右上・縦）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "diary-table-1", xColumn: "日時", yColumn: "痛み" },
            { sourceBlockId: "diary-table-1", xColumn: "日時", yColumn: "薬(錠)" },
          ]),
          legendPosition: "inside-top-right",
          legendOrient: "vertical",
        }}
      />
    </ErrorBoundary>
  ),
};

// 散布図の凡例（横並び）。既定の記号枠 50 だとマーカーが枠の中央に来て、
// 前の系列のラベルに寄って見えた（"● S● PF"）。散布図だけの凡例は記号枠を
// 正方形に詰め、マーカーを自分のラベルの手前に置く
export const ScatterLegendTwoSeries: StoryObj = {
  name: "凡例: 散布図 2 系列（横並び）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={THERMO_TABLES}
        lead="散布図の系列が 2 本並ぶ凡例。各マーカーが自分のラベルの側にあること。"
        chartFirst
        config={{
          chartType: "scatter",
          series: series([
            { sourceBlockId: "te-seebeck", xColumn: "T (K)", yColumn: "S", label: "S (µV/K)" },
            {
              sourceBlockId: "te-pf",
              xColumn: "T (K)",
              yColumn: "PF",
              label: "PF (mW/mK²)",
              axis: "right",
              symbol: "emptyCircle",
            },
          ]),
          xAxisName: "T (K)",
        }}
      />
    </ErrorBoundary>
  ),
};

// 折れ線と散布図が混ざる凡例（横並び）。記号枠は折れ線のために 50 のまま、
// 散布図の項目だけマーカーを枠の右端（自分のラベルの手前）に寄せる
export const LegendLineScatterMixed: StoryObj = {
  name: "凡例: 折れ線 + 散布図の混在（横並び）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={THERMO_TABLES}
        lead="折れ線 1 本と散布図 2 本（塗り円・白抜きひし形）の凡例。折れ線のアイコンが潰れず、散布図のマーカーが自分のラベルの側にあること。"
        chartFirst
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "te-seebeck", xColumn: "T (K)", yColumn: "S", label: "S (µV/K)" },
            {
              sourceBlockId: "te-pf",
              xColumn: "T (K)",
              yColumn: "PF",
              label: "PF (mW/mK²)",
              type: "scatter",
              axis: "right",
            },
            {
              sourceBlockId: "te-kappa",
              xColumn: "T (K)",
              yColumn: "kappa",
              label: "κ (W/mK)",
              type: "scatter",
              axis: "right",
              symbol: "emptyDiamond",
            },
          ]),
          xAxisName: "T (K)",
        }}
      />
    </ErrorBoundary>
  ),
};

// 系列スタイル: 線の種類・太さ・マーカーを系列ごとに変える（白黒印刷でも
// 系列を区別できる、論文図の描き分け）
export const SeriesStyles: StoryObj = {
  name: "系列スタイル（線種・太さ・マーカー）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "line",
          series: series([
            {
              sourceBlockId: "diary-table-1",
              xColumn: "日時",
              yColumn: "痛み",
              lineWidth: "thick",
              symbol: "emptyCircle",
              symbolSize: "large",
            },
            {
              sourceBlockId: "diary-table-1",
              xColumn: "日時",
              yColumn: "薬(錠)",
              lineType: "dashed",
              lineWidth: "thin",
              showSymbol: false,
            },
            {
              sourceBlockId: "diary-table-1",
              xColumn: "日時",
              yColumn: "気圧",
              axis: "right",
              lineType: "dotted",
              symbol: "emptyTriangle",
            },
          ]),
          yMin: "0",
          yMax: "10",
          caption: "系列ごとに線の種類・太さ・マーカーを変えた例",
        }}
      />
    </ErrorBoundary>
  ),
};

// 棒の見た目: 幅を広げて積み上げる（同じ軸の棒系列が 1 本に積まれる）
export const StackedBars: StoryObj = {
  name: "棒（幅・積み上げ）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "bar",
          series: series([
            {
              sourceBlockId: "diary-table-1",
              xColumn: "日時",
              yColumn: "痛み",
              barWidth: "wide",
              stacked: true,
            },
            {
              sourceBlockId: "diary-table-1",
              xColumn: "日時",
              yColumn: "薬(錠)",
              barWidth: "wide",
              stacked: true,
            },
          ]),
          caption: "頭痛強度と服薬数を積み上げた例",
        }}
      />
    </ErrorBoundary>
  ),
};

// 複合: 棒（服薬数）に折れ線（痛み）を重ねる。系列ごとの「種類」で切り替える
export const BarLineCombo: StoryObj = {
  name: "複合（棒 + 折れ線）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "bar",
          series: series([
            { sourceBlockId: "diary-table-1", xColumn: "日時", yColumn: "薬(錠)" },
            {
              sourceBlockId: "diary-table-1",
              xColumn: "日時",
              yColumn: "痛み",
              type: "line",
              axis: "right",
            },
          ]),
          yRightMin: "0",
          yRightMax: "10",
          caption: "服薬数（棒）に頭痛強度（折れ線・右軸）を重ねた例",
        }}
      />
    </ErrorBoundary>
  ),
};

// 棒 × 数値 X 軸（自動）: X が数値の列なら、種類を選ばなくても数値軸に載る
export const BarNumericAuto: StoryObj = {
  name: "棒（自動で数値 X 軸）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "bar",
          series: series([{ sourceBlockId: "diary-table-1", xColumn: "気圧", yColumn: "痛み" }]),
          caption: "気圧（数値の X なので自動で数値軸）ごとの頭痛強度",
        }}
      />
    </ErrorBoundary>
  ),
};

// 棒 × 数値 X 軸: 数値軸なので範囲を指定できる（種類は自動のままでもよい）
export const BarValueAxis: StoryObj = {
  name: "棒（数値 X 軸・範囲指定）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "bar",
          series: series([{ sourceBlockId: "diary-table-1", xColumn: "気圧", yColumn: "痛み" }]),
          xAxisKind: "value",
          xMin: "995",
          xMax: "1020",
          caption: "気圧（数値軸・995〜1020 hPa に固定）ごとの頭痛強度",
        }}
      />
    </ErrorBoundary>
  ),
};

// 複合 × オフセット表示: 測定パターン（折れ線）と参考文献の回折線（棒）を積む。
// XRD で文献をスティックで描く定番の形
export const XrdStackWithSticks: StoryObj = {
  name: "オフセット表示 × 複合（測定は折れ線・文献は棒）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={[XRD_TABLES[0], xrdStickTable("xrd-stick")]}
        lead={XRD_LEAD}
        chartFirst
        config={{
          chartType: "line",
          series: series([
            {
              sourceBlockId: "xrd-sample",
              xColumn: "2θ (deg)",
              yColumn: "Intensity",
              label: "測定値",
            },
            {
              sourceBlockId: "xrd-stick",
              xColumn: "2theta",
              yColumn: "I",
              label: "ref",
              type: "bar",
            },
          ]),
          stack: { enabled: true, normalize: "max", gap: 1.15, order: "first-top", labels: "inline" },
          xMin: "20",
          xMax: "60",
          aspect: "wide",
          xAxisName: "2θ (deg)",
          yAxisName: "Intensity (a.u.)",
        }}
      />
    </ErrorBoundary>
  ),
};

// 並ぶ向きを逆にした形。棒は 0 起点でしか描けないので、段の土台を敷かないと
// 上段に来た棒が枠の下端まで伸びてしまう（回帰の見張り）
// 複合 × オフセット表示: 測定パターン（折れ線）と参考文献の回折線（棒）を積む。
// XRD で文献をスティックで描く定番の形
export const XrdStackWithSticksFirstBottom: StoryObj = {
  name: "オフセット表示 × 複合（1 番目を下に）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={[XRD_TABLES[0], xrdStickTable("xrd-stick")]}
        lead={XRD_LEAD}
        chartFirst
        config={{
          chartType: "line",
          series: series([
            {
              sourceBlockId: "xrd-sample",
              xColumn: "2θ (deg)",
              yColumn: "Intensity",
              label: "測定値",
            },
            {
              sourceBlockId: "xrd-stick",
              xColumn: "2theta",
              yColumn: "I",
              label: "ref",
              type: "bar",
            },
          ]),
          stack: { enabled: true, normalize: "max", gap: 1.15, order: "first-bottom", labels: "inline" },
          xMin: "20",
          xMax: "60",
          aspect: "wide",
          xAxisName: "2θ (deg)",
          yAxisName: "Intensity (a.u.)",
        }}
      />
    </ErrorBoundary>
  ),
};

// 未設定: テーブル選択プレースホルダ（スラッシュメニュー挿入直後の状態）
// スタック: XRD の測定 + 文献 2 件。強度の桁が違っても規格化で段の高さが揃う
export const XrdStack: StoryObj = {
  name: "オフセット表示（XRD の測定 × 文献 2 件）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={XRD_TABLES}
        lead={XRD_LEAD}
        chartFirst
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity", label: "測定試料" },
            { sourceBlockId: "xrd-ref-a", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 A" },
            { sourceBlockId: "xrd-ref-b", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 B" },
          ]),
          stack: { enabled: true, normalize: "max", gap: 1.15, order: "first-bottom", labels: "inline" },
          xMin: "10",
          xMax: "60",
          aspect: "wide",
          xAxisName: "2θ (deg)",
          yAxisName: "Intensity (a.u.)",
          caption: "測定パターンと参考文献の比較",
        }}
      />
    </ErrorBoundary>
  ),
};

// 系列ごとの倍率・段位置調整: 弱いパターンを ×3 して読めるようにする
export const XrdStackAdjusted: StoryObj = {
  name: "オフセット表示（倍率 ×3 と段位置の調整）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={XRD_TABLES}
        lead={XRD_LEAD}
        chartFirst
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity", label: "測定試料" },
            // 段の位置を少しだけ持ち上げて、下の段の高いピークから逃がす
            {
              sourceBlockId: "xrd-ref-a",
              xColumn: "2θ (deg)",
              yColumn: "Intensity",
              label: "文献 A",
              offsetAdjust: 0.15,
            },
            // 微弱なパターンを拡大する。拡大するなら上が空いている最上段に置く
            {
              sourceBlockId: "xrd-ref-b",
              xColumn: "2θ (deg)",
              yColumn: "Intensity",
              label: "文献 B (×3)",
              scale: 3,
            },
          ]),
          stack: { enabled: true, normalize: "max", gap: 1.15, order: "first-bottom", labels: "inline" },
          xMin: "10",
          xMax: "60",
          aspect: "wide",
          xAxisName: "2θ (deg)",
          yAxisName: "Intensity (a.u.)",
        }}
      />
    </ErrorBoundary>
  ),
};

// 段ラベルを凡例に出す版（既定の inline との比較用）
export const XrdStackLegendLabels: StoryObj = {
  name: "オフセット表示（段の名前を凡例に）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={XRD_TABLES}
        lead={XRD_LEAD}
        chartFirst
        config={{
          chartType: "line",
          series: series([
            { sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity", label: "測定試料" },
            { sourceBlockId: "xrd-ref-a", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 A" },
            { sourceBlockId: "xrd-ref-b", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 B" },
          ]),
          stack: { enabled: true, normalize: "max", gap: 1.15, order: "first-top", labels: "legend" },
          xMin: "10",
          xMax: "60",
          aspect: "wide",
          yAxisName: "Intensity (a.u.)",
        }}
      />
    </ErrorBoundary>
  ),
};

// 未設定: テーブル選択プレースホルダ（スラッシュメニュー挿入直後の状態）
export const Placeholder: StoryObj = {
  name: "未設定（テーブル選択）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo config={{}} />
    </ErrorBoundary>
  ),
};

// ── 素材のデータを参照先にする ──
// 素材の実体はプロバイダの向こうにあるので、ストーリーでは本文をキャッシュに先出し
// しておく（primeAssetText）。読み方（options）はチャート設定側が持つ。
const REF_ASSET_ID = "story-asset-ref-a";
const REF_ASSET_TEXT = (() => {
  // 装置出力風: 前置き 2 行 + タブ区切りの見出し + データ行（10〜60°）
  const lines = ["# Device Model: XRD-STORY", "# Scan: 10-60 deg"];
  lines.push("2theta\tI");
  const peaks: Array<[number, number]> = [[22.5, 40], [28.3, 100], [31.7, 62], [40.2, 25], [47.8, 20], [55.1, 14]];
  for (let x = 10; x <= 60; x += 0.5) {
    let y = 1;
    for (const [c, h] of peaks) y += h * Math.exp(-((x - c) ** 2) / 0.6);
    lines.push(`${x.toFixed(1)}\t${Math.round(y)}`);
  }
  return lines.join("\n");
})();
const REF_ASSET_OPTIONS = { headerRow: 3, endRow: 104, delimiter: "tab" as const, collapseConsecutive: false };

// 測定はノート内テーブル、文献パターンは素材（別のノートに表を置かずに重ねる形）
export const AssetSourceStack: StoryObj = {
  name: "素材のデータを重ねる（測定＝表・文献＝素材）",
  render: () => {
    primeAssetText(REF_ASSET_ID, REF_ASSET_TEXT);
    return (
      <ErrorBoundary>
        <ChartDemo
          baseTables={[XRD_TABLES[0]]}
          lead="測定パターンはこのノートの表、参考文献のパターンは素材（データ）から直接読んで重ねる。"
          chartFirst
          config={{
            chartType: "line",
            series: series([
              { sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity", label: "測定試料" },
              { sourceBlockId: `asset:${REF_ASSET_ID}`, xColumn: "2theta", yColumn: "I" },
            ]),
            assetSources: [{ fileId: REF_ASSET_ID, fileName: "ref-pattern-A.txt", options: REF_ASSET_OPTIONS }],
            stack: { enabled: true, normalize: "max", gap: 1.15, order: "first-bottom", labels: "inline" },
            xMin: "10",
            xMax: "60",
            aspect: "wide",
            xAxisName: "2θ (deg)",
            yAxisName: "Intensity (a.u.)",
            caption: "測定パターンと素材の文献パターン（段名は素材名）",
          }}
        />
      </ErrorBoundary>
    );
  },
};

// 点が多い素材: 1 系列あたり 4,000 点を超えるので、描画用に間引いて図の下に知らせる。
// 折れ線は区間の最小・最大を残すので、鋭いピーク（日々の変動に乗った突発）も消えない
const MANY_ASSET_ID = "story-asset-many-points";
const MANY_ASSET_TEXT = (() => {
  const lines = ["time_s,temp_c"];
  for (let i = 0; i < 60_000; i++) {
    const spike = i % 9_973 === 0 ? 12 : 0;
    lines.push(`${i},${(20 + 5 * Math.sin(i / 3_000) + spike + (i % 7) * 0.05).toFixed(3)}`);
  }
  return lines.join("\n");
})();
export const AssetSourceManyPoints: StoryObj = {
  name: "点が多い素材（間引いて描き、知らせる）",
  render: () => {
    primeAssetText(MANY_ASSET_ID, MANY_ASSET_TEXT);
    return (
      <ErrorBoundary>
        <ChartDemo
          baseTables={[]}
          lead="60,000 点の素材。描画は 1 系列 4,000 点までに間引き、図の下に間引いて描いていることを出す。"
          config={{
            chartType: "line",
            series: series([{ sourceBlockId: `asset:${MANY_ASSET_ID}`, xColumn: "time_s", yColumn: "temp_c" }]),
            assetSources: [
              {
                fileId: MANY_ASSET_ID,
                fileName: "long-run.csv",
                options: { headerRow: 1, endRow: 60_001, delimiter: "comma" as const, collapseConsecutive: false },
              },
            ],
            xAxisName: "time (s)",
            yAxisName: "temp (°C)",
          }}
        />
      </ErrorBoundary>
    );
  },
};

// 素材が消えた（読めない）: 素材だけを参照する図は「参照先の素材が見つかりません」
export const AssetSourceGone: StoryObj = {
  name: "素材のデータが見つからない",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={[]}
        lead="参照していた素材が削除された（実体を読めない）ときの表示。"
        config={{
          chartType: "line",
          series: series([{ sourceBlockId: "asset:story-asset-missing", xColumn: "2theta", yColumn: "I" }]),
          assetSources: [
            { fileId: "story-asset-missing", fileName: "deleted.dat", options: REF_ASSET_OPTIONS },
          ],
        }}
      />
    </ErrorBoundary>
  ),
};

// 軸名・凡例の軽量リッチテキスト（*斜体* / ^{上付き} / _{下付き}）。
// 論文図の組版（物理量は斜体、添字は立体、単位は上付き）を目視で確かめる
export const RichTextLabels: StoryObj = {
  name: "リッチテキストの軸名・凡例（斜体・上下付き）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        config={{
          chartType: "line",
          series: series([
            {
              sourceBlockId: "diary-table-1",
              xColumn: "日時",
              yColumn: "痛み",
              label: "\\it{C}_p (H_2O)",
            },
            {
              sourceBlockId: "diary-table-1",
              xColumn: "日時",
              yColumn: "気圧",
              axis: "right",
              label: "10^{-3} \\it{P}",
            },
          ]),
          xAxisName: "2\\it{\\theta} (^o)",
          yAxisName: "\\it{C}_{p} (J g^{-1} K^{-1})",
          yRightAxisName: "\\it{P} (10^{5} Pa)",
          caption: "軸名と凡例に斜体・上付き・下付きを使った図",
        }}
      />
    </ErrorBoundary>
  ),
};

/** 列名に `_` `^` を含むテーブル（記法として読まれないことを見るため） */
function markupLikeColumnTable(id: string) {
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [cell("t_s"), cell("temp_c"), cell("H_2O")] },
        { cells: [cell("0"), cell("21.4"), cell("0.12")] },
        { cells: [cell("10"), cell("34.8"), cell("0.31")] },
        { cells: [cell("20"), cell("48.2"), cell("0.55")] },
        { cells: [cell("30"), cell("55.6"), cell("0.74")] },
        { cells: [cell("40"), cell("58.1"), cell("0.81")] },
      ],
    },
  };
}

// 記法を読むのは人が入力欄に打った文字列だけ、という線引きの目視確認。
// 同じ `H_2O` でも、列名から来たものは字のまま、表示名に書いたものは組まれる
export const ColumnNamesAreNotMarkup: StoryObj = {
  name: "列名は記法として読まない（同じ H_2O の対比）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        extraTables={[markupLikeColumnTable("markup-cols-1")]}
        config={{
          chartType: "line",
          series: series([
            // 表示名を空にすると列名がそのまま凡例に出る（添字にならない）
            { sourceBlockId: "markup-cols-1", xColumn: "t_s", yColumn: "temp_c" },
            // 同じ形の文字列でも、表示名に書けば記法として読まれる
            {
              sourceBlockId: "markup-cols-1",
              xColumn: "t_s",
              yColumn: "H_2O",
              label: "H_2O",
              axis: "right",
            },
          ]),
          caption: "凡例の左は列名のまま、右は表示名に書いたので組まれる",
        }}
      />
    </ErrorBoundary>
  ),
};

// ── 枠の分割（サブプロット）─────────────────────────────────────────
// つなげた縦分割: XRD の測定と文献を別々の枠に置き、隙間なく縦に連結する。
// オフセット表示（1 枠に重ねる）と違い、枠ごとに縦軸の絶対値を保てる
export const PanelsJoinedVertical: StoryObj = {
  name: "枠の分割（2×1・縦につなげる）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={XRD_TABLES}
        lead="測定パターンと参考文献を別々の枠に置き、X 軸を共有して縦につなげる。"
        chartFirst
        config={{
          chartType: "line",
          panels: { rows: 2, cols: 1, joinVertical: true, joinHorizontal: false },
          series: series([
            { sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity", label: "測定試料", panelIndex: 0 },
            { sourceBlockId: "xrd-ref-a", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 A", panelIndex: 1 },
          ]),
          xMin: "10",
          xMax: "60",
          aspect: "wide",
          xAxisName: "2θ (deg)",
          caption: "枠を分けても X 軸は 1 つ",
        }}
      />
    </ErrorBoundary>
  ),
};

// つなげない縦分割: 枠ごとに X 軸を持ち、離して置く
export const PanelsSeparate: StoryObj = {
  name: "枠の分割（2×1・つなげない）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={XRD_TABLES}
        lead="つなげないと枠ごとに X 軸が出て、間隔が空く。"
        chartFirst
        config={{
          chartType: "line",
          panels: { rows: 2, cols: 1, joinVertical: false, joinHorizontal: false },
          series: series([
            { sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity", label: "測定試料", panelIndex: 0 },
            { sourceBlockId: "xrd-ref-a", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 A", panelIndex: 1 },
          ]),
          aspect: "wide",
          xAxisName: "2θ (deg)",
        }}
      />
    </ErrorBoundary>
  ),
};

// 2×2: 物理量の違う 4 枚。縦軸を捨てられないのでオフセット表示では作れない図
export const PanelsMatrix: StoryObj = {
  name: "枠の分割（2×2・4 つの物理量）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={THERMO_TABLES}
        lead="熱電特性の温度依存性を 4 枚並べる。X（温度）は共有し、Y は枠ごとに別の量。"
        chartFirst
        config={{
          chartType: "line",
          panels: {
            rows: 2,
            cols: 2,
            joinVertical: true,
            joinHorizontal: false,
            showPanelLabels: true,
            // 左上は σ・κ の線が通るので、記号は空いている右下へ逃がす
            labelPosition: "bottom-right",
          },
          series: series([
            { sourceBlockId: "te-sigma", xColumn: "T (K)", yColumn: "sigma", label: "σ (S/cm)", panelIndex: 0 },
            { sourceBlockId: "te-seebeck", xColumn: "T (K)", yColumn: "S", label: "S (µV/K)", panelIndex: 1 },
            { sourceBlockId: "te-pf", xColumn: "T (K)", yColumn: "PF", label: "PF (mW/mK²)", panelIndex: 2 },
            { sourceBlockId: "te-kappa", xColumn: "T (K)", yColumn: "kappa", label: "κ (W/mK)", panelIndex: 3 },
          ]),
          aspect: "standard",
          xAxisName: "T (K)",
          caption: "熱電特性の温度依存性",
        }}
      />
    </ErrorBoundary>
  ),
};

// 枠ごとのオフセット表示: 上の枠だけ複数スペクトルを積み、下の枠は素の 1 本
export const PanelsPartialStack: StoryObj = {
  name: "枠の分割（上の枠だけオフセット表示）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={XRD_TABLES}
        lead="上の枠は文献 2 件を積み、下の枠は測定パターンを絶対値のまま置く。"
        chartFirst
        config={{
          chartType: "line",
          panels: { rows: 2, cols: 1, joinVertical: true, joinHorizontal: false, showPanelLabels: true },
          series: series([
            { sourceBlockId: "xrd-ref-a", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 A", panelIndex: 0 },
            { sourceBlockId: "xrd-ref-b", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 B", panelIndex: 0 },
            { sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity", label: "測定試料", panelIndex: 1 },
          ]),
          stack: { enabled: true, normalize: "max", gap: 1.15, order: "first-bottom", labels: "inline" },
          xMin: "10",
          xMax: "60",
          aspect: "wide",
          xAxisName: "2θ (deg)",
        }}
      />
    </ErrorBoundary>
  ),
};

// 全枠の縦軸名が同じ形。枠ごとに "Intensity" を並べず、図の左に 1 つだけ置く
export const PanelsSharedYName: StoryObj = {
  name: "枠の分割（3×1・縦軸名を 1 つに統合）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={XRD_TABLES}
        lead="3 段とも縦軸は Intensity。枠ごとに名前を出さず、図の左に 1 つだけ置く。"
        chartFirst
        config={{
          chartType: "line",
          panels: { rows: 3, cols: 1, joinVertical: true, joinHorizontal: false, showPanelLabels: true },
          series: series([
            { sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity", label: "測定試料", panelIndex: 0 },
            { sourceBlockId: "xrd-ref-a", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 A", panelIndex: 1 },
            { sourceBlockId: "xrd-ref-b", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 B", panelIndex: 2 },
          ]),
          xMin: "10",
          xMax: "60",
          aspect: "standard",
          xAxisName: "2θ (deg)",
          yAxisName: "Intensity",
          caption: "縦軸名は 3 段で 1 つ",
        }}
      />
    </ErrorBoundary>
  ),
};

// 記号の四隅。どの隅を選んでも枠の内側に収まることを一度に見る
// （left/top をどの角として扱うかは title の textAlign / textVerticalAlign）
export const PanelLabelCorners: StoryObj = {
  name: "枠の記号（四隅・2×2 でまとめて確認）",
  render: () => (
    <ErrorBoundary>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {(["top-left", "top-right", "bottom-left", "bottom-right"] as const).map((pos) => (
          <div key={pos}>
            <div style={{ fontSize: 12, color: "#666", marginBottom: 2 }}>{pos}</div>
            <ChartDemo
              baseTables={THERMO_TABLES}
              chartFirst
              config={{
                chartType: "line",
                panels: {
                  rows: 2,
                  cols: 2,
                  joinVertical: true,
                  joinHorizontal: false,
                  showPanelLabels: true,
                  labelPosition: pos,
                },
                series: series([
                  { sourceBlockId: "te-sigma", xColumn: "T (K)", yColumn: "sigma", label: "σ", panelIndex: 0 },
                  { sourceBlockId: "te-seebeck", xColumn: "T (K)", yColumn: "S", label: "S", panelIndex: 1 },
                  { sourceBlockId: "te-pf", xColumn: "T (K)", yColumn: "PF", label: "PF", panelIndex: 2 },
                  { sourceBlockId: "te-kappa", xColumn: "T (K)", yColumn: "kappa", label: "κ", panelIndex: 3 },
                ]),
                aspect: "standard",
                xAxisName: "T (K)",
                showLegend: false,
              }}
            />
          </div>
        ))}
      </div>
    </ErrorBoundary>
  ),
};

// 凡例の範囲。同じ試料 A・B を 4 つの量で比べる図では、凡例は図全体で 1 つ
// （A と B が 4 回ずつ・別の色で並ばない）。試料 B は同じ量を別テーブルに持つ
const THERMO_TABLES_B = [
  thermoTable("te-sigma-b", "sigma", (t) => 700 - 0.6 * (t - 300)),
  thermoTable("te-seebeck-b", "S", (t) => 110 + 0.2 * (t - 300)),
  thermoTable("te-pf-b", "PF", (t) => 0.5 + 0.003 * (t - 300) - 0.000004 * (t - 300) ** 2),
  thermoTable("te-kappa-b", "kappa", (t) => 2.6 - 0.002 * (t - 300)),
];
const TWO_SAMPLE_SERIES = series([
  { sourceBlockId: "te-sigma", xColumn: "T (K)", yColumn: "sigma", label: "試料 A", panelIndex: 0 },
  { sourceBlockId: "te-sigma-b", xColumn: "T (K)", yColumn: "sigma", label: "試料 B", panelIndex: 0 },
  { sourceBlockId: "te-seebeck", xColumn: "T (K)", yColumn: "S", label: "試料 A", panelIndex: 1 },
  { sourceBlockId: "te-seebeck-b", xColumn: "T (K)", yColumn: "S", label: "試料 B", panelIndex: 1 },
  { sourceBlockId: "te-pf", xColumn: "T (K)", yColumn: "PF", label: "試料 A", panelIndex: 2 },
  { sourceBlockId: "te-pf-b", xColumn: "T (K)", yColumn: "PF", label: "試料 B", panelIndex: 2 },
  { sourceBlockId: "te-kappa", xColumn: "T (K)", yColumn: "kappa", label: "試料 A", panelIndex: 3 },
  { sourceBlockId: "te-kappa-b", xColumn: "T (K)", yColumn: "kappa", label: "試料 B", panelIndex: 3 },
]);

export const PanelsLegendFigure: StoryObj = {
  name: "凡例の範囲（図全体で 1 つ）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={[...THERMO_TABLES, ...THERMO_TABLES_B]}
        lead="4 つの枠に同じ試料 A・B を描く。凡例は図全体で 1 つにまとまり、同じ名前は枠をまたいで同じ色。"
        chartFirst
        config={{
          chartType: "line",
          panels: { rows: 2, cols: 2, joinVertical: true, joinHorizontal: false, showPanelLabels: true, labelPosition: "bottom-right" },
          series: TWO_SAMPLE_SERIES,
          panelAxes: [{ yAxisName: "S (µV/K)" }, { yAxisName: "PF (mW/mK²)" }, { yAxisName: "κ (W/mK)" }],
          legendScope: "figure",
          aspect: "standard",
          xAxisName: "T (K)",
          yAxisName: "σ (S/cm)",
          caption: "試料 A・B の熱電特性",
        }}
      />
    </ErrorBoundary>
  ),
};

// 枠ごとに中身が違う図では、凡例も枠ごとにその枠の中へ置く
export const PanelsLegendPerPanel: StoryObj = {
  name: "凡例の範囲（枠ごと）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={[...THERMO_TABLES, ...THERMO_TABLES_B]}
        lead="凡例を枠ごとに置く。位置は枠内の四隅から選び、図の上の余白は取らない。(b) は線が右上へ抜けるので、その枠だけ左上に上書き。"
        chartFirst
        config={{
          chartType: "line",
          panels: { rows: 2, cols: 2, joinVertical: true, joinHorizontal: false, showPanelLabels: true, labelPosition: "bottom-right" },
          series: TWO_SAMPLE_SERIES,
          panelAxes: [{ yAxisName: "S (µV/K)" }, { yAxisName: "PF (mW/mK²)" }, { yAxisName: "κ (W/mK)" }],
          legendScope: "panel",
          legendPosition: "inside-top-right",
          panelLegendPositions: [null, "inside-top-left"],
          aspect: "standard",
          xAxisName: "T (K)",
          yAxisName: "σ (S/cm)",
          caption: "試料 A・B の熱電特性",
        }}
      />
    </ErrorBoundary>
  ),
};

// ── 狭い場所（サイドピーク等）──────────────────────────────────────
// 2026-09-25、幅 1024px のウィンドウでメインとピークを並べると、図の描画領域が
// ピーク側で 108×46px、メイン側で 59×12px まで潰れた（余白は 16px の文字に合わせた
// 固定値のまま、高さだけが幅に比例して縮むため）。幅 400px 未満の図は余白を目盛り
// ラベルに合わせて詰め、描画領域に 120px の高さを確保し、目盛りを間引き、設定ボタンを
// 図の上の行へ逃がす。400px 以上の図の余白・目盛りは従来のまま（高さは、横長・多段で
// 枠が潰れるときだけ伸ばす — 末尾の「通常の幅: 横長・多段の図」）

/** パンの発酵記録（ピークで潰れた図の再現に使った 2 列の表） */
function riseTable(id: string) {
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [cell("Minutes"), cell("Height"), cell("Temperature"), cell("Volume index")] },
        { cells: [cell("0"), cell("4.0"), cell("24.1"), cell("1.00")] },
        { cells: [cell("30"), cell("5.5"), cell("25.3"), cell("1.38")] },
        { cells: [cell("60"), cell("7.2"), cell("26.0"), cell("1.80")] },
      ],
    },
  };
}

const RISE_LINE = series([{ sourceBlockId: "rise", xColumn: "Minutes", yColumn: "Height" }]);

/** デモ枠の幅。チャートブロックの幅（shell）に、エディタの左右の余白 108 と枠の 18 を足す */
const frameForShell = (shell: number) => shell + 108 + 18;

function NarrowCase({
  label,
  shell,
  config,
  baseTables = [riseTable("rise")],
  hideTables,
}: {
  label: string;
  shell: number;
  config: Record<string, unknown>;
  baseTables?: any[];
  hideTables?: boolean;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 12, color: "#6b7280", maxWidth: frameForShell(shell) }}>{label}</div>
      <ChartDemo
        width={frameForShell(shell)}
        baseTables={baseTables}
        lead="記録"
        chartFirst
        hideTables={hideTables}
        config={config}
      />
    </div>
  );
}

const narrowRow = { display: "flex", flexWrap: "wrap" as const, gap: 20, alignItems: "flex-start" };

// 同じ図を、実機で測った 4 つの幅で並べる。右端（564px）は従来の見た目のまま
export const NarrowWidths: StoryObj = {
  name: "狭い場所: 幅ごとの見え方（175 / 224 / 315 / 564px）",
  render: () => (
    <ErrorBoundary>
      <div style={narrowRow}>
        <NarrowCase
          shell={183}
          label="幅 1024 でピークと並べたメイン（図 175px）"
          config={{ chartType: "line", series: RISE_LINE }}
        />
        <NarrowCase
          shell={232}
          label="幅 1024 のサイドピーク（図 224px）"
          config={{ chartType: "line", series: RISE_LINE }}
        />
        <NarrowCase
          shell={323}
          label="幅 1280 のサイドピーク（図 315px）"
          config={{ chartType: "line", series: RISE_LINE }}
        />
        <NarrowCase
          shell={572}
          label="幅 1024 のメイン（図 564px・従来どおり）"
          config={{ chartType: "line", series: RISE_LINE }}
        />
      </div>
    </ErrorBoundary>
  ),
};

// 狭い図の凡例: 右上揃え・長い系列名（第 2 軸あり）・2 段に分けた図。
// 記号枠を短くし、入りきらない名前は末尾を省略してホバーで全文を出す
export const NarrowLegends: StoryObj = {
  name: "狭い場所: 凡例（右上・長い名前・2 段）",
  render: () => (
    <ErrorBoundary>
      <div style={narrowRow}>
        <NarrowCase
          shell={232}
          label="凡例を右上に"
          config={{ chartType: "line", series: RISE_LINE, legendPosition: "top-right" }}
        />
        <NarrowCase
          shell={232}
          label="3 系列（2 本は第 2 軸）"
          config={{
            chartType: "line",
            series: series([
              { sourceBlockId: "rise", xColumn: "Minutes", yColumn: "Height" },
              { sourceBlockId: "rise", xColumn: "Minutes", yColumn: "Temperature", axis: "right" },
              { sourceBlockId: "rise", xColumn: "Minutes", yColumn: "Volume index", axis: "right" },
            ]),
          }}
        />
        <NarrowCase
          shell={232}
          label="2 段に分けた図（ラベルの長さが違っても枠が揃う）"
          config={{
            chartType: "line",
            panels: { rows: 2, cols: 1, joinVertical: true, joinHorizontal: false, showPanelLabels: true, labelPosition: "top-left" },
            series: series([
              { sourceBlockId: "rise", xColumn: "Minutes", yColumn: "Height", panelIndex: 0 },
              { sourceBlockId: "rise", xColumn: "Minutes", yColumn: "Temperature", panelIndex: 1 },
            ]),
          }}
        />
        <NarrowCase
          shell={232}
          label="5:1（狭い場所では比より読める高さを優先）"
          config={{ chartType: "line", series: RISE_LINE, aspect: "spectrum" }}
        />
        <NarrowCase
          shell={232}
          label="時間軸（日時の記録）"
          baseTables={[diaryTable("diary-table-1")]}
          config={{
            chartType: "line",
            series: series([{ sourceBlockId: "diary-table-1", xColumn: "日時", yColumn: "痛み" }]),
          }}
        />
      </div>
    </ErrorBoundary>
  ),
};

// 通常の幅でも、枠の上・右端揃えの凡例は設定ボタンの下に潜るので、ボタンだけを
// 図の上の行へ逃がす（図そのものは従来と同じ）。左上の凡例はボタンを重ねたまま
export const SettingsButtonOverTopRightLegend: StoryObj = {
  name: "設定ボタンと右上の凡例（通常の幅）",
  render: () => (
    <ErrorBoundary>
      <div style={narrowRow}>
        <NarrowCase
          shell={572}
          label="凡例が右上: ボタンは図の上の行"
          config={{ chartType: "line", series: RISE_LINE, legendPosition: "top-right" }}
        />
        <NarrowCase
          shell={572}
          label="凡例が左上: ボタンは従来どおり図に重ねる"
          config={{ chartType: "line", series: RISE_LINE }}
        />
      </div>
    </ErrorBoundary>
  ),
};

// 通常の幅で凡例が何行にも折り返す図。以前は折り返し 1 行を 17px で空けていたので、
// 上に置いた凡例は 4 行で枠に接し、5 行以上で最終行が枠に食い込んだ（下に置くと軸名に
// 重なった）。行送りは実測の 24px で、行数は ECharts と同じ規則（行末の項目に項目間の
// 余白を足さない）で見積もる。凡例と枠の間は行数によらず上 21px・下 25px になる
const LEGEND_ROW_TABLES = Array.from({ length: 8 }, (_, k) =>
  thermoTable(`te-legend-${k}`, "sigma", (t) => 900 - 0.8 * (t - 300) - 45 * k)
);
const legendRowSeries = (names: string[]) =>
  series(names.map((label, k) => ({ sourceBlockId: `te-legend-${k}`, xColumn: "T (K)", yColumn: "sigma", label })));
// 短めの名前は 1 行に 2 つ、長めの名前は 564px で 1 行に 1 つ（712px で 2 つ）並ぶ
const SHORTER_SAMPLE_SERIES = legendRowSeries([
  "試料 A（未処理）",
  "試料 B（300 ℃）",
  "試料 C（400 ℃）",
  "試料 D（500 ℃）",
  "試料 E（600 ℃）",
  "試料 F（700 ℃）",
  "試料 G（Ar 中）",
  "試料 H（N₂ 中）",
]);
const LONGER_SAMPLE_SERIES = legendRowSeries(
  ["A", "B", "C", "D", "E", "F"].map((s, k) => `試料 ${s}（${200 + 100 * k} ℃ 焼成）`)
);

export const LegendRowsNormalWidth: StoryObj = {
  name: "凡例の折り返し（通常の幅・6〜8 系列）",
  render: () => (
    <ErrorBoundary>
      <div style={narrowRow}>
        <NarrowCase
          shell={572}
          label="図 564px・8 系列（凡例は上）"
          baseTables={LEGEND_ROW_TABLES}
          hideTables
          config={{ chartType: "line", series: SHORTER_SAMPLE_SERIES, yAxisName: "σ (S/cm)" }}
        />
        <NarrowCase
          shell={572}
          label="図 564px・6 系列・長めの名前（凡例は上）"
          baseTables={LEGEND_ROW_TABLES}
          hideTables
          config={{ chartType: "line", series: LONGER_SAMPLE_SERIES, yAxisName: "σ (S/cm)" }}
        />
        <NarrowCase
          shell={572}
          label="図 564px・6 系列・長めの名前（凡例は下）"
          baseTables={LEGEND_ROW_TABLES}
          hideTables
          config={{
            chartType: "line",
            series: LONGER_SAMPLE_SERIES,
            yAxisName: "σ (S/cm)",
            legendPosition: "bottom",
          }}
        />
        <NarrowCase
          shell={720}
          label="図 712px・8 系列（凡例は上）"
          baseTables={LEGEND_ROW_TABLES}
          hideTables
          config={{ chartType: "line", series: SHORTER_SAMPLE_SERIES, yAxisName: "σ (S/cm)" }}
        />
      </div>
    </ErrorBoundary>
  ),
};

// 通常の幅でも、横長（3:1〜5:1）や多段の図は固定の余白（凡例 48・横軸名 64・分けた枠の
// 間 80）で枠がほとんど残らない（2026-09-25 の実測で、図 564px の 5:1 は 1px、√2:1 を
// 3 段に分けてつなげないと 42px）。そういう図だけ、縦軸の目盛りが 16px 間隔で並び、
// 縦軸名が図からはみ出さず、オフセット表示の段名が重ならない高さ（下限 60px）まで
// 縦に伸ばす。アスペクト比より読めることを優先する。高さの足りている図は比どおり
const THERMO_THREE_ROWS = series([
  { sourceBlockId: "te-pf", xColumn: "T (K)", yColumn: "PF", label: "PF (mW/mK²)", panelIndex: 0 },
  { sourceBlockId: "te-seebeck", xColumn: "T (K)", yColumn: "S", label: "S (µV/K)", panelIndex: 1 },
  { sourceBlockId: "te-kappa", xColumn: "T (K)", yColumn: "kappa", label: "κ (W/mK)", panelIndex: 2 },
]);
const XRD_SAMPLE_LINE = series([{ sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity" }]);

export const SquashedPlotsNormalWidth: StoryObj = {
  name: "通常の幅: 横長・多段の図（枠が潰れるときだけ縦に伸ばす）",
  render: () => (
    <ErrorBoundary>
      <div style={narrowRow}>
        <NarrowCase
          shell={572}
          label="図 564px・XRD の測定・5:1（比どおりなら枠 1px。目盛り 5 本が並ぶ 64px まで）"
          baseTables={XRD_TABLES.slice(0, 1)}
          hideTables
          config={{ chartType: "line", series: XRD_SAMPLE_LINE, aspect: "spectrum", xMin: "10", xMax: "60" }}
        />
        <NarrowCase
          shell={572}
          label="図 564px・XRD のオフセット表示・5:1（段名と縦軸名が収まる 75px まで）"
          baseTables={XRD_TABLES}
          hideTables
          config={{
            chartType: "line",
            series: series([
              { sourceBlockId: "xrd-sample", xColumn: "2θ (deg)", yColumn: "Intensity", label: "測定試料" },
              { sourceBlockId: "xrd-ref-a", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 A" },
              { sourceBlockId: "xrd-ref-b", xColumn: "2θ (deg)", yColumn: "Intensity", label: "文献 B" },
            ]),
            stack: { enabled: true, normalize: "max", gap: 1.15, order: "first-bottom", labels: "inline" },
            aspect: "spectrum",
            xMin: "10",
            xMax: "60",
            xAxisName: "2θ (deg)",
            yAxisName: "Intensity (a.u.)",
          }}
        />
        <NarrowCase
          shell={572}
          label="図 564px・PF・4:1（目盛り 9 本が並ぶ 128px まで）"
          baseTables={THERMO_TABLES}
          hideTables
          config={{
            chartType: "line",
            series: series([{ sourceBlockId: "te-pf", xColumn: "T (K)", yColumn: "PF", label: "PF (mW/mK²)" }]),
            aspect: "ultrawide",
          }}
        />
        <NarrowCase
          shell={572}
          label="図 564px・熱電特性を 3 段・つなげない（比どおりなら 1 段 42px）"
          baseTables={THERMO_TABLES}
          hideTables
          config={{
            chartType: "line",
            panels: { rows: 3, cols: 1, joinVertical: false, joinHorizontal: false },
            series: THERMO_THREE_ROWS,
            xAxisName: "T (K)",
          }}
        />
        <NarrowCase
          shell={720}
          label="図 712px・XRD の測定・4:1（枠 66px で目盛りが並ぶので比どおり）"
          baseTables={XRD_TABLES.slice(0, 1)}
          hideTables
          config={{ chartType: "line", series: XRD_SAMPLE_LINE, aspect: "ultrawide", xMin: "10", xMax: "60" }}
        />
      </div>
    </ErrorBoundary>
  ),
};

// 設定パネル: 系列を参照先（ノートの表 + 素材）ごとにまとめた「種類・系列」タブ
const BREAD_TABLES: Record<string, TableData> = {
  "bread-ferment": {
    headers: ["経過時間 (h)", "温度 (℃)", "湿度 (%)", "生地の重さ (g)"],
    rows: [
      ["0", "26", "70", "500"],
      ["1", "27", "75", "498"],
      ["2", "28", "78", "495"],
    ],
  },
  "asset:bread-log": {
    headers: ["経過時間 (h)", "室温 (℃)", "メモ"],
    rows: [
      ["0", "22", "仕込み"],
      ["1", "23", "一次発酵"],
    ],
  },
};

function SettingsDemo() {
  const [config, setConfig] = useState<ChartBlockConfig>({
    ...DEFAULT_CHART_CONFIG,
    chartType: "line",
    series: [
      { sourceBlockId: "bread-ferment", xColumn: "経過時間 (h)", yColumn: "温度 (℃)" },
      { sourceBlockId: "asset:bread-log", xColumn: "経過時間 (h)", yColumn: "室温 (℃)" },
      { sourceBlockId: "bread-ferment", xColumn: "経過時間 (h)", yColumn: "湿度 (%)" },
    ],
  });
  return (
    <div style={{ width: 320 }}>
      <ChartSettingsPanel
        config={config}
        onChange={(patch) => setConfig((c) => ({ ...c, ...patch }))}
        tables={[
          { id: "bread-ferment", label: "表 1", kind: "table" },
          { id: "bread-weight", label: "表 2", kind: "table" },
          { id: "asset:bread-log", label: "発酵ログ.csv", kind: "asset" },
        ]}
        resolveTable={(id) =>
          BREAD_TABLES[id] ?? (id === "bread-weight"
            ? { headers: ["日付", "重さ (g)"], rows: [["10/1", "500"], ["10/2", "480"]] }
            : null)
        }
        onPickAsset={() => {}}
        placement="outside"
        onClose={() => {}}
      />
    </div>
  );
}

export const SettingsGroupedBySource: StoryObj = {
  name: "設定パネル: 参照先ごとに系列をまとめる（表 + 素材）",
  render: () => (
    <ErrorBoundary>
      <SettingsDemo />
    </ErrorBoundary>
  ),
};

// マニュアル用（英語 UI・パン作りの世界観）。localStorage の言語を en にして撮る
const BREAD_TABLES_EN: Record<string, TableData> = {
  "proof-log": {
    headers: ["Elapsed (h)", "Dough temp (°C)", "Humidity (%)", "Dough weight (g)"],
    rows: [
      ["0", "26", "70", "500"],
      ["1", "27", "75", "498"],
      ["2", "28", "78", "495"],
    ],
  },
  "asset:oven-log": {
    headers: ["Elapsed (h)", "Room temp (°C)", "Memo"],
    rows: [
      ["0", "22", "mixed"],
      ["1", "23", "first proof"],
    ],
  },
};

function SettingsDemoEnglish() {
  const [config, setConfig] = useState<ChartBlockConfig>({
    ...DEFAULT_CHART_CONFIG,
    chartType: "line",
    series: [
      { sourceBlockId: "proof-log", xColumn: "Elapsed (h)", yColumn: "Dough temp (°C)" },
      { sourceBlockId: "proof-log", xColumn: "Elapsed (h)", yColumn: "Humidity (%)" },
      { sourceBlockId: "asset:oven-log", xColumn: "Elapsed (h)", yColumn: "Room temp (°C)" },
    ],
  });
  return (
    <div style={{ width: 320 }}>
      <ChartSettingsPanel
        config={config}
        onChange={(patch) => setConfig((c) => ({ ...c, ...patch }))}
        tables={[
          { id: "proof-log", label: "Proofing log", kind: "table" },
          { id: "shaping-log", label: "Shaping log", kind: "table" },
          { id: "asset:oven-log", label: "bakery-room.csv", kind: "asset" },
        ]}
        resolveTable={(id) => BREAD_TABLES_EN[id] ?? null}
        onPickAsset={() => {}}
        placement="outside"
        onClose={() => {}}
      />
    </div>
  );
}

export const SettingsGroupedBySourceManual: StoryObj = {
  name: "Manual (English, bread world): settings grouped by source",
  render: () => (
    <ErrorBoundary>
      <SettingsDemoEnglish />
    </ErrorBoundary>
  ),
};

// 図の型の行（種類・系列タブの先頭）。型を選んで「当てる」と、軸の名前・向きと線の見た目が
// 重なり、列は名前から割り当てられる。自分の型の保存は appData のある保存先だけなので、
// ここでは使い捨ての保存先（メモリ）を差して、保存した型が 2 つある状態にしてある
const DEMO_TYPES = [
  {
    format: "graphium-chart-type",
    formatVersion: 1,
    id: "reversed-x",
    version: "1.0.0",
    name: { en: "Reversed X, thin line", ja: "X 逆向き・細線" },
    description: { en: "Reverses the x axis and draws thin lines without markers", ja: "横軸を逆向きにして、マーカーなしの細い線で描きます" },
    slots: [
      { role: "x", label: "Position", match: ["position", "pos"] },
      { role: "y", label: "Signal", match: ["signal", "count"], multiple: true },
    ],
    config: { chartType: "line", xAxisDetail: { inverse: true } },
    seriesStyle: { lineWidth: "thin", showSymbol: false },
  },
  {
    format: "graphium-chart-type",
    formatVersion: 1,
    id: "log-y-points",
    version: "1.0.0",
    name: { en: "Log y, points", ja: "縦軸は対数・点" },
    slots: [],
    config: { chartType: "scatter", yAxisDetail: { log: true } },
    seriesStyle: {},
  },
];

function FigureTypeDemo({ seeded = true }: { seeded?: boolean }) {
  const [config, setConfig] = useState<ChartBlockConfig>({
    ...DEFAULT_CHART_CONFIG,
    series: [{ sourceBlockId: "scan", xColumn: "no", yColumn: "Background" }],
  });
  useState(() => {
    const store = new Map<string, unknown>();
    if (seeded) store.set("chart-types", { version: 1, types: DEMO_TYPES });
    __setChartTypeProviderForTest({
      readAppData: async (key) => store.get(key) ?? null,
      writeAppData: async (key, data) => {
        store.set(key, JSON.parse(JSON.stringify(data)));
      },
      listAppDataKeys: async () => [...store.keys()],
    });
  });
  const scanTable: TableData = {
    headers: ["no", "Position (mm)", "Signal (a.u.)", "Background"],
    rows: [["1", "20", "120", "30"], ["2", "30", "480", "31"], ["3", "40", "210", "29"]],
  };
  return (
    <div style={{ width: 320 }}>
      <ChartSettingsPanel
        config={config}
        onChange={(patch) => setConfig((c) => ({ ...c, ...patch }))}
        tables={[{ id: "scan", label: "Scan", kind: "table" }]}
        resolveTable={(id) => (id === "scan" ? scanTable : null)}
        placement="outside"
        onClose={() => {}}
      />
    </div>
  );
}

export const SettingsFigureType: StoryObj = {
  name: "設定パネル: 図の型の行（保存した型を当てる・型を保存）",
  render: () => (
    <ErrorBoundary>
      <FigureTypeDemo />
    </ErrorBoundary>
  ),
};

export const SettingsFigureTypeEmpty: StoryObj = {
  name: "設定パネル: 図の型の行（型がまだ無いとき）",
  render: () => (
    <ErrorBoundary>
      <FigureTypeDemo seeded={false} />
    </ErrorBoundary>
  ),
};

/** 生地の発酵（時間と高さ）。当てはめ線と目印の見本 */
function proofTable(id: string) {
  const rows: Array<[number, number]> = [[0, 3.1], [15, 3.9], [30, 4.8], [45, 5.5], [60, 6.4], [75, 7.1], [90, 8.0]];
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [cell("time_min"), cell("height_cm")] },
        ...rows.map(([x, y]) => ({ cells: [cell(String(x)), cell(String(y))] })),
      ],
    },
  };
}

export const FitLineAndMarks: StoryObj = {
  name: "当てはめ線と目印（横の線・縦の帯・縦の線）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={[proofTable("proof-table")]}
        config={{
          chartType: "scatter",
          xAxisName: "Proof time (min)",
          yAxisName: "Dough height (cm)",
          series: series([{ sourceBlockId: "proof-table", xColumn: "time_min", yColumn: "height_cm", fit: "linear" }]),
          marks: [
            { kind: "y-line", value: "7.5", label: "Ready to bake" },
            { kind: "x-band", value: "40", to: "50", label: "Fold" },
            { kind: "x-line", value: "2", label: "Start" },
          ],
        }}
      />
    </ErrorBoundary>
  ),
};

export const FitLineOnLogAxis: StoryObj = {
  name: "当てはめ線（Y が対数の軸 = 指数の当てはめ）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={[proofTable("proof-table")]}
        config={{
          chartType: "scatter",
          xAxisName: "Proof time (min)",
          yAxisName: "Dough height (cm)",
          yAxisDetail: { show: true, showLine: true, showTicks: true, showLabels: true, labelRotate: null, tickInside: true, showGrid: false, log: true },
          series: series([{ sourceBlockId: "proof-table", xColumn: "time_min", yColumn: "height_cm", fit: "linear" }]),
        }}
      />
    </ErrorBoundary>
  ),
};

/** パン作り: 焼成時間と中心温度（注釈のストーリー用） */
function bakeTable(id: string) {
  const rows: Array<[number, number]> = [[0, 22], [5, 35], [10, 52], [15, 68], [20, 82], [25, 91], [30, 96], [35, 94], [40, 88], [45, 80]];
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [cell("time_min"), cell("core_temp_c")] },
        ...rows.map(([x, y]) => ({ cells: [cell(String(x)), cell(String(y))] })),
      ],
    },
  };
}

/** パン作り: 粉の種類ごとの膨らみ（項目の軸の棒グラフ用） */
function flourTable(id: string) {
  const rows: Array<[string, number]> = [["Bread flour", 11.2], ["Whole wheat", 9.4], ["Rye", 7.8], ["Spelt", 8.6]];
  return {
    id,
    type: "table",
    content: {
      type: "tableContent",
      rows: [
        { cells: [cell("flour"), cell("height_cm")] },
        ...rows.map(([x, y]) => ({ cells: [cell(x), cell(String(y))] })),
      ],
    },
  };
}

export const Annotations: StoryObj = {
  name: "注釈（ピークへの矢印・白い箱の文字・薄い帯・破線の円）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={[bakeTable("bake-table")]}
        config={{
          chartType: "line",
          xAxisName: "Baking time (min)",
          yAxisName: "Core temperature (°C)",
          series: series([{ sourceBlockId: "bake-table", xColumn: "time_min", yColumn: "core_temp_c" }]),
          annotations: [
            { id: "band", kind: "rect", color: "blue", fill: "tint", from: { x: 0, y: 20 }, to: { x: 10, y: 100 } },
            { id: "band-label", kind: "text", color: "blue", at: { x: 1, y: 97 }, text: "Preheat", size: "s" },
            { id: "ring", kind: "ellipse", color: "green", dash: "dashed", from: { x: 26, y: 99 }, to: { x: 34, y: 92 } },
            { id: "arrow", kind: "arrow", color: "vermillion", from: { x: 36, y: 74 }, to: { x: 30.6, y: 95 } },
            { id: "peak", kind: "text", color: "black", box: "white", at: { x: 31, y: 66 }, text: "Peak 96 °C", size: "m" },
          ],
        }}
      />
    </ErrorBoundary>
  ),
};

export const AnnotationsOnCategoryAxis: StoryObj = {
  name: "注釈（項目の軸の棒グラフ。項目名と帯の中の位置で指す）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo
        baseTables={[flourTable("flour-table")]}
        config={{
          chartType: "bar",
          xAxisName: "Flour",
          yAxisName: "Loaf height (cm)",
          series: series([{ sourceBlockId: "flour-table", xColumn: "flour", yColumn: "height_cm" }]),
          annotations: [
            { id: "dense", kind: "rect", color: "orange", fill: "tint", from: { x: { cat: "Rye", off: -0.5 }, y: 0 }, to: { x: { cat: "Rye", off: 0.5 }, y: 13 } },
            { id: "dense-label", kind: "text", color: "black", at: { x: { cat: "Rye", off: -0.42 }, y: 12.6 }, text: "Dense crumb", size: "s" },
            { id: "arrow", kind: "arrow", color: "vermillion", weight: "bold", from: { x: { cat: "Whole wheat", off: -0.1 }, y: 12 }, to: { x: { cat: "Bread flour", off: 0.05 }, y: 11.4 } },
            { id: "tallest", kind: "text", color: "white", box: "black", at: { x: { cat: "Whole wheat", off: -0.18 }, y: 12.7 }, text: "Tallest", size: "m" },
          ],
        }}
      />
    </ErrorBoundary>
  ),
};

const QUICK_EDIT_CONFIG = {
  chartType: "scatter",
  xAxisName: "Proof time (min)",
  yAxisName: "Dough height (cm)",
  caption: "Dough height while proofing",
  series: series([{ sourceBlockId: "proof-table", xColumn: "time_min", yColumn: "height_cm" }]),
};

export const QuickEdit: StoryObj = {
  name: "図の上で押して直す（軸名・目盛り・点・凡例・キャプション）",
  render: () => (
    <ErrorBoundary>
      <ChartDemo baseTables={[proofTable("proof-table")]} config={QUICK_EDIT_CONFIG} />
    </ErrorBoundary>
  ),
};

export const QuickEditReadOnly: StoryObj = {
  name: "図の上で押して直す: 読むだけの画面では何も開かない",
  render: () => (
    <ErrorBoundary>
      <ChartDemo baseTables={[proofTable("proof-table")]} config={QUICK_EDIT_CONFIG} editable={false} />
    </ErrorBoundary>
  ),
};
