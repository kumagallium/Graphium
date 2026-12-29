import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { getLocale, syncLocale } from "../../i18n";
import { CompareNotesView, type CompareIndexNote, type CompareNotesViewProps } from "./CompareNotesView";
import { sampleDoc, sinterDoc } from "./sample";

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

// ── 比べる範囲・空欄・強調の説明の改善案（合意前）。架空の焼結の記録を日本語で見る ──

const sinterDocs: Record<string, any> = {
  same1: sinterDoc("same1", "920 ℃", "相対密度は 73% だった"),
  same2: sinterDoc("same2", "920 ℃", "相対密度は 71% だった"),
  gap1: sinterDoc("gap1", "750 ℃"),
  gap2: sinterDoc("gap2", ""),
  gap3: sinterDoc("gap3", "800 ℃"),
};
const sinterEntry = (noteId: string, n: number): CompareIndexNote => ({
  noteId,
  title: `焼結 試料 ${n}（見本）`,
  createdAt: `2026-11-0${n}`,
  modifiedAt: "1",
  steps: [{}],
});
const sameTemperature: Story["args"] = {
  noteIds: ["same1", "same2"],
  notes: [sinterEntry("same1", 1), sinterEntry("same2", 2)],
  loadDoc: async (id) => sinterDocs[id] ?? null,
};
const emptyValue: Story["args"] = {
  noteIds: ["gap1", "gap2", "gap3"],
  notes: [sinterEntry("gap1", 1), sinterEntry("gap2", 2), sinterEntry("gap3", 3)],
  loadDoc: async (id) => sinterDocs[id] ?? null,
};

/** このストーリーを開いている間だけ日本語にする */
const inJapanese = () => {
  const before = getLocale();
  syncLocale("ja");
  return () => syncLocale(before);
};

function CurrentVsProposed(args: CompareNotesViewProps) {
  return (
    <div>
      {(["current", "proposed"] as const).map((explain) => (
        <section key={explain}>
          <h2 style={{ margin: 0, padding: "8px 16px", background: "var(--color-muted, #eee)", fontSize: 14 }}>
            {explain === "current" ? "現状" : "改善案"}
          </h2>
          <div style={{ height: 400 }}>
            <CompareNotesView {...args} explain={explain} />
          </div>
        </section>
      ))}
    </div>
  );
}

export const SameTemperature_CurrentVsProposed: Story = {
  args: sameTemperature,
  beforeEach: inJapanese,
  render: (args) => <CurrentVsProposed {...args} />,
};
export const SameTemperature_Proposed: Story = { args: { ...sameTemperature, explain: "proposed" }, beforeEach: inJapanese };
export const EmptyValue_CurrentVsProposed: Story = {
  args: emptyValue,
  beforeEach: inJapanese,
  render: (args) => <CurrentVsProposed {...args} />,
};
export const EmptyValue_Proposed: Story = { args: { ...emptyValue, explain: "proposed" }, beforeEach: inJapanese };
