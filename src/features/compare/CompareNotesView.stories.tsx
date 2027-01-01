import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { getLocale, syncLocale } from "../../i18n";
import { CompareNotesView, type CompareIndexNote } from "./CompareNotesView";
import { plainDoc, sampleDoc, sinterDoc } from "./sample";

const docs: Record<string, any> = {
  a: sampleDoc("a", "230 °C", "7.2 cm"),
  b: sampleDoc("b", "250 °C", "8.1 cm"),
  c: sampleDoc("c", "270 °C", null),
};
const notes: CompareIndexNote[] = [
  { noteId: "a", title: "Country loaf, trial 1", createdAt: "2026-10-30", modifiedAt: "1" },
  { noteId: "b", title: "Country loaf, trial 2", createdAt: "2026-11-02", modifiedAt: "1" },
  { noteId: "c", title: "Country loaf, trial 3", createdAt: "2026-11-06", modifiedAt: "1" },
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

/** このストーリーを開いている間だけ日本語にする */
const inJapanese = () => {
  const before = getLocale();
  syncLocale("ja");
  return () => syncLocale(before);
};

// ── ステップの無いノート。本文を並べる（架空のパンの試作） ──

const plainDocs: Record<string, any> = {
  a: plainDoc("a", "強力粉 500 g・水 350 g。こね上げ 24 ℃。", "クラムが詰まり気味だった。"),
  b: plainDoc("b", "水を 375 g に増やした。一次発酵は冷蔵庫で一晩。", "気泡が大きくなった。底の焼き色は薄い。"),
  c: plainDoc("c", "水は 375 g のまま、予熱を 20 分延ばした。", "底まで色が付いた。"),
};
export const PlainNotes: Story = {
  args: { loadDoc: async (id) => plainDocs[id] ?? null },
  beforeEach: inJapanese,
};

// ── 比べた範囲・空欄・強調の説明。架空の焼結の記録を日本語で見る ──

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

/** ステップの値は同じで、印の無い本文だけが違う（相対密度 73% と 71%） */
export const SameInSteps: Story = { args: sameTemperature, beforeEach: inJapanese };
/** 真ん中のノートに値が無い。800 ℃ は、空欄を飛ばして 750 ℃ と比べる */
export const EmptyValueBetween: Story = { args: emptyValue, beforeEach: inJapanese };
