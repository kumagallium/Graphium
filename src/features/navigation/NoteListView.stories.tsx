// ノート一覧ビューの Storybook ストーリー
// NoteListView / NoteListToolbar / RecentNotes を確認する

import { useState, type ComponentType } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { NoteListView } from "./NoteListView";
import { RecentNotes } from "./RecentNotes";
import type { GraphiumIndex } from "./index-file";
import { buildFolderTree, childFoldersOf, collectFolderSource } from "../note-context/folder-tree-model";
import "../../app.css";

// ── モックデータ ──

const now = new Date();
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000).toISOString();

const MOCK_INDEX: GraphiumIndex = {
  version: 1,
  updatedAt: now.toISOString(),
  notes: [
    {
      noteId: "note-1",
      // 共有フォルダに共有しているノート（題の横に共有の印が出る）
      sharedEntryId: "shared-1",
      title: "Cu粉末の焼結実験（第1回）",
      modifiedAt: hoursAgo(2),
      createdAt: daysAgo(14),
      headings: [{ blockId: "h1", text: "焼結条件の検討", level: 2 }],
      labels: [
        { blockId: "b1", label: "procedure", preview: "焼結条件の検討" },
        { blockId: "b2", label: "material", preview: "Cu粉末 1g" },
        { blockId: "b3", label: "output", preview: "焼結体（密度 85%）" },
        { blockId: "b4", label: "attribute", preview: "温度: 800℃" },
      ],
      outgoingLinks: [
        { targetNoteId: "note-2", layer: "prov" },
        { targetNoteId: "note-3", layer: "prov" },
        { targetNoteId: "note-5", layer: "prov" },
      ],
    },
    {
      noteId: "note-2",
      title: "シリカ管の前処理手順",
      modifiedAt: hoursAgo(5),
      createdAt: daysAgo(21),
      headings: [{ blockId: "h2", text: "洗浄工程", level: 2 }],
      labels: [
        { blockId: "b5", label: "procedure", preview: "洗浄工程" },
        { blockId: "b6", label: "material", preview: "シリカ管" },
      ],
      outgoingLinks: [{ targetNoteId: "note-4", layer: "prov" }],
    },
    {
      noteId: "note-3",
      title: "XRD 分析結果",
      modifiedAt: daysAgo(1),
      createdAt: daysAgo(7),
      headings: [],
      labels: [
        { blockId: "b7", label: "output", preview: "Cu2O ピーク確認" },
      ],
      outgoingLinks: [],
    },
    {
      noteId: "note-4",
      title: "実験器具の仕様一覧",
      modifiedAt: daysAgo(3),
      createdAt: daysAgo(30),
      headings: [],
      labels: [
        { blockId: "b8", label: "material", preview: "管状炉 KTF-040N" },
        { blockId: "b9", label: "attribute", preview: "最高温度: 1100℃" },
      ],
      outgoingLinks: [],
    },
    {
      noteId: "note-5",
      title: "焼結パラメータ最適化メモ",
      modifiedAt: daysAgo(5),
      createdAt: daysAgo(10),
      headings: [{ blockId: "h3", text: "温度プロファイル", level: 2 }],
      labels: [
        { blockId: "b10", label: "attribute", preview: "昇温速度: 5℃/min" },
      ],
      outgoingLinks: [
        { targetNoteId: "note-1", layer: "prov" },
        { targetNoteId: "note-4", layer: "prov" },
        { targetNoteId: "note-6", layer: "knowledge" },
      ],
    },
    {
      noteId: "note-6",
      title: "文献レビュー: Cu焼結の最適条件",
      modifiedAt: daysAgo(12),
      createdAt: daysAgo(20),
      headings: [],
      labels: [],
      outgoingLinks: [{ targetNoteId: "note-1", layer: "knowledge" }],
    },
    {
      noteId: "note-7",
      // 計画のノート（題の横に計画の印が出る）
      kind: "plan",
      title: "第2回焼結実験の計画",
      modifiedAt: hoursAgo(1),
      createdAt: daysAgo(2),
      headings: [{ blockId: "h4", text: "実験計画", level: 2 }],
      labels: [
        { blockId: "b11", label: "procedure", preview: "実験計画" },
        { blockId: "b12", label: "material", preview: "Cu粉末 2g" },
        { blockId: "b13", label: "material", preview: "Ni粉末 0.5g" },
        { blockId: "b14", label: "attribute", preview: "温度: 900℃" },
        { blockId: "b15", label: "output", preview: "（予定）" },
      ],
      outgoingLinks: [
        { targetNoteId: "note-1", layer: "prov" },
        { targetNoteId: "note-4", layer: "prov" },
        { targetNoteId: "note-5", layer: "prov" },
        { targetNoteId: "note-3", layer: "prov" },
      ],
    },
  ],
};

