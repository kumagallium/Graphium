// メモを書く欄の「@」。欄に @ を打つと、過去のメモとノートの候補が出る。
// 選んで Enter で保存すると、一覧のメモの下に相手が並ぶ。

import { useEffect, useMemo, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import { MemoComposer } from "../asset-browser/MemoComposer";
import { MemoList } from "../asset-browser/MemoList";
import type { GraphiumIndex } from "../navigation/index-file";
import { setMemoConnectSources } from "./connect-sources";
import { useMemoConnectionsForMemos } from "./MemoConnectionsSection";
import { installMemoryMemoConnectionProvider } from "./story-provider";

const EARLIER: CaptureEntry[] = [
  { id: "p1", text: "Cold overnight proof: slower, but the crumb smells sweeter.", createdAt: "2026-11-20T21:10:00.000Z", sourceNote: { fileId: "n1", title: "Baguette, trial 2" } },
  { id: "p2", text: "Proofing by the window worked better than the oven light.", createdAt: "2026-10-12T08:20:00.000Z" },
  { id: "p3", text: "You can add salt but not take it out.", createdAt: "2026-09-03T19:05:00.000Z", sourceNote: { fileId: "n3", title: "Curry, trial 3" } },
];
const note = (noteId: string, title: string, modifiedAt: string) => ({
  noteId, title, modifiedAt, createdAt: modifiedAt, headings: [], labels: [], outgoingLinks: [],
});
const NOTES = {
  version: 1,
  updatedAt: "2026-12-01T00:00:00.000Z",
  notes: [
    note("n1", "Baguette, trial 2: cold proof", "2026-11-21T08:00:00.000Z"),
    note("n2", "Proofing times and temperatures", "2026-11-02T08:00:00.000Z"),
    note("n3", "Curry, trial 3", "2026-09-04T08:00:00.000Z"),
  ],
} as unknown as GraphiumIndex;

function Panel() {
  const [memos, setMemos] = useState<CaptureEntry[]>([]);
  const captureIndex = useMemo<CaptureIndex>(() => ({ version: 1, updatedAt: "", captures: [...memos, ...EARLIER] }), [memos]);
  useEffect(() => {
    setMemoConnectSources({ captureIndex, noteIndex: NOTES, openMemo: () => {}, openNote: () => {} });
    return () => setMemoConnectSources(null);
  }, [captureIndex]);
  const renderBelow = useMemoConnectionsForMemos(memos, captureIndex, "panel", true);
  return (
    <div>
      <MemoComposer
        onSubmit={async (text) => {
          const id = `new${memos.length}`;
          setMemos((prev) => [{ id, text, createdAt: "2026-12-21T09:00:00.000Z" }, ...prev]);
          return { id };
        }}
      />
      <MemoList memos={memos} reactions onEditMemo={() => {}} onDeleteMemo={() => {}} renderBelow={renderBelow} />
    </div>
  );
}

const meta: Meta<typeof Panel> = {
  title: "Molecules/MemoMention",
  component: Panel,
  loaders: [
    async () => {
      installMemoryMemoConnectionProvider();
      return {};
    },
  ],
  decorators: [
    (Story) => (
      <div style={{ width: 340 }} className="rounded-lg border border-border-subtle bg-card">
        <Story />
      </div>
    ),
  ],
};
export default meta;
type Story = StoryObj<typeof Panel>;

export const Default: Story = { name: "@ で過去のメモ・ノートとつなげる" };
export const ManualEnglish: Story = { name: "Manual (English, bread world)", parameters: { locale: "en" } };
