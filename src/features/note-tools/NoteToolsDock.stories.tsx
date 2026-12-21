import type { Meta, StoryObj } from "@storybook/react-vite";
import { Camera, MoreHorizontal, PenLine } from "lucide-react";
import { NoteToolsDockView, type NoteTool } from "./NoteToolsDock";

// ノートの右下に置く道具のまとまり（触る端末だけ）。畳んだ姿・開いた姿・キーボードが出たときの姿
const tools: NoteTool[] = [
  { id: "ink", icon: <PenLine size={20} />, label: "Handwriting", onClick: () => {} },
  { id: "paper", icon: <Camera size={20} />, label: "From a photo of paper", onClick: () => {} },
  { id: "more", icon: <MoreHorizontal size={20} />, label: "More blocks", onClick: () => {} },
];

const meta: Meta<typeof NoteToolsDockView> = {
  title: "Features/NoteToolsDock",
  component: NoteToolsDockView,
  args: { tools, open: false, keyboardUp: false, onToggle: () => {}, onPick: () => {} },
  decorators: [
    (Story) => (
      <div className="flex justify-end p-6">
        <Story />
      </div>
    ),
  ],
};
export default meta;
type Story = StoryObj<typeof NoteToolsDockView>;

export const Folded: Story = {};
export const Open: Story = { args: { open: true } };
export const KeyboardUp: Story = { args: { keyboardUp: true } };
