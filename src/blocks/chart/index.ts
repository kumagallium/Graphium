import { ChartBlock } from "./view";
import type { CustomBlockEntry } from "../../base/schema";
import { t } from "../../i18n";
import { ChartSpline } from "lucide-react";
import { slashIcon } from "../../base/slash-menu-icon";

// ブロック登録エントリー
export const chartBlock: CustomBlockEntry = {
  type: "chart",
  spec: ChartBlock,
};

// 「素材のデータから系列を足す」の配線（ホストが登録するコールバックと、その流れの UI）
export { setChartAssetSourceCallback, type ChartAssetSourceResult } from "./callbacks";
export { ChartAssetSourceFlow } from "./asset-source-flow";

// スラッシュメニュー用アイテム（テーブル未選択状態のチャートブロックを挿入）
export const chartSlashItem = {
  // ラベルは getter で遅延評価する。トップレベルで t() を呼ぶと最初の読み込み時の
  // 言語で固定され、言語を切り替えても古いラベルが残る（項目は作り直されないため）。
  get title() { return t("slash.chart"); },
  get subtext() { return t("slash.chartSub"); },
  get group() { return t("slash.advancedGroup"); },
  icon: slashIcon(ChartSpline),
  onItemClick: (editor: any) => {
    const currentBlock = editor.getTextCursorPosition().block;
    editor.insertBlocks([{ type: "chart", props: {} }], currentBlock, "after");

    // 現在のブロックが空（スラッシュだけ）なら削除して置き換える
    const content = currentBlock.content;
    const isEmpty =
      Array.isArray(content) &&
      content.length <= 1 &&
      (!content[0] ||
        (content[0].type === "text" && content[0].text.replace("/", "").trim() === ""));
    if (isEmpty) {
      editor.removeBlocks([currentBlock]);
    }
    // 挿入直後はテーブル未選択なので、ブロック側がテーブル選択 UI を表示する
  },
  aliases: [
    "chart",
    "graph",
    "plot",
    "line",
    "bar",
    "histogram",
    "box",
    "boxplot",
    "チャート",
    "グラフ",
    "折れ線",
    "散布図",
    "scatter",
    "棒",
    "分布",
    "箱ひげ",
  ],
};
