// 一覧で選んだノートに AI がまとめてタイトルを付ける画面（確かめてから変更する）
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useT } from "../../i18n";
import type { RenameProposal } from "@/ui/rename-review-dialog";
import { BulkNoteTitleDialog } from "./BulkNoteTitleDialog";
import "../../app.css";

const meta: Meta<typeof BulkNoteTitleDialog> = {
  title: "Organisms/BulkNoteTitleDialog",
  component: BulkNoteTitleDialog,
  parameters: { layout: "fullscreen" },
};
export default meta;
type Story = StoryObj<typeof BulkNoteTitleDialog>;

const NOTES = [
  { id: "a", name: "Voice note 2026-12-28 10:02" },
  { id: "b", name: "Voice note 2026-12-25 12:40" },
  { id: "c", name: "Voice note 2026-12-22 12:57" },
  { id: "d", name: "Voice note 2026-12-21 14:57" },
];
const TITLES: Record<string, string> = {
  a: "Choosing the hydration for the country loaf",
  b: "Why the oven runs 15 °C low",
  c: "Plan for the January baking class",
};

export const Review: Story = {
  name: "案がそろった姿（まとめの無い音声ノートを含む）",
  render: () => {
    const t = useT();
    return (
      <BulkNoteTitleDialog
        notes={NOTES}
        propose={async (id): Promise<RenameProposal> => (TITLES[id] ? { name: TITLES[id] } : { skipped: t("noteTitle.needsSummary") })}
        onApply={async () => {}}
        onClose={() => {}}
      />
    );
  },
};

export const Working: Story = {
  name: "考えている途中",
  render: () => (
    <BulkNoteTitleDialog
      notes={NOTES}
      propose={(id) => (id === "a" ? Promise.resolve({ name: TITLES.a }) : new Promise(() => {}))}
      onApply={async () => {}}
      onClose={() => {}}
    />
  ),
};
