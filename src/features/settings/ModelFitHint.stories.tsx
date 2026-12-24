// 「モデルの目安」のストーリー。目安を出すのは音声ノートの欄だけ
// （3 段ごとの目安は、設定を「基本のモデル＋機能ごと」にしたときに外した）。
// 目安の中身は model-fit.ts をそのまま使う。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChevronDown } from "lucide-react";
import { SettingSection } from "./SettingSection";
import { ModelFitHint } from "./ModelFitHint";
import type { ModelSlot } from "./model-fit";

const meta = {
  title: "Molecules/ModelFitHint",
  component: ModelFitHint,
  parameters: { layout: "padded" },
} satisfies Meta<typeof ModelFitHint>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 部品だけ */
export const Default: Story = { args: { slot: "meeting" } };

type Row = { slot: ModelSlot; title: string; summary: string; empty: string };

function SlotRow({ row }: { row: Row }) {
  return (
    <SettingSection title={row.title} summary={row.summary} details={<p>（くわしく）</p>}>
      <div className="relative">
        <select
          className="w-full appearance-none rounded-md border border-border bg-background px-3 py-2 pr-8 text-sm text-foreground"
          defaultValue=""
          aria-label={row.title}
        >
          <option value="">{row.empty}</option>
          <option>claude-opus-5</option>
          <option>qwen3.6-35b-a3b</option>
          <option>qwen3.5-9b</option>
        </select>
        <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
      </div>
      <ModelFitHint slot={row.slot} />
    </SettingSection>
  );
}

/** 音声ノートの欄（デスクトップ版。空欄なら基本のモデル） */
export const MeetingSlot: Story = {
  args: { slot: "meeting" },
  render: () => (
    <div className="max-w-xl">
      <SlotRow row={{ slot: "meeting", title: "清書とまとめに使う AI モデル", summary: "文字起こしは AI モデルなしで動きます。清書とまとめのときだけ、ここで選んだモデルに文字を送ります", empty: "基本のモデルと同じ（claude-opus-5）" }} />
    </div>
  ),
};
