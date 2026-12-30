// 声の記録を振り分けるダイアログのストーリー
// 多くは表示だけ（操作は何もしない）。「操作:」の 3 つは、模擬データと useState で次の画面へ進む

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  VoiceRoutingDialogView,
  type VoiceRoutingRecovery,
  type VoiceRoutingStage,
} from "./VoiceRoutingDialogView";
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
export const PickLoading: Story = { args: { stage: "pick", recordings: null } };
export const ErrorListLoad: Story = {
  args: { stage: "error", errorRecovery: "reload", errorMessage: "録音の一覧を読み込めませんでした" },
};
export const ErrorTooLong: Story = {
  args: { stage: "error", errorRecovery: "pickAnother", errorMessage: "録音が長すぎて一度に振り分けられません" },
};
export const ErrorTemporary: Story = {
  args: {
    stage: "error",
    errorRecovery: "retry",
    errorMessage: "振り分けられませんでした（Failed to fetch）。もう一度お試しください",
  },
};

/** 失敗の画面から主ボタンで次へ進めることを確かめる模擬（AI も実データも使わない） */
function RecoveryDemo({ recovery, message }: { recovery: VoiceRoutingRecovery; message: string }) {
  // 一覧の読み込みの失敗は開いた直後、ほかの 2 つは録音を選んだあとに出る
  const [stage, setStage] = useState<VoiceRoutingStage>(recovery === "reload" ? "error" : "pick");
  const [picked, setPicked] = useState(recordings[0].name);
  return (
    <VoiceRoutingDialogView
      stage={stage}
      onClose={() => {}}
      recordings={recordings}
      onPick={(fileId) => {
        setPicked(recordings.find((r) => r.fileId === fileId)?.name ?? "");
        setStage("error");
      }}
      errorMessage={message}
      errorRecovery={recovery}
      onReload={() => setStage("pick")}
      onPickAnother={() => setStage("pick")}
      onRetry={() => setStage("review")}
      recordingName={picked}
      records={decided}
      steps={steps}
    />
  );
}

export const FlowListLoad: Story = {
  name: "操作: 一覧の読み込み失敗 → 読み直す → 一覧",
  render: () => <RecoveryDemo recovery="reload" message="録音の一覧を読み込めませんでした" />,
};
export const FlowTooLong: Story = {
  name: "操作: 長すぎる → 別の録音を選ぶ → 一覧（録音を 1 つ押して始める）",
  render: () => <RecoveryDemo recovery="pickAnother" message="録音が長すぎて一度に振り分けられません" />,
};
export const FlowTemporary: Story = {
  name: "操作: 一時的な失敗 → もう一度 → 確かめる画面（録音を 1 つ押して始める）",
  render: () => (
    <RecoveryDemo recovery="retry" message="振り分けられませんでした（Failed to fetch）。もう一度お試しください" />
  ),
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