// ── NoteListView ストーリー ──

const meta: Meta<typeof NoteListView> = {
  title: "Navigation/NoteListView",
  component: NoteListView,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div style={{ height: "100vh", display: "flex", fontFamily: "'Inter', system-ui, sans-serif" }}>
        <Story />
      </div>
    ),
  ],
};
export default meta;

type Story = StoryObj<typeof NoteListView>;

export const Default: Story = {
  name: "デフォルト表示",
  args: {
    noteIndex: MOCK_INDEX,
    onOpenNote: (id: string) => console.log("open:", id),
    onBack: () => console.log("back"),
    onOpenIntake: () => console.log("open intake"),
  },
};

// 行のチェックを入れると一括操作バーが出る。書き出しは 0.8 秒待ってから、
// 選んだ件数のうち 1 件が失敗した体で返す（失敗の知らせの見え方を確かめる用）
export const BulkActionsWithExport: Story = {
  name: "一括操作バー（Markdown 書き出しあり）",
  args: {
    noteIndex: MOCK_INDEX,
    onOpenNote: (id: string) => console.log("open:", id),
    onBack: () => console.log("back"),
    onDeleteNotes: async () => {},
    onArchiveNotes: async () => {},
    onExportNotes: (ids: string[]) => console.log("export:", ids),
  },
};

// ピークで開いている行の印。行をクリックすると印が付き、そのまま ↑↓ で送れる
// （本物ではここでサイドピークが差し替わる）。Enter は全画面で開く
function PeekingRowStory() {
  const [activeNoteId, setActiveNoteId] = useState<string | null>("note-1");
  return (
    <NoteListView
      noteIndex={MOCK_INDEX}
      activeNoteId={activeNoteId}
      onOpenNote={setActiveNoteId}
      onStepNote={setActiveNoteId}
      onOpenNoteFull={(id) => console.log("open full:", id)}
      onBack={() => console.log("back")}
      onDeleteNotes={async () => {}}
    />
  );
}

export const PeekingRow: Story = {
  name: "ピーク中の行（↑↓ で送る）",
  render: () => <PeekingRowStory />,
};

export const Empty: Story = {
  name: "ノートなし（投入口の受け皿）",
  args: {
    noteIndex: { version: 1, updatedAt: now.toISOString(), notes: [] },
    onOpenNote: () => {},
    onBack: () => console.log("back"),
    onIntakeFiles: () => {},
  },
};

export const EmptyWithoutIntake: Story = {
  name: "ノートなし（従来の文言のみ）",
  args: {
    noteIndex: { version: 1, updatedAt: now.toISOString(), notes: [] },
    onOpenNote: () => {},
    onBack: () => console.log("back"),
  },
};

export const Loading: Story = {
  name: "読み込み中",
  args: {
    noteIndex: null,
    onOpenNote: () => {},
    onBack: () => console.log("back"),
  },
};

// ── RecentNotes ストーリー ──

