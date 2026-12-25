import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { CompareNotesView, type CompareIndexNote } from "./CompareNotesView";
import { sampleDoc } from "./sample";

const docs: Record<string, any> = {
  a: sampleDoc("a", "230 °C", "7.2 cm"),
  b: sampleDoc("b", "250 °C", "8.1 cm"),
  c: sampleDoc("c", "270 °C", null),
};
const notes: CompareIndexNote[] = [
  { noteId: "a", title: "Country loaf, trial 1", createdAt: "2026-10-30", modifiedAt: "1", steps: [{}] },
  { noteId: "b", title: "Country loaf, trial 2", createdAt: "2026-11-02", modifiedAt: "1", steps: [{}] },
  { noteId: "c", title: "Country loaf, trial 3", createdAt: "2026-11-06", modifiedAt: "1", steps: [{}] },
];

const meta = {
  title: "Organisms/CompareNotesView",
  component: CompareNotesView,
  parameters: { layout: "fullscreen" },
  args: {
    noteIds: ["a", "b", "c"],
    notes,
    loadDoc: async (id: string) => docs[id] ?? null,
    onBack: () => {},
    onChangeNoteIds: () => {},
    onOpenNote: () => {},
    onOpenStep: () => {},
  },
  render: function Render(args) {
    const [ids, setIds] = useState(args.noteIds);
    return (
      <div style={{ height: 520 }}>
        <CompareNotesView {...args} noteIds={ids} onChangeNoteIds={setIds} />
      </div>
    );
  },
} satisfies Meta<typeof CompareNotesView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ThreeNotes: Story = {};
export const TwoNotes: Story = { args: { noteIds: ["a", "b"] } };
export const NothingDiffers: Story = { args: { noteIds: ["a", "b"], loadDoc: async () => docs.a } };
