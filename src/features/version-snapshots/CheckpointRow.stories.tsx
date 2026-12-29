// 履歴パネルの自動の控えの行。右レールの下限幅（300px）で折れないことを確かめる

import type { Meta, StoryObj } from "@storybook/react-vite";
import { CheckpointRow } from "./CheckpointRow";

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

const meta: Meta<typeof CheckpointRow> = {
  title: "Molecules/CheckpointRow",
  component: CheckpointRow,
  decorators: [
    (Story) => (
      <div style={{ width: 300 }}>
        <Story />
      </div>
    ),
  ],
  args: {
    contentAt: ago(0),
    labels: { today: "今日", yesterday: "昨日", beforeRemoval: "消す前", restore: "この時点に戻す" },
    onOpen: () => {},
    onRestore: () => {},
  },
};
export default meta;
type Story = StoryObj<typeof CheckpointRow>;

export const Today: Story = {};
export const BeforeRemoval: Story = { args: { contentAt: ago(1), beforeRemoval: true } };
export const Older: Story = { args: { contentAt: ago(12), beforeRemoval: true, selected: true } };
export const ReadOnly: Story = { args: { onRestore: undefined } };