export const RecentNotesDefault: StoryObj<typeof RecentNotes> = {
  name: "最近のノート",
  render: () => (
    <div style={{
      width: 240,
      backgroundColor: "var(--color-sidebar-background)",
      fontFamily: "'Inter', system-ui, sans-serif",
    }}>
      <RecentNotes
        notes={[
          { noteId: "note-7", title: "第2回焼結実験の計画", lastAccessedAt: hoursAgo(0.5) },
          { noteId: "note-1", title: "Cu粉末の焼結実験（第1回）", lastAccessedAt: hoursAgo(2) },
          { noteId: "note-2", title: "シリカ管の前処理手順", lastAccessedAt: hoursAgo(5) },
          { noteId: "note-3", title: "XRD 分析結果", lastAccessedAt: daysAgo(1) },
        ]}
        activeFileId="note-7"
        onSelect={(id) => console.log("select:", id)}
        onShowNoteList={() => console.log("show list")}
      />
    </div>
  ),
};

export const RecentNotesEmpty: StoryObj<typeof RecentNotes> = {
  name: "最近のノート（空）",
  render: () => (
    <div style={{
      width: 240,
      backgroundColor: "var(--color-sidebar-background)",
      fontFamily: "'Inter', system-ui, sans-serif",
    }}>
      <RecentNotes
        notes={[]}
        activeFileId={null}
        onSelect={() => {}}
        onShowNoteList={() => console.log("show list")}
      />
    </div>
  ),
};

// ── 幅が狭いとき、補助の列を順に隠す ──
// 判定は表を包む枠の幅で行う（ビューポートではない）。枠の内側の幅（左右の余白 24px×2 を除く）に
// 対して 作者 → 作成日 → フォルダ → ラベル → 本アイコンの順に隠れ、タイトル列は 240px 以上を保つ。
// 境目（表の内側の幅）: 1203 未満で作者、1107 未満で作成日、981 未満でフォルダ、831 未満でラベル、
// 691 未満で本アイコン。本アイコンまで隠してもなお 635 未満のときは、最後の手段としてタイトルの
// 最小幅を 150px に詰める（表は 528px。枠 597 = 853 幅・サイドバー開きの実測でも横スクロールが出ない）。
// ここで見るのは「サイドバーを除いた表の枠」の幅。Windows 既定（150% 表示）の実質 1280 幅で
// サイドバーを開いていれば、枠はおよそ 1024。

const AUTHORS = ["kumagai", "tanaka", "AI (gpt-oss-120b)"];
const CONTEXTS = [["焼結"], ["前処理", "焼結"], [], ["分析"], ["焼結", "最適化", "メモ"], ["文献"], ["計画"]];

/** 作者・フォルダ・ラベル・長いタイトルを持たせた索引（全列が出る状態） */
const WIDE_INDEX: GraphiumIndex = {
  ...MOCK_INDEX,
  notes: MOCK_INDEX.notes.map((n, i) => ({
    ...n,
    title: i === 5 ? "論理も情理も大事だが、必ずしも真理ではない — 文献レビュー: Cu焼結の最適条件" : n.title,
    author: AUTHORS[i % AUTHORS.length],
    model: i % 3 === 2 ? "gpt-oss-120b" : undefined,
    noteContexts: CONTEXTS[i % CONTEXTS.length],
  })),
};

// 既定のデコレータ（100vh の横並び）の中に、指定幅の枠を置く。破線が枠の右端
const widthDecorator = (width: number) => (Story: ComponentType) => (
  <div
    style={{
      width,
      flexShrink: 0,
      display: "flex",
      borderRight: "1px dashed var(--color-border)",
    }}
  >
    <Story />
  </div>
);

const narrowArgs = {
  noteIndex: WIDE_INDEX,
  onOpenNote: (id: string) => console.log("open:", id),
  onBack: () => console.log("back"),
  onDeleteNotes: async () => {},
  onArchiveNotes: async () => {},
  onSetNoteContexts: () => {},
};

export const NarrowFull: Story = {
  name: "枠の幅 1280（全部の列）",
  args: narrowArgs,
  decorators: [widthDecorator(1280)],
};

