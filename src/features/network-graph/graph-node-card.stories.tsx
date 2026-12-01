// 最大化した近接グラフで、ノードのそばに出るカードの確認。
// ナレッジ（リアクションあり）・メモ・ノート（「開く」だけ）。リアクションはメモリ上の保存先で動く。

import { useState, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { installMemoryReactionProvider } from "../reactions/story-provider";
import { GraphNodeCard } from "./graph-node-card";

const meta: Meta<typeof GraphNodeCard> = {
  title: "Molecules/GraphNodeCard",
  component: GraphNodeCard,
  parameters: { layout: "padded" },
  decorators: [
    (Story, context) => {
      syncLocale((context.parameters.locale as "ja" | "en" | undefined) ?? "ja");
      return (
        <LocaleProvider>
          <Story />
        </LocaleProvider>
      );
    },
  ],
};
export default meta;
type Story = StoryObj<typeof GraphNodeCard>;

/** グラフの背景に見立てた枠。カードはこの中に absolute で置く */
function Stage({ children }: { children: ReactNode }) {
  // 保存先は 1 度だけ差す（描画のたびに差し直さない）
  useState(() => installMemoryReactionProvider());
  return (
    <div className="relative rounded-lg border border-border-subtle" style={{ width: 420, height: 200, background: "#fafdf7" }}>
      {children}
    </div>
  );
}

const noop = () => {};

export const Knowledge: Story = {
  name: "ナレッジ（リアクションあり）",
  render: () => (
    <Stage>
      <GraphNodeCard
        title="高温アニールで相純度が上がるが、粒径が大きくなると熱伝導率の評価に影響する"
        kindLabel="知見"
        reactionTarget="wiki:story-claim"
        onOpen={noop}
        onClose={noop}
        style={{ left: 24, top: 24 }}
      />
    </Stage>
  ),
};

export const Memo: Story = {
  name: "メモ",
  render: () => (
    <Stage>
      <GraphNodeCard
        title="測定の前に試料を 10 分置く"
        kindLabel="メモ"
        reactionTarget="memo:story-memo"
        onOpen={noop}
        onClose={noop}
        style={{ left: 24, top: 24 }}
      />
    </Stage>
  ),
};

export const Note: Story = {
  name: "ノート（開くだけ）",
  render: () => (
    <Stage>
      <GraphNodeCard title="アニール条件の検討" kindLabel="ノート" onOpen={noop} onClose={noop} style={{ left: 24, top: 24 }} />
    </Stage>
  ),
};
