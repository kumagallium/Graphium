// 素材の詳細に出す「ステップ」の一覧の見本

import type { Meta, StoryObj } from "@storybook/react-vite";
import { MaterialSidePeek } from "./MaterialSidePeek";
import type { MaterialStepSource } from "./MaterialStepsSection";
import { mergedPage, samplePage, sampleStep } from "./material-steps.sample";
import type { MediaIndexEntry } from "./media-index";
import "../../app.css";

const IMAGE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300"><rect width="480" height="300" fill="#e9ddc8"/><ellipse cx="240" cy="160" rx="180" ry="95" fill="#c69a5b"/><ellipse cx="240" cy="165" rx="160" ry="78" fill="#f3e6cc"/></svg>')}`;

const long = Array.from({ length: 8 }, (_, i) =>
  sampleStep(`s${i}`, `Step ${i + 1}`, { Time: `${(i + 1) * 5} min` }, i === 7 ? IMAGE : undefined));
const received = samplePage([sampleStep("bake", "Bake", { Temperature: "230 ℃" }, IMAGE)], []);
received.provLinks.push({
  id: "l", type: "informed_by", layer: "prov", createdBy: "human", sourceBlockId: "bake", targetBlockId: "knead",
  targetNoteId: "dough", targetNoteTitle: "Dough for the week", targetStepTitle: "Knead",
});

const PAGES: Record<string, [string, any]> = {
  merged: ["Country loaf, 3rd bake", mergedPage(IMAGE)],
  received: ["Country loaf, 4th bake", received],
  long: ["Croissant", samplePage(long, long.slice(1).map((s, i) => [s.id, `s${i}`]))],
  outside: ["Shopping list", samplePage([], [])],
};

const source: MaterialStepSource = {
  loadDoc: async (id) => ({ version: 6, title: PAGES[id][0], pages: [PAGES[id][1]] }) as any,
  noteOf: (id) => ({ title: PAGES[id][0], modifiedAt: "1" }),
  onOpenStep: () => {},
};

function Peek({ notes }: { notes: string[] }) {
  const entry: MediaIndexEntry = {
    fileId: notes.join("-"), name: "crumb.png", type: "image", mimeType: "image/png", url: IMAGE, thumbnailUrl: IMAGE,
    uploadedAt: "2026-12-20T09:00:00Z",
    usedIn: notes.map((noteId) => ({ noteId, noteTitle: PAGES[noteId][0], blockId: "x" })),
  };
  return (
    <div style={{ display: "flex", justifyContent: "flex-end", height: "100vh" }}>
      <MaterialSidePeek inline entry={entry} onClose={() => {}} onNavigateNote={() => {}} mediaIndex={null} stepSource={source} />
    </div>
  );
}

const meta: Meta<typeof Peek> = {
  title: "AssetBrowser/MaterialSteps",
  component: Peek,
  parameters: { layout: "fullscreen" },
};
export default meta;
type Story = StoryObj<typeof Peek>;

/** 2 つの道が合わさる。画像へつながらない「Weigh」は出ない */
export const Merged: Story = { args: { notes: ["merged"] } };
/** 前のステップが別のノートにある */
export const FromAnotherNote: Story = { args: { notes: ["received"] } };
/** 5 つを超えると途中を畳む */
export const Long: Story = { args: { notes: ["long"] } };
/** 2 つのノートで使っている */
export const TwoNotes: Story = { args: { notes: ["merged", "received"] } };
/** ステップの外にある画像。今までどおりグラフが開く */
export const OutsideSteps: Story = { args: { notes: ["outside"] } };
