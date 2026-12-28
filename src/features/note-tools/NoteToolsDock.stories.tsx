import type { Meta, StoryObj } from "@storybook/react-vite";
import { Camera, FileAudio, Mic, MoreHorizontal, PenLine, ScanText, StickyNote } from "lucide-react";
import { CaptureDockView } from "./CaptureDock";
import { NoteToolsDockView, type NoteTool } from "./NoteToolsDock";

// ノートの右下に置く道具のまとまり（PC でも触る端末でも同じ場所）。畳んだ姿・開いた姿・キーボードが出たときの姿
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
// 狭い幅（iPhone など）: キーボードが出ていても畳んだ丸で始める
export const KeyboardUpCompact: Story = { args: { keyboardUp: true, compact: true } };

// 全部の道具が並んだ姿（デスクトップ版・iPad で AI を使う設定のとき）。幅が足りない iPhone では 2 段になる
export const AllTools: Story = {
  args: {
    open: true,
    tools: [
      { id: "memo", icon: <StickyNote size={20} />, label: "Write a memo", shortLabel: "Memo", onClick: () => {}, dividerAfter: true },
      { id: "ink", icon: <PenLine size={20} />, label: "Handwriting", shortLabel: "Handwriting", onClick: () => {} },
      { id: "photo", icon: <Camera size={20} />, label: "Add a photo", shortLabel: "Photo", onClick: () => {} },
      { id: "paper", icon: <ScanText size={20} />, label: "Import handwriting", shortLabel: "Read paper", onClick: () => {} },
      { id: "voice", icon: <Mic size={20} />, label: "Write by voice", shortLabel: "Voice", onClick: () => {} },
      { id: "recording", icon: <FileAudio size={20} />, label: "Add from a recording…", shortLabel: "From audio", onClick: () => {} },
      { id: "more", icon: <MoreHorizontal size={20} />, label: "Insert a block", shortLabel: "Blocks", onClick: () => {} },
    ],
  },
};

// どの画面からでもメモ・素材に入れる入口（CaptureDock）。ノート以外の画面と PC で出る
const noop = () => {};
const captureActions = { onMemo: noop, onPhoto: noop, onRecord: noop, onUrl: noop };
export const CaptureFolded: Story = { render: () => <CaptureDockView open={false} actions={captureActions} /> };
export const CaptureOpen: Story = { render: () => <CaptureDockView open actions={captureActions} /> };
// 触る端末でノートを開いているとき: 書く道具の左に、区切りをはさんでメモが並ぶ
export const NoteToolsWithMemo: Story = {
  args: {
    open: true,
    tools: [{ id: "memo", icon: <StickyNote size={20} />, label: "Write a memo", onClick: noop, dividerAfter: true }, ...tools],
  },
};
