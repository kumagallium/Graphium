// チャートのプレビュー（ノートの外で、ノートのチャートと同じ図を描く部品）。
//
// 使い道は 2 つ（どちらも同じ部品を使い、見た目と描き方をノートのチャートとそろえる）:
//   - Graphium のチャット: AI のチャートの案（新しいチャート・見た目の変更）を、文字の箇条ではなく
//     実物の図で見せる。その場で図の型と列を選び直してから反映できる
//   - MCP Apps: 外の AI（Claude など）のチャットに同じ図を出し、調整してから Graphium へ送る
//
// 描画はチャートブロックの useChartData / ChartCanvas をそのまま使う（学術スタイル・間引き・
// 凡例の置き方まで同じ）。ブロックと違い、エディタにも文書にも依存しない: 表のデータは
// 呼び出し側が渡す（チャットは開いているノートから、MCP Apps は道具の結果から）。
// onChange を渡したときだけ調整の欄を出す（渡さなければ図だけ）。

import { useCallback, useMemo } from "react";
import { t } from "../../i18n";
import type { ChartBlockConfig, ChartSeriesConfig } from "./chart-config";
import type { ChartType, TableData } from "./chart-data";
import { ChartCanvas, useChartData } from "./view";

/** プレビューに渡す表 1 つ（系列の sourceBlockId で引く） */
export type ChartPreviewTable = {
  /** 系列の sourceBlockId と同じ値 */
  id: string;
  /** 表の名前（調整の欄に出す） */
  label: string;
  data: TableData;
};

/** 調整の欄で選べる図の型（並び順どおりに出す） */
export const PREVIEW_CHART_TYPES: { type: ChartType; labelKey: string }[] = [
  { type: "line", labelKey: "chart.typeLine" },
  { type: "scatter", labelKey: "chart.typeScatter" },
  { type: "bar", labelKey: "chart.typeBar" },
  { type: "histogram", labelKey: "chart.typeHistogram" },
  { type: "box", labelKey: "chart.typeBox" },
];

/** X の列を使わない図の型（ヒストグラムは Y の値の分布、箱ひげ図は Y の値の散らばり） */
export function usesXColumn(type: ChartType): boolean {
  return type !== "histogram" && type !== "box";
}

/**
 * 図の型を変える。折れ線・散布図・縦棒の間では、系列ごとの種類の上書き（棒を細い線で描く・
 * 線と棒の複合）を残す。ヒストグラム・箱ひげ図は系列ごとの種類を持てないので外す
 */
export function withChartType(config: ChartBlockConfig, type: ChartType): ChartBlockConfig {
  if (config.chartType === type) return config;
  const keepSeriesType = type === "line" || type === "scatter" || type === "bar";
  return {
    ...config,
    chartType: type,
    series: keepSeriesType ? config.series : config.series.map(({ type: _own, ...s }) => s),
  };
}

/** 系列 i の X・Y の列を選び直す */
export function withSeriesColumn(
  config: ChartBlockConfig,
  index: number,
  key: "xColumn" | "yColumn",
  column: string,
): ChartBlockConfig {
  const series = config.series.map((s, i): ChartSeriesConfig => (i === index ? { ...s, [key]: column } : s));
  return { ...config, series };
}

export function ChartPreview({
  config,
  tables,
  onChange,
}: {
  config: ChartBlockConfig;
  tables: ChartPreviewTable[];
  /** 渡すと、図の下に図の型と列を選び直す欄を出す */
  onChange?: (next: ChartBlockConfig) => void;
}) {
  const byId = useMemo(() => new Map(tables.map((tb) => [tb.id, tb])), [tables]);
  const resolveTable = useCallback((key: string) => byId.get(key)?.data ?? null, [byId]);
  const { result } = useChartData(config, resolveTable);
  // 凡例の段の名前をテーブル名から引くための一覧（ブロックと同じ形）
  const sources = useMemo(() => tables.map((tb) => ({ id: tb.id, label: tb.label, kind: "table" as const })), [tables]);

  return (
    <div className="flex flex-col gap-2" data-testid="chart-preview">
      {result.kind === "ok" ? (
        <ChartCanvas result={result} config={config} tables={sources} />
      ) : (
        <p className="py-6 text-center text-xs text-muted-foreground">{t("chart.noData")}</p>
      )}
      {onChange && <ChartPreviewControls config={config} byId={byId} onChange={onChange} />}
    </div>
  );
}

function ChartPreviewControls({
  config,
  byId,
  onChange,
}: {
  config: ChartBlockConfig;
  byId: Map<string, ChartPreviewTable>;
  onChange: (next: ChartBlockConfig) => void;
}) {
  const showX = usesXColumn(config.chartType);
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-2">
      <div role="radiogroup" aria-label={t("chart.sectionType")} className="flex flex-wrap gap-1">
        {PREVIEW_CHART_TYPES.map(({ type, labelKey }) => {
          const on = config.chartType === type;
          return (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(withChartType(config, type))}
              className={
                "rounded-md border px-2 py-0.5 text-xs transition-colors " +
                (on
                  ? "border-primary bg-primary/10 font-medium text-primary"
                  : "border-border text-muted-foreground hover:bg-muted hover:text-foreground")
              }
            >
              {t(labelKey)}
            </button>
          );
        })}
      </div>
      {config.series.map((s, i) => {
        const table = byId.get(s.sourceBlockId);
        const columns = table?.data.headers ?? [];
        return (
          <div key={i} className="flex flex-col gap-1 text-xs">
            <span className="truncate text-muted-foreground" title={table?.label}>
              {table?.label ?? s.sourceBlockId}
            </span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {showX && (
              <ColumnSelect
                label={t("editProposal.chartColX")}
                value={s.xColumn}
                columns={columns}
                onChange={(c) => onChange(withSeriesColumn(config, i, "xColumn", c))}
              />
            )}
            <ColumnSelect
              label={t("editProposal.chartColY")}
              value={s.yColumn}
              columns={columns}
              onChange={(c) => onChange(withSeriesColumn(config, i, "yColumn", c))}
            />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ColumnSelect({
  label,
  value,
  columns,
  onChange,
}: {
  label: string;
  value: string;
  columns: string[];
  onChange: (column: string) => void;
}) {
  return (
    <label className="flex items-center gap-1">
      <span className="text-muted-foreground">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="max-w-[10rem] rounded border border-border bg-background px-1 py-0.5 text-xs"
      >
        {!columns.includes(value) && <option value={value}>{value}</option>}
        {columns.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </label>
  );
}
