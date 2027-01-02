import type { Meta, StoryObj } from "@storybook/react-vite";
import { VoiceWritingStatusView } from "./VoiceWritingStatus";

const meta: Meta<typeof VoiceWritingStatusView> = {
  title: "Voice Writing/Status",
  component: VoiceWritingStatusView,
  args: { phase: "listening", unheard: false, onStop: () => {} },
};
export default meta;
type Story = StoryObj<typeof VoiceWritingStatusView>;

export const Listening: Story = {};
export const Unheard: Story = { args: { unheard: true } };
export const Transcribing: Story = { args: { phase: "transcribing" } };
