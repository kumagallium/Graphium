// SkillDialog の作成 / 編集モードの見た目確認用ストーリー
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SkillDialog } from "./SkillDialog";
import "../../app.css";

const meta: Meta<typeof SkillDialog> = {
  title: "Skill/SkillDialog",
  component: SkillDialog,
  parameters: { layout: "fullscreen" },
};
export default meta;

type Story = StoryObj<typeof SkillDialog>;

// 新規作成。全項目が初期値（説明は空、全言語、使う場面はチャットとナレッジ）。
export const Create: Story = {
  args: {
    mode: "create",
    onClose: () => {},
    onSubmit: () => {},
  },
};

// 使う場面を選んだ状態（手順の抽出と録音の要約だけ）。
export const WithPurposes: Story = {
  args: {
    mode: "edit",
    initial: {
      title: "Lab Protocol Reader",
      description: "実験手順の粒度と用語を揃える",
      availableForIngest: false,
      purposes: ["procedure", "summary"],
      language: "ja",
    },
    onClose: () => {},
    onSubmit: () => {},
  },
};

// 既存 Skill の編集。初期値がフォームに反映され、ボタンが「Save」になる。
export const Edit: Story = {
  args: {
    mode: "edit",
    initial: {
      title: "Literature Reviewer",
      description: "先行研究を要約し、観点と限界を抽出する",
      availableForIngest: true,
      language: "ja",
    },
    onClose: () => {},
    onSubmit: () => {},
  },
};
