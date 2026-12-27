// 「声で書く」のボタン（ノートのヘッダー、「…」の左）。状態ごとの見た目を確かめる。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { MoreHorizontal } from "lucide-react";
import { LocaleProvider } from "../../i18n";
import { VoiceWritingButtonView } from "./VoiceWritingButton";
import "../../app.css";

const noop = () => {};

const meta: Meta<typeof VoiceWritingButtonView> = {
  title: "Molecules/VoiceWritingButton",
  component: VoiceWritingButtonView,
  parameters: { layout: "centered" },
  args: { active: false, error: null, onToggle: noop },
  decorators: [
    (Story) => (
      <LocaleProvider>
        {/* ヘッダーの右端の並び（「…」の左）を真似る */}
        <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-2 pb-16 text-foreground">
          <Story />
          <span className="rounded-md p-1.5 text-muted-foreground"><MoreHorizontal size={16} /></span>
        </div>
      </LocaleProvider>
    ),
  ],
};
export default meta;
type Story = StoryObj<typeof VoiceWritingButtonView>;

export const Idle: Story = { name: "待機" };
export const Active: Story = { name: "使用中（赤い四角・押すと止める）", args: { active: true } };
export const MeetingBusy: Story = {
  name: "音声ノートの録音中（押せない）",
  args: { disabledReason: "録音中は使えません" },
};
export const ErrorBusy: Story = { name: "エラー（ほかで使用中）", args: { error: "busy" } };
export const ErrorModelMissing: Story = { name: "エラー（モデルが無い）", args: { error: "model-missing" } };
