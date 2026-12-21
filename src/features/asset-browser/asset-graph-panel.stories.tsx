// AssetGraphPanel の Storybook
// 小さなグラフ（ふだんの見え方）と、1 つの素材から数百のトピックが出たときの見え方を確かめる

import type { Meta, StoryObj } from "@storybook/react-vite";
import { AssetGraphPanel } from "./asset-graph-panel";
import type { MediaIndexEntry } from "./media-index";
import { LocaleProvider } from "../../i18n";
import "../../app.css";

// 長いレビュー論文を取り込んだときのように、手法・材料・道具・人の名前が広く並ぶ題を作る
const SUBJECTS = [
  "ライ麦サワー種", "ポーリッシュ法", "オートリーズ", "湯種", "中種法", "ストレート法", "低温長時間発酵",
  "グルテンの網目構造", "デンプンの糊化", "メイラード反応", "カラメル化", "酵母の発酵", "乳酸菌",
  "加水率", "塩の役割", "モルトパウダー", "全粒粉", "強力粉", "準強力粉", "ライ麦粉", "スペルト小麦",
  "Dutch oven", "Banneton", "Bench scraper", "Lame", "Steam injection", "Baking stone", "Proofing box",
  "クープ", "窯伸び", "クラスト", "クラム", "気泡構造", "パンチ", "分割", "ベンチタイム", "成形", "最終発酵",
];
const ASPECTS = ["", "の温度管理", "の比較", "の測定", "の歴史", "と保存", "の失敗例", "の配合", "の時間", "（家庭用オーブン）"];

function denseEntry(count: number): MediaIndexEntry {
  const usedIn = Array.from({ length: count }, (_, i) => {
    const title = `${SUBJECTS[i % SUBJECTS.length]}${ASPECTS[Math.floor(i / SUBJECTS.length) % ASPECTS.length]}`;
    return { noteId: `wiki:topic-${i}`, noteTitle: title, blockId: `b${i}` };
  });
  return {
    fileId: `mat-review-${count}`,
    name: "A Review of Bread Science: From Fermentation to Crust Formation.pdf",
    type: "pdf",
    mimeType: "application/pdf",
    url: "",
    thumbnailUrl: "",
    uploadedAt: "2026-12-01T00:00:00.000Z",
    usedIn,
  };
}

const SMALL: MediaIndexEntry = {
  fileId: "mat-small",
  name: "Sourdough starter log.pdf",
  type: "pdf",
  mimeType: "application/pdf",
  url: "",
  thumbnailUrl: "",
  uploadedAt: "2026-12-01T00:00:00.000Z",
  usedIn: [
    { noteId: "note-1", noteTitle: "カンパーニュ 1 回目", blockId: "b1" },
    { noteId: "note-2", noteTitle: "カンパーニュ 2 回目（加水 75%）", blockId: "b2" },
    { noteId: "wiki:topic-a", noteTitle: "ライ麦サワー種", blockId: "b3" },
    { noteId: "wiki:topic-b", noteTitle: "低温長時間発酵", blockId: "b4" },
  ],
};

const meta: Meta<typeof AssetGraphPanel> = {
  title: "AssetBrowser/AssetGraphPanel",
  component: AssetGraphPanel,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <LocaleProvider>
        <div style={{ height: "100vh" }}>
          <Story />
        </div>
      </LocaleProvider>
    ),
  ],
  args: {
    onNavigateNote: () => {},
    getKnowledgeKind: () => "topic",
  },
};
export default meta;

type Story = StoryObj<typeof AssetGraphPanel>;

/** ふだんの大きさ。並べ方も題の出方も今までどおり */
export const Small: Story = { args: { entry: SMALL } };

/** 1 つの素材から 334 のトピック。乗せると周りが薄くなり、拡大すると間が開く */
export const DenseTopics: Story = { args: { entry: denseEntry(334) } };

/** さらに多い場合（1,000）。全体が画面に収まるところまで引ける */
export const VeryDenseTopics: Story = { args: { entry: denseEntry(1000) } };
