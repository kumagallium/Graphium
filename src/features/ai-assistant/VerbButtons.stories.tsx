// ノートの横のチャットが空のとき、引用つきのノートに出す「引用について AI に聞く」ボタン
// ⌘K の箱から移した（検索の箱は検索だけにして、AI への問いはチャットの側に置く）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { VerbButtons } from "./VerbButtons";

/** チャットパネルの空の状態を模した枠（実物の空メッセージの文言と同じ並び） */
function EmptyPanelFrame({ citationCount }: { citationCount: number }) {
  const [sent, setSent] = useState<string | null>(null);
  return (
    <div
      style={{
        width: 340,
        border: "1px solid var(--rule-2)",
        background: "var(--paper)",
        borderRadius: "var(--r-1)",
        padding: "12px",
      }}
    >
      <div
        style={{ fontSize: 12, color: "var(--ink-3)", textAlign: "center", padding: "24px 0 16px" }}
      >
        <span style={{ display: "block" }}>
          ページ全体や選択ブロックについて AI に質問できます。
        </span>
        <span style={{ display: "block" }}>⌘+Enter で送信</span>
      </div>
      <VerbButtons citationCount={citationCount} onPick={(prompt) => setSent(prompt)} />
      {sent && (
        <div style={{ fontSize: 11, color: "var(--ink-3)", marginTop: 8 }}>
          送られるプロンプト: {sent}
        </div>
      )}
    </div>
  );
}

const meta: Meta<typeof EmptyPanelFrame> = {
  title: "Molecules/ChatVerbButtons",
  component: EmptyPanelFrame,
  parameters: { layout: "centered" },
};
export default meta;
type Story = StoryObj<typeof EmptyPanelFrame>;

/** 空の状態・引用つき（AI に聞くボタン）。押すとプロンプトが下に出る */
export const EmptyWithCitations: Story = {
  name: "空の状態・引用つき（AI に聞くボタン）",
  args: { citationCount: 3 },
};

/** 引用が無いノートでは、ボタンは出ない（既存の案内文だけ） */
export const EmptyNoCitations: Story = {
  name: "空の状態・引用なし（ボタンは出ない）",
  args: { citationCount: 0 },
};
