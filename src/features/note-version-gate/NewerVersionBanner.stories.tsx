import type { Meta, StoryObj } from "@storybook/react-vite";
import { NewerVersionBanner } from "./NewerVersionBanner";

// 新しい版の Graphium が保存したページを、読むだけで開いたときの帯（案 A: 目立たない面）。
const meta: Meta<typeof NewerVersionBanner> = {
  title: "Notes/NewerVersionBanner",
  component: NewerVersionBanner,
  args: { onUpdate: () => {}, updateAction: "desktop" },
};
export default meta;

type Story = StoryObj<typeof NewerVersionBanner>;

export const Desktop: Story = { name: "デスクトップ版" };
export const Web: Story = { name: "Web 版", args: { updateAction: "web" } };
export const Checking: Story = { name: "更新を確かめている最中", args: { checking: true } };

/** 知らない種類のブロックを含むページ（版は新しくない。「このまま編集する」を出す） */
export const UnknownBlocksOne: Story = {
  name: "知らない種類のブロック（1 つ）",
  args: { variant: "unknownBlocks", unknownTypes: ["gantt"], onEditAnyway: () => {} },
};
export const UnknownBlocksThree: Story = {
  name: "知らない種類のブロック（3 つ）",
  args: { variant: "unknownBlocks", unknownTypes: ["gantt", "kanban", "timeline"], onEditAnyway: () => {} },
};

/** ページの上に出した姿 */
export const InPage: Story = {
  name: "ページの上",
  render: (args) => (
    <div className="border border-border rounded-md overflow-hidden bg-background">
      <div className="px-6 pt-5 pb-2 text-2xl font-semibold text-foreground">食パンの試作 3 回目</div>
      <NewerVersionBanner {...args} />
      <div className="px-6 py-4 space-y-2 text-sm text-foreground">
        <p>強力粉 300 g、水 210 g、塩 5 g。</p>
        <p>一次発酵は 28 度で 60 分。</p>
      </div>
    </div>
  ),
};
