// 組み込みの図の型。分野の定番の図の作法（横軸の名前・向き・線の見た目）だけを持つ。
// 列の match は英語の定番の列名を中心に数語（大文字小文字・空白・記号は無視される）。
// 中身は parseChartType を通して読むので、保存・読み込みした型と同じ検証を受ける

import { parseChartType, type ChartFigureType } from "./chart-type";

const THIN_LINE = { lineWidth: "thin", showSymbol: false } as const;

function builtin(raw: Record<string, unknown>): ChartFigureType {
  const type = parseChartType({ format: "graphium-chart-type", formatVersion: 1, version: "1.0.0", ...raw });
  // 組み込みの定義が壊れていたら、開発中に気づけるよう投げる
  if (!type) throw new Error(`組み込みの図の型が不正です: ${String(raw.id)}`);
  return type;
}

export const BUILTIN_CHART_TYPES: ChartFigureType[] = [
  builtin({
    id: "xrd-pattern",
    name: { en: "XRD pattern", ja: "XRD パターン" },
    description: {
      en: "Thin line without markers, 2θ on the x axis",
      ja: "マーカーなしの細い線。横軸は 2θ",
    },
    slots: [
      {
        role: "x",
        label: { en: "2θ (deg)", ja: "2θ（度）" },
        match: ["2theta", "2θ", "two theta", "angle"],
      },
      {
        role: "y",
        label: { en: "Intensity", ja: "強度" },
        match: ["intensity", "counts", "cps"],
        multiple: true,
      },
    ],
    config: {
      chartType: "line",
      xAxisName: "2θ (deg)",
      yAxisName: "Intensity (a.u.)",
      xAxisDetail: { inverse: false },
    },
    seriesStyle: THIN_LINE,
  }),
  builtin({
    id: "ftir-spectrum",
    name: { en: "FTIR spectrum", ja: "FTIR スペクトル" },
    description: {
      en: "Thin line, wavenumber on the x axis running high to low",
      ja: "細い線。横軸は波数で、大きい方から小さい方へ",
    },
    slots: [
      {
        role: "x",
        label: { en: "Wavenumber (cm⁻¹)", ja: "波数（cm⁻¹）" },
        match: ["wavenumber", "wave number", "cm-1", "1/cm"],
      },
      {
        role: "y",
        label: { en: "Transmittance", ja: "透過率" },
        match: ["transmittance", "transmission", "absorbance", "%t"],
        multiple: true,
      },
    ],
    config: {
      chartType: "line",
      xAxisName: "Wavenumber (cm⁻¹)",
      yAxisName: "Transmittance (%)",
      xAxisDetail: { inverse: true },
    },
    seriesStyle: THIN_LINE,
  }),
  builtin({
    id: "xps-spectrum",
    name: { en: "XPS spectrum", ja: "XPS スペクトル" },
    description: {
      en: "Thin line, binding energy on the x axis running high to low",
      ja: "細い線。横軸は結合エネルギーで、大きい方から小さい方へ",
    },
    slots: [
      {
        role: "x",
        label: { en: "Binding energy (eV)", ja: "結合エネルギー（eV）" },
        match: ["binding energy", "bindingenergy", "be (ev)", "energy"],
      },
      {
        role: "y",
        label: { en: "Intensity", ja: "強度" },
        match: ["intensity", "counts", "cps"],
        multiple: true,
      },
    ],
    config: {
      chartType: "line",
      xAxisName: "Binding energy (eV)",
      yAxisName: "Intensity (a.u.)",
      xAxisDetail: { inverse: true },
    },
    seriesStyle: THIN_LINE,
  }),
];
