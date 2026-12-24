// 全体グラフの検索欄の下に出す該当一覧（SearchMatchList）の Storybook

import type { Meta, StoryObj } from "@storybook/react-vite";
import { SearchMatchList } from "./global-graph-view";

const meta: Meta<typeof SearchMatchList> = {
  title: "Graph/Global Graph Search List",
  component: SearchMatchList,
  args: {
    onPick: () => {},
    moreLabel: (count: number) => `ほかに ${count} 件`,
  },
};
export default meta;

type Story = StoryObj<typeof SearchMatchList>;

const match = (i: number, label: string) => ({ id: `m${i}`, label });

export const Few: Story = {
  args: {
    matches: [
      match(1, "アニール条件の検討"),
      match(2, "高温アニールで相純度が上がる"),
      match(3, "アニール温度を変えて相純度と格子定数の変化を比べた長い題のノート"),
    ],
  },
};

/** 上限を超えると末尾に残りの件数が出る */
export const OverLimit: Story = {
  args: { matches: Array.from({ length: 63 }, (_, i) => match(i, `試料 ${i + 1} の測定`)) },
};
