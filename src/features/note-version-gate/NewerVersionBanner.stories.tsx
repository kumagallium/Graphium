import type { Meta, StoryObj } from "@storybook/react-vite";
import { NewerVersionBanner } from "./NewerVersionBanner";

// 【表示の案・未合意】新しい版の Graphium が保存したページを、読むだけで開いたときの帯。
// 案 A（neutral）と案 B（warning）を、デスクトップ版・Web 版の両方で並べる。
const meta: Meta<typeof NewerVersionBanner> = {
  title: "Proposal/新しい版のページを読むだけで開く帯",
  component: NewerVersionBanner,
  args: { onUpdate: () => {}, updateAction: "desktop", tone: "neutral" },
};
export default meta;

type Story = StoryObj<typeof NewerVersionBanner>;

export const A_Neutral_Desktop: Story = { name: "案 A 目立たない面（デスクトップ版）" };
export const A_Neutral_Web: Story = { name: "案 A 目立たない面（Web 版）", args: { updateAction: "web" } };
export const B_Warning_Desktop: Story = { name: "案 B 警告の色（デスクトップ版）", args: { tone: "warning" } };
export const B_Warning_Web: Story = { name: "案 B 警告の色（Web 版）", args: { tone: "warning", updateAction: "web" } };
export const Checking: Story = { name: "更新を確かめている最中", args: { checking: true } };

/** 並べて見比べる（上が案 A、下が案 B） */
export const Compare: Story = {
  name: "見比べ",
  render: (args) => (
    <div className="flex flex-col gap-6 p-4 bg-background">
      {(["neutral", "warning"] as const).map((tone) => (
        <div key={tone} className="border border-border rounded-md overflow-hidden">
          <div className="px-6 pt-5 pb-2 text-2xl font-semibold text-foreground">食パンの試作 3 回目</div>
          <NewerVersionBanner {...args} tone={tone} />
          <div className="px-6 py-4 space-y-2 text-sm text-foreground">
            <p>強力粉 300 g、水 210 g、塩 5 g。</p>
            <p>一次発酵は 28 度で 60 分。</p>
          </div>
        </div>
      ))}
    </div>
  ),
};
