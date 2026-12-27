import type { Meta, StoryObj } from "@storybook/react-vite";
import { BookletReadingView } from "./BookletReadingView";
import "../../app.css";

const TEXT = "[p. 1]\n## Sourdough, loaf 12\n- Flour 500 g, water 375 g (75 %)\n\n[p. 2]\n- Bulk ferment 5 h at 26 °C";

const meta: Meta<typeof BookletReadingView> = {
  title: "Booklet/BookletReading",
  component: BookletReadingView,
  parameters: { layout: "padded" },
  decorators: [(Story) => <div style={{ width: 280 }}><Story /></div>],
  args: { total: 50, read: 0, pending: 0, canRead: true, onRead: () => {}, onStop: () => {} },
};
export default meta;
type Story = StoryObj<typeof BookletReadingView>;

export const NotRead: Story = {};
export const Reading: Story = { args: { read: 12, pending: 38, text: TEXT, model: "Claude Opus" } };
/** 案: 欄には進みと入口だけを残し、文字は右パネルで 1 ページずつ見る */
export const OpensBesidePage: Story = { args: { read: 14, text: TEXT, model: "Claude Opus", onOpenText: () => {} } };
export const OpensBesidePageReading: Story = { args: { read: 14, pending: 36, text: TEXT, model: "Claude Opus", onOpenText: () => {} } };
export const Done: Story = { args: { read: 50, text: TEXT, model: "Claude Opus" } };
/** 続きを足した版、または途中で止めたとき */
export const Rest: Story = { args: { total: 58, read: 50, text: TEXT, model: "Claude Opus" } };
export const Failed: Story = { args: { read: 47, text: TEXT, model: "Claude Opus", error: "AI の返事が遅いので止めました。もう一度試すか、別のモデルを選んでください" } };
