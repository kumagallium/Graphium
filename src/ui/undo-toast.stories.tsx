// UndoToast — 右下の「〜しました　元に戻す」（Atoms）。
// 消す・しまう操作を確認なしで実行し、ここから戻せるようにする。約 6 秒で消える。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "../i18n";
import { Button } from "./button";
import { showUndoNotice, UndoToast, UndoToastHost } from "./undo-toast";
import "../app.css";

const meta: Meta<{ message: string }> = {
  title: "Atoms/UndoToast",
  args: { message: "ゴミ箱に移動しました" },
  render: (args) => (
    <LocaleProvider>
      <UndoToast message={args.message} onUndo={() => {}} />
    </LocaleProvider>
  ),
};
export default meta;

type Story = StoryObj<{ message: string }>;

export const Trashed: Story = { name: "ゴミ箱に移動" };

export const Archived: Story = { name: "アーカイブ", args: { message: "アーカイブしました" } };

export const Narrow: Story = {
  name: "狭い幅",
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const AboveOtherToast: Story = {
  name: "ほかの知らせの上に積む",
  render: (args) => (
    <LocaleProvider>
      <div className="gph-toast fixed bottom-4 right-4 w-80 rounded-lg border border-border bg-popover p-3 text-xs shadow-lg">
        ナレッジ化しています
      </div>
      <UndoToast message={args.message} onUndo={() => {}} />
    </LocaleProvider>
  ),
};

export const Interactive: Story = {
  name: "押して出す",
  render: (args) => (
    <LocaleProvider>
      <Button onClick={() => showUndoNotice({ message: args.message, onUndo: () => {} })}>知らせを出す</Button>
      <UndoToastHost />
    </LocaleProvider>
  ),
};
