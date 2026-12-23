// 設定 › ストレージ の「パソコンへ送る」（iPad・iPhone のアプリだけに出る行）。
// 見た目の部品（OutboxRootRowView）を、未設定と設定済みの 2 つで見せる。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { OutboxRootRowView } from "./OutboxRootRow";
import "../../app.css";

const meta: Meta<typeof OutboxRootRowView> = {
  title: "Settings / OutboxRootRow",
  component: OutboxRootRowView,
  args: { onPick: () => {}, onClear: () => {} },
  decorators: [
    (Story) => (
      <div className="w-[440px] bg-card border border-border rounded-lg p-4">
        <Story />
      </div>
    ),
  ],
};
export default meta;
type Story = StoryObj<typeof OutboxRootRowView>;

export const NotSet: Story = { args: { root: null } };
export const Set: Story = { args: { root: "/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Graphium" } };
