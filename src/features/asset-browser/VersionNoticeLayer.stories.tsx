// VersionNoticeLayer のストーリー
// 層は実エディタに依存するので、印と小窓の中身だけを見せる。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { VersionChip, VersionPopoverContent, VERSION_CHIP_INSET, VERSION_POPOVER_WIDTH } from "./VersionNoticeLayer";
import "../../app.css";

const meta: Meta<typeof VersionChip> = {
  title: "Asset Browser / VersionNotice",
  component: VersionChip,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "ノートに貼った素材が古いバージョンのとき、絵の左上の内側に出る印と、押すと開く小窓。差し替えは利用者の操作だけで行う。",
      },
    },
  },
};
export default meta;
type Story = StoryObj<typeof VersionChip>;

const newest = { name: "proofing-curve.png", uploadedAt: "2026-10-12T09:30:00.000Z" };

/** 画像に見立てた枠の左上に印を置く */
export const Chip: Story = {
  render: () => (
    <div style={{ position: "relative", width: 360, height: 220, borderRadius: 6, background: "#e8ece6" }}>
      <VersionChip
        chipId="story"
        onClick={() => {}}
        style={{ position: "absolute", top: VERSION_CHIP_INSET, left: VERSION_CHIP_INSET }}
      />
    </div>
  ),
};

function Box({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
      style={{ width: VERSION_POPOVER_WIDTH }}
    >
      {children}
    </div>
  );
}

/** 差し替えられる小窓 */
export const Popover: Story = {
  render: () => (
    <Box>
      <VersionPopoverContent newest={newest} editable onSwap={() => {}} />
    </Box>
  ),
};

/** 編集できないノート */
export const PopoverReadOnly: Story = {
  render: () => (
    <Box>
      <VersionPopoverContent newest={newest} editable={false} onSwap={() => {}} />
    </Box>
  ),
};
