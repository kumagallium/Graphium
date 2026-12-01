// ゴミ箱・アーカイブビューのストーリー。
// 行のドラッグ / Shift+クリックの範囲選択と、題のクリック（アーカイブ）の両立を確かめる。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { TrashView } from "./TrashView";
import type { NoteIndexEntry } from "./index-file";

const meta: Meta = {
  title: "Features/TrashView",
  parameters: { layout: "fullscreen" },
};
export default meta;

type Story = StoryObj;

const TITLES = [
  "カンパーニュの配合の下書き",
  "発酵箱の温度メモ",
  "ベーグルの試し焼き",
  "湯種の比率の比べ",
  "ライ麦の吸水",
  "焼き色の記録",
  "酵母の継ぎ方",
  "塩の量の見直し",
];

const entries = (flag: "deletedAt" | "archivedAt"): NoteIndexEntry[] =>
  TITLES.map((title, i) => ({
    noteId: `${flag}-${i}`,
    title,
    createdAt: "2026-11-01T00:00:00Z",
    modifiedAt: "2026-11-01T00:00:00Z",
    [flag]: `2026-11-10T09:${String(59 - i).padStart(2, "0")}:00Z`,
    headings: [],
    labels: [],
    outgoingLinks: [],
  }));

const trashed = entries("deletedAt");
const archived = entries("archivedAt");

function Frame() {
  const [opened, setOpened] = useState("");
  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <TrashView
        rawNoteIndex={null}
        trashedNotes={trashed}
        archivedNotes={archived}
        onBack={() => {}}
        onRestore={async () => {}}
        onPermanentDelete={async () => {}}
        onRestoreArchive={async () => {}}
        onSendArchiveToTrash={async () => {}}
        onOpenArchived={(id) => setOpened(id)}
      />
      <div data-testid="opened" className="p-2 text-xs text-muted-foreground">{opened}</div>
    </div>
  );
}

export const RangeSelect: Story = {
  name: "ドラッグで範囲選択",
  render: () => {
    syncLocale("ja");
    return (
      <LocaleProvider>
        <Frame />
      </LocaleProvider>
    );
  },
};
