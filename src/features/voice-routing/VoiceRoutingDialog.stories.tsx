// 声の記録を振り分けるダイアログのストーリー（表示だけ。状態は持たず、操作は何もしない）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { VoiceRoutingDialogView } from "./VoiceRoutingDialogView";
import { END_OF_NOTE, type RoutedRecord, type RoutingStep } from "./types";

const meta: Meta<typeof VoiceRoutingDialogView> = {
  title: "Molecules/VoiceRoutingDialog",
  component: VoiceRoutingDialogView,
  parameters: { layout: "fullscreen" },
  args: { onClose: () => {} },
};
export default meta;
type Story = StoryObj<typeof VoiceRoutingDialogView>;

const steps: RoutingStep[] = ["計量", "こねる", "一次発酵", "分割とベンチタイム", "成形", "二次発酵", "焼成", "冷却"].map(
  (title, i) => ({ blockId: `step-${i + 1}`, title }),
);

const decided: RoutedRecord[] = [
  { utteranceId: "u1", startMs: 5_000, heard: "室温は26度 開始は10時5分", kind: "memo", step: 1, memo: "室温は 26 度、開始は 10 時 5 分" },
  { utteranceId: "u2", startMs: 1_260_000, heard: "数字発酵のところに40分で2倍に膨らんだ", kind: "memo", step: 3, memo: "40 分で 2 倍にふくらんだ" },
  { utteranceId: "u3", startMs: 1_320_000, heard: "発酵のところに乾燥しないように濡れ布巾をかけた", kind: "memo", step: 3, memo: "乾燥しないように濡れ布巾をかけた" },
  { utteranceId: "u4", startMs: 2_400_000, heard: "小生の温度を200度から210度に変更", kind: "memo", step: 7, memo: "焼成の温度を 200 度から 210 度に変更" },
  { utteranceId: "u5", startMs: 600_000, heard: "はい次いきます", kind: "skip", step: null, memo: "" },
];

const undecided: RoutedRecord[] = decided.map((r) =>
  r.utteranceId === "u3" ? { ...r, step: null } : r,
);

const recordings = [
  { fileId: "f1", name: "meeting-20261202-1005.wav", uploadedAt: "2026-12-02T11:30:00+09:00" },
  { fileId: "f2", name: "パン作りの記録.m4a", uploadedAt: "2026-11-28T09:10:00+09:00" },
];

export const Pick: Story = { args: { stage: "pick", recordings, noTranscriptFileId: "f2" } };
export const PickEmpty: Story = { args: { stage: "pick", recordings: [] } };
export const Routing: Story = { args: { stage: "routing", progress: { done: 1, total: 3 } } };
export const ReviewWithUndecided: Story = {
  args: { stage: "review", recordingName: "meeting-20261202-1005.wav", recordingStart: new Date(2026, 11, 2, 10, 5), records: undecided, steps, playingId: "u2" },
};
export const ReviewAllDecided: Story = {
  args: { stage: "review", recordingName: "パン作りの記録.m4a", recordingStart: null, records: decided, steps },
};
export const ErrorState: Story = {
  args: { stage: "error", errorMessage: "録音が長すぎて一度に振り分けられません", onPickAnother: () => {} },
};

/** ステップの無いノート: AI は振り分けず、聞き取ったままの文が「本文の最後（ステップの外）」に並ぶ */
export const ReviewWithoutSteps: Story = {
  args: {
    stage: "review",
    recordingName: "パン作りの記録.m4a",
    recordingStart: null,
    records: decided.map((r) => ({ ...r, kind: "memo", step: END_OF_NOTE, memo: r.heard })),
    steps: [],
  },
};