export const NarrowHidesAuthor: Story = {
  name: "枠の幅 1200（作者が隠れる）",
  args: narrowArgs,
  decorators: [widthDecorator(1200)],
};

export const NarrowWindowsDefault: Story = {
  name: "枠の幅 1024（Windows 既定 150% ＋サイドバー開: 作者・作成日・フォルダが隠れる）",
  args: narrowArgs,
  decorators: [widthDecorator(1024)],
};

export const NarrowHidesLabels: Story = {
  name: "枠の幅 768（ラベルまで隠れる）",
  args: narrowArgs,
  decorators: [widthDecorator(768)],
};

export const NarrowHidesKnowledge: Story = {
  name: "枠の幅 640（本アイコンまで隠れる）",
  args: narrowArgs,
  decorators: [widthDecorator(640)],
};

export const NarrowCompactTitle: Story = {
  name: "枠の幅 597（853 幅・サイドバー開き: タイトルを詰めて、更新日まで収まる）",
  args: narrowArgs,
  decorators: [widthDecorator(597)],
};

export const NarrowScrolls: Story = {
  name: "枠の幅 500（タイトルを詰めてもなお足りず、横スクロール）",
  args: narrowArgs,
  decorators: [widthDecorator(500)],
};

export const PhoneTwoLines: Story = {
  name: "スマホ幅（題と、並べ替えに使っている日付・フォルダの 2 行）",
  args: narrowArgs,
  parameters: {
    viewport: { options: { phone: { name: "390 × 844", styles: { width: "390px", height: "844px" }, type: "mobile" } } },
  },
  globals: { viewport: { value: "phone", isRotated: false } },
};

// ── フォルダを開いたとき ──
// エクスプローラーと同じく、開いたフォルダ自身のノートだけを並べる。子フォルダは左のナビに並ぶので
// 一覧には行で出さない。パンくずの親を押すと、そのフォルダを開き直す（本物では note-app が同じことをする）

const FOLDER_INDEX: GraphiumIndex = {
  ...MOCK_INDEX,
  notes: MOCK_INDEX.notes.map((n, i) => ({
    ...n,
    noteContexts: [["焼結", "焼結/第1回", "焼結/第1回", "焼結/第2回", "焼結"][i % 5]],
  })),
};

// 親フォルダの直下にノートが無く、子フォルダだけがあるとき
const ONLY_CHILDREN_INDEX: GraphiumIndex = {
  ...MOCK_INDEX,
  notes: MOCK_INDEX.notes.map((n, i) => ({
    ...n,
    noteContexts: [["焼結/第1回", "焼結/第2回"][i % 2]],
  })),
};

function FolderOpenStory({ initial, index = FOLDER_INDEX }: { initial: string; index?: GraphiumIndex }) {
  const [folder, setFolder] = useState<string | null>(initial);
  const tree = buildFolderTree(collectFolderSource(index.notes).folders);
  return (
    <NoteListView
      noteIndex={index}
      onOpenNote={(id) => console.log("open:", id)}
      onBack={() => console.log("back")}
      contextFilter={folder ? [folder] : []}
      onContextFilterChange={() => setFolder(null)}
      selectedFolder={folder}
      childFolders={folder ? childFoldersOf(tree, folder) : undefined}
      onSelectFolder={setFolder}
      onClearFolder={() => setFolder(null)}
      onNewNoteInFolder={(path) => console.log("new in:", path)}
    />
  );
}

export const FolderWithChildren: Story = {
  name: "フォルダを開く（ノートは直下のものだけ。子フォルダは左のナビ）",
  render: () => <FolderOpenStory initial="焼結" />,
};

export const FolderOnlyChildren: Story = {
  name: "直下にノートが無く子フォルダだけのフォルダ（左のナビへ案内）",
  render: () => <FolderOpenStory initial="焼結" index={ONLY_CHILDREN_INDEX} />,
};

export const ChildFolder: Story = {
  name: "子フォルダを開く（パンくずの親で戻る）",
  render: () => <FolderOpenStory initial="焼結/第1回" />,
};
