import type { Meta, StoryObj } from "@storybook/react-vite";
import { ReconnectNudgeBanner } from "./ReconnectNudgeBanner";

const meta: Meta<typeof ReconnectNudgeBanner> = {
  title: "MobileCapture/ReconnectNudgeBanner",
  component: ReconnectNudgeBanner,
  args: { count: 1, connecting: false, onConnect: () => {}, onDismiss: () => {} },
  decorators: [
    (Story) => (
      <div style={{ width: 375 }} className="bg-background">
        <Story />
      </div>
    ),
  ],
};
export default meta;

type Story = StoryObj<typeof ReconnectNudgeBanner>;

export const Default: Story = {};
export const Connecting: Story = { args: { count: 3, connecting: true } };
