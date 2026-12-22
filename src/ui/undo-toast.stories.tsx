// UndoToast — 右下の「〜しました　元に戻す」（Atoms）。
// 消す・しまう操作を確認なしで実行し、ここから戻せるようにする。約 6 秒で消える。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "../i18n";
import { Button } from "./button";
import { UndoToast, useUndoToast } from "./undo-toast";
import "../app.css";

function Demo({ message }: { message: string }) {
  const { notice, show, dismiss } = useUndoToast();
  return (
    <LocaleProvider>
      <Button onClick={() => show({ message, onUndo: () => {} })}>知らせを出す</Button>
      {notice && <UndoToast {...notice} onDone={dismiss} />}
    </LocaleProvider>
  );
}

const meta: Meta<typeof Demo> = {
  title: "Atoms/UndoToast",
  component: Demo,
  args: { message: "ゴミ箱に移動しました" },
};
export default meta;

type Story = StoryObj<typeof Demo>;

export const Trashed: Story = {
  name: "ゴミ箱に移動",
  render: (args) => (
    <LocaleProvider>
      <UndoToast message={args.message} onUndo={() => {}} />
    </LocaleProvider>
  ),
};

export const Archived: Story = { ...Trashed, name: "アーカイブ", args: { message: "アーカイブしました" } };

export const Narrow: Story = {
  ...Trashed,
  name: "狭い幅",
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const Interactive: Story = { name: "押して出す" };
