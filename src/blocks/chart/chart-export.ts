// 画面の幅に左右されない図の書き出し。
//
// Word に貼る図は画面に描いた SVG から取る。スマホやサイドピークのような狭い場所では、余白を詰めた
// 小さい図になっているので、本文の幅で描き直した SVG を渡す。描き直すのは図の部品（view.tsx）で、
// 書き出し側（docx-export/capture-chart.ts）は図の要素からここを引く。

/** 図の最大幅（学術図の実寸） */
export const CHART_MAX_WIDTH = 720;

/** 書き出す紙の本文の幅。画面の図がこれより狭いときだけ描き直す */
const PAGE_BODY_WIDTH = 600;

export type ExportedChart = { svg: string; width: number; height: number };

const renderers = new WeakMap<Element, () => Promise<ExportedChart | null>>();

/** 図の要素に、書き出し用の描き方を結び付ける。戻り値で外す */
export function registerChartExport(el: Element, render: () => Promise<ExportedChart | null>): () => void {
  renderers.set(el, render);
  return () => {
    if (renderers.get(el) === render) renderers.delete(el);
  };
}

export function chartExportOf(el: Element): (() => Promise<ExportedChart | null>) | undefined {
  return renderers.get(el);
}

/**
 * 描き直す幅。描き直さなくてよければ null。
 * 利用者が図の幅を縮めているとき（widthRatio）は、その割合を保つ
 */
export function chartExportWidth(shownWidth: number, widthRatio: number): number | null {
  if (!(shownWidth > 0) || shownWidth >= PAGE_BODY_WIDTH * widthRatio) return null;
  return Math.round(CHART_MAX_WIDTH * widthRatio);
}
