// 紙の写真から入れるダイアログのストーリー（表示だけ。状態は持たず、操作は何もしない）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperNotesDialogView } from "./PaperNotesDialogView";
import type { PaperRecord, PaperStep } from "./types";

const meta: Meta<typeof PaperNotesDialogView> = {
  title: "Molecules/PaperNotesDialog",
  component: PaperNotesDialogView,
  parameters: { layout: "fullscreen" },
  args: { onClose: () => {} },
};
export default meta;
type Story = StoryObj<typeof PaperNotesDialogView>;

const steps: PaperStep[] = ["計量", "こねる", "一次発酵", "分割とベンチタイム", "成形", "二次発酵", "焼成", "冷却"].map(
  (title, i) => ({ blockId: `step-${i + 1}`, title }),
);

const rec = (id: string, over: Partial<PaperRecord>): PaperRecord => ({
  id,
  read: "",
  text: over.read ?? "",
  initialText: over.text ?? over.read ?? "",
  step: null,
  kind: "add",
  replaces: null,
  unsure: [],
  box: null,
  ...over,
});

// 写真の代わりに、罫線入りの SVG を置く
const photo =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#faf6ea"/>${Array.from(
      { length: 20 },
      (_, i) => `<line x1="30" x2="570" y1="${60 + i * 36}" y2="${60 + i * 36}" stroke="#c9c2ad"/>`,
    ).join("")}</svg>`,
  );

const records: PaperRecord[] = [
  rec("e1", { read: "室温 26 度", step: 1, box: [0.08, 0.08, 0.5, 0.05] }),
  rec("e2", { read: "強力粉 250g", step: 1, box: [0.08, 0.14, 0.4, 0.05] }),
  rec("e3", { read: "こね上げ温度 27 度", step: 2, unsure: ["27"], box: [0.08, 0.26, 0.55, 0.05] }),
  rec("e4", {
    read: "40 分で 2 倍",
    step: 3,
    unsure: ["40"],
    box: [0.08, 0.38, 0.4, 0.05],
  }),
  rec("e5", { read: "濡れ布巾をかけた", step: 3, box: [0.08, 0.44, 0.5, 0.05] }),
  rec("e6", {
    read: "210 度",
    text: "訂正: 200 度 → 210 度",
    initialText: "訂正: 200 度 → 210 度",
    kind: "correct",
    replaces: "200 度",
    step: 7,
    box: [0.08, 0.7, 0.3, 0.05],
  }),
  rec("e7", { read: "少し焦げた、次は温度を下げる", step: null, box: [0.08, 0.78, 0.7, 0.05] }),
  rec("e8", { read: "粗熱を取って 30 分", step: 8, box: [0.08, 0.86, 0.5, 0.05] }),
  rec("e9", { read: "パンの端に落書き", kind: "skip", prevKind: "add", step: null, box: [0.7, 0.02, 0.2, 0.04] }),
];

const images = [
  { fileId: "f1", name: "IMG_2041.jpg", uploadedAt: "2026-12-02T18:30:00+09:00" },
  { fileId: "f2", name: "パン作りの記録.png", uploadedAt: "2026-11-28T09:10:00+09:00" },
];

export const Pick: Story = { args: { stage: "pick", images } };
export const PickNoImages: Story = { args: { stage: "pick", images: [] } };
export const PickNotImage: Story = { args: { stage: "pick", images, pickMessage: "画像のファイルを選んでください" } };
export const Reading: Story = { args: { stage: "reading" } };
export const Review: Story = {
  args: { stage: "review", photoName: "IMG_2041.jpg", photoUrl: photo, records, steps, selectedId: "e6" },
};
export const ReviewNoBox: Story = {
  args: {
    stage: "review",
    photoName: "IMG_2041.jpg",
    photoUrl: photo,
    records: records.map((r) => ({ ...r, box: null })),
    steps,
    selectedId: "e3",
  },
};
export const ErrorState: Story = {
  args: { stage: "error", errorMessage: "つないでいるモデルは、画像を読めません。画像に対応したモデルを選んでください" },
};
