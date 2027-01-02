// チャートの元データに計算ブロックを選んだときの、列の名前の読み替え
//
// 保存する設定では変数名で列を指し、画面（軸名・凡例・設定の選択肢）では「注釈 (単位)」で見せる。
// 読み替えは設定の出入り口だけで行い、描画と設定パネルはふつうの表と同じに扱う。
// 系列の sourceBlockId は計算ブロックの blockId そのまま。この形を知らない版では「参照先が見つからない」
// と出るだけで、設定は残る

import type { CalcChartSource } from "../../features/table-meta/types";
import type { ChartBlockConfig, ChartSeriesConfig } from "./chart-config";
import { ownGet } from "../../lib/own-table";
import { withUniqueHeaders } from "./chart-data";

type CalcSources = Record<string, CalcChartSource> | null | undefined;

const COLUMN_KEYS = ["xColumn", "yColumn", "errorColumn", "groupColumn"] as const;

function translate(config: ChartBlockConfig, sources: CalcSources, from: "names" | "headers", to: "names" | "headers"): ChartBlockConfig {
  let changed = false;
  const series = config.series.map((s): ChartSeriesConfig => {
    const read = Object.prototype.hasOwnProperty.call(sources ?? {}, s.sourceBlockId) ? ownGet(sources!, s.sourceBlockId)!.read() : null;
    if (!read) return s;
    // 画面の列名は、グラフが表を読むときと同じ形（同じ見出しは番号つき）
    const table = { names: read.names, headers: withUniqueHeaders(read).headers };
    const out = { ...s };
    for (const key of COLUMN_KEYS) {
      const at = s[key] === undefined ? -1 : table[from].indexOf(s[key]!);
      if (at >= 0 && table[to][at] !== s[key]) {
        out[key] = table[to][at];
        changed = true;
      }
    }
    return out;
  });
  return changed ? { ...config, series } : config;
}

export const withCalcHeaders = (config: ChartBlockConfig, sources: CalcSources) => translate(config, sources, "names", "headers");
export const withCalcNames = (config: ChartBlockConfig, sources: CalcSources) => translate(config, sources, "headers", "names");
