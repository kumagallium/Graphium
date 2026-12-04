// ECharts の遅延ローダー
//
// echarts はフルバンドルで ~1MB あるため、チャートブロックが初めて描画される
// 瞬間まで読み込まない（dynamic import）。チャートを使わないノートのバンドル・
// 起動時間には影響させない。
//
// tree-shaking: echarts/core + 使うチャート・コンポーネントだけを登録する。
// レンダラは SVG。印刷 / PDF 書き出しでも解像度が落ちず、
// テーマ色も CSS と同じ見え方になる。

let echartsPromise: Promise<typeof import("echarts/core")> | null = null;

export function loadECharts(): Promise<typeof import("echarts/core")> {
  if (!echartsPromise) {
    echartsPromise = (async () => {
      const [core, charts, components, renderers] = await Promise.all([
        import("echarts/core"),
        import("echarts/charts"),
        import("echarts/components"),
        import("echarts/renderers"),
      ]);
      core.use([
        charts.LineChart,
        charts.BarChart,
        charts.ScatterChart,
        // 誤差棒のひげ（renderItem で描く custom series）。登録が無いと黙って描かれない
        charts.CustomChart,
        components.GridComponent,
        components.TooltipComponent,
        components.LegendComponent,
        // スタック表示の段ラベル（各段の右端に置く名前）に使う
        components.MarkPointComponent,
        // 目印の線・帯（基準線・範囲の帯）に使う（登録しないと無言で消える）
        components.MarkLineComponent,
        components.MarkAreaComponent,
        // 枠のパネル記号 (a)(b)(c)(d) に使う（登録しないと無言で消える）
        components.TitleComponent,
        // 枠をまたいで 1 つだけ置く縦軸名（回転テキスト）に使う
        components.GraphicComponent,
        renderers.SVGRenderer,
      ]);
      return core;
    })();
  }
  return echartsPromise;
}
