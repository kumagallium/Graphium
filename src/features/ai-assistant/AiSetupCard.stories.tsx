// モデル未登録のときの案内。右のパネル用と、左ナビ（狭い幅）用
import type { Meta, StoryObj } from "@storybook/react-vite";
import { AiSetupCard } from "./AiSetupCard";
import "../../app.css";

const meta: Meta<typeof AiSetupCard> = {
  title: "AI Assistant/AiSetupCard",
  component: AiSetupCard,
};
export default meta;

type Story = StoryObj<typeof AiSetupCard>;

export const Panel: Story = {
  decorators: [(Story) => <div style={{ width: 340 }}><Story /></div>],
};

export const Sidebar: Story = {
  args: { compact: true },
  decorators: [(Story) => <div style={{ width: 256 }}><Story /></div>],
};
