import type { Meta, StoryObj } from "@storybook/react-vite";
import { DemoTourCard } from "./DemoTourCard";

const meta: Meta<typeof DemoTourCard> = {
  title: "Molecules/DemoTourCard",
  component: DemoTourCard,
  parameters: { layout: "fullscreen" },
  decorators: [(Story) => <div style={{ height: 240 }}><Story /></div>],
  args: { index: 0, total: 3, onClose: () => {}, onGo: () => {} },
};
export default meta;

type Story = StoryObj<typeof DemoTourCard>;

/** 順路の札（1 / 3） */
export const FirstStep: Story = {
  args: { step: { title: "実験ノートを読む", body: "手順と条件がステップごとに残っています。" } },
};

/** 順路にない場所をリンクで開いたとき */
export const NotStarted: Story = {};
