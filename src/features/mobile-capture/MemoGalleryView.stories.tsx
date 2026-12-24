// MemoGalleryView のストーリー（リスト表示の列の見た目確認用）。見本はパン作り。
// 「使用」はノート一覧・ナレッジ一覧の被参照と同じ見た目（← N）で、どのメモにも値が無いときは
// 列ごと出ない。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { MemoGalleryView } from "./MemoGalleryView";
import { LocaleProvider } from "../../i18n";
import type { CaptureEntry, CaptureIndex } from "./capture-store";
import { installMemoryReactionProvider } from "../reactions/story-provider";
import { installMemoryMemoConnectionProvider } from "../memo-connections/story-provider";
import "../../app.css";

const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();

function used(...titles: string[]): CaptureEntry["usedIn"] {
  return titles.map((noteTitle, i) => ({ noteId: `n${i}-${noteTitle}`, noteTitle, insertedAt: daysAgo(1) }));
}

const MEMOS: CaptureEntry[] = [
  { id: "m1", text: "加水率 75% は手ごねだとべたつく。打ち粉を増やすより水回しを 2 回に分ける", createdAt: daysAgo(1), noteContexts: ["パン/加水"], usedIn: used("高加水カンパーニュの試作（3 回目）", "加水率の比較") },
  { id: "m2", text: "冷蔵発酵は 12 時間を超えると酸味が立つ", createdAt: daysAgo(2), noteContexts: ["パン/発酵"], usedIn: used("冷蔵発酵の比較メモ"), knowledgedInto: [{ noteId: "w1", noteTitle: "一次発酵を冷蔵で一晩おくと酸味が増す", knowledgedAt: daysAgo(1) }] },
  { id: "m3", text: "オーブンの予熱は 30 分。石を入れるなら 45 分", createdAt: daysAgo(3), usedIn: [] },
  { id: "m4", text: "塩は粉に対して 2%。後入れにするとこね上がりが早い", createdAt: daysAgo(5), usedIn: used("塩の後入れ", "基本の配合", "こね時間の記録") },
];

const index = (captures: CaptureEntry[]): CaptureIndex => ({ version: 1, updatedAt: daysAgo(0), captures });

const meta: Meta<typeof MemoGalleryView> = {
  title: "Features/MemoGalleryView",
  component: MemoGalleryView,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => {
      // リスト表示で開く（表示の切り替えは localStorage に覚えている）
      try {
        localStorage.setItem("graphium:memoViewMode", "list");
      } catch {
        /* 使えない環境ではギャラリー表示のまま */
      }
      return (
        <LocaleProvider>
          <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;

type Story = StoryObj<typeof MemoGalleryView>;

export const ListWithUsage: Story = {
  name: "リスト表示（使用とフォルダの列あり）",
  args: { captureIndex: index(MEMOS), loading: false, onBack: () => {} },
};

export const ListWithoutUsage: Story = {
  name: "リスト表示（どのメモも未使用・フォルダなし = 使用とフォルダの列なし）",
  args: {
    captureIndex: index(MEMOS.map((m) => ({ ...m, usedIn: [], knowledgedInto: undefined, noteContexts: undefined }))),
    loading: false,
    onBack: () => {},
  },
};

// 長いメモ: 切れているメモにだけ「続きを表示」が出て、その場で全文に伸びる
const LONG_TEXT =
  "一次発酵は 28℃ で 60 分。生地が 2 倍になるまで待つ。途中で一度ガスを抜き、丸め直してから二次発酵へ。" +
  "二次発酵は 35℃ で 40 分、指で押して跡がゆっくり戻るくらいが目安。焼成は 230℃ で 10 分、そのあと 210℃ に下げて 20 分。" +
  "蒸気は最初の 10 分だけ入れる。クープは深さ 5 mm、刃を寝かせて一気に引く。焼き上がりは底を叩いて乾いた音がするか確かめる。";
const LONG_MEMOS: CaptureEntry[] = [
  { id: "l1", text: LONG_TEXT, createdAt: daysAgo(21), noteContexts: ["パン/発酵"], usedIn: used("基本の配合"), knowledgedInto: [{ noteId: "w1", noteTitle: "一次発酵を冷蔵で一晩おくと酸味が増す", knowledgedAt: daysAgo(1) }] },
  ...MEMOS,
  { id: "l2", text: "材料\n・強力粉 250 g\n・水 190 g\n・塩 5 g\n・イースト 1 g\n・モルト 1 g\n・打ち粉 適量", createdAt: daysAgo(8), usedIn: [] },
];

export const ListLongText: Story = {
  name: "リスト表示（長いメモ = 続きを表示）",
  args: { captureIndex: index(LONG_MEMOS), loading: false, onBack: () => {} },
};

export const GalleryLongText: Story = {
  name: "ギャラリー表示（長いメモ = 続きを表示・狭いカードでも下の行が崩れない）",
  args: {
    captureIndex: index(LONG_MEMOS),
    loading: false,
    onBack: () => {},
    onInsertMemo: () => {},
    onDeleteMemo: () => {},
    onArchiveMemo: () => {},
  },
  decorators: [
    (Story) => {
      try {
        localStorage.setItem("graphium:memoViewMode", "gallery");
      } catch {
        /* 使えない環境ではそのまま */
      }
      return <Story />;
    },
  ],
};

// 付け先: カードは 1 行（いちばん具体的なもの）、付け先の無いメモには出さない
const SOURCE_MEMOS: CaptureEntry[] = [
  { id: "s1", text: "蒸気は最初の 10 分だけ、と書いてある", createdAt: daysAgo(1), sourceAsset: { fileId: "a1", type: "pdf", pageNumber: 12 } },
  { id: "s2", text: "べたつくので水回しを 2 回に分ける", createdAt: daysAgo(2), sourceNote: { fileId: "n1", title: "カンパーニュの試作", blockId: "b1", blockText: "生地を仕込む" } },
  { id: "s3", text: "冷ましてから次へ渡す", createdAt: daysAgo(3), sourceNote: { fileId: "n1", title: "カンパーニュの試作" }, sourceEdge: { graph: "steps", from: "x", to: "y", fromLabel: "混合", toLabel: "焼成" } },
  { id: "s4", text: "塩は後入れも試したい", createdAt: daysAgo(4) },
  // 紙の写真から AI が読んだメモ（出どころの絞り込みでは「紙の書き込み」だけに入る）
  {
    id: "s5",
    text: "室温 24℃、湿度高め",
    createdAt: daysAgo(5),
    sourceNote: { fileId: "n1", title: "カンパーニュの試作", blockId: "b1", blockText: "生地を仕込む" },
    generatedBy: { activity: "paper-read", sourceFileId: "photo1", model: "sample-model" },
  },
];
const sourceArgs = {
  captureIndex: index(SOURCE_MEMOS),
  loading: false,
  onBack: () => {},
  onOpenSource: () => {},
  sourceLookup: {
    noteTitle: (id: string) => (id === "n1" ? "カンパーニュの試作" : undefined),
    asset: (id: string) => (id === "a1" ? { name: "パンの科学.pdf", type: "pdf" as const } : undefined),
  },
};

export const ListWithSource: Story = { name: "リスト表示（付け先の列あり）", args: sourceArgs };

export const GalleryWithSource: Story = {
  ...GalleryLongText,
  name: "ギャラリー表示（付け先の行あり）",
  args: sourceArgs,
};

// メモを押すと、一覧の横にサイドピークが開く（狭くなった分、補助の列から隠れる）
const PEEK_MEMOS: CaptureEntry[] = [
  ...SOURCE_MEMOS,
  {
    ...MEMOS[1],
    modifiedAt: daysAgo(1),
    sourceNote: { fileId: "n1", title: "カンパーニュの試作" },
    editHistory: [{ editedAt: daysAgo(1), previousText: "冷蔵発酵は長いと酸味が立つ" }],
  },
  MEMOS[0],
  MEMOS[3],
];

export const ListWithPeek: Story = {
  name: "リスト表示（行を押すとサイドピーク・並び替え）",
  args: {
    ...sourceArgs,
    captureIndex: index(PEEK_MEMOS),
    onEditMemo: () => {},
    onDeleteMemo: () => {},
    onArchiveMemo: () => {},
    onNavigateNote: () => {},
  },
};

// つなげたメモの一覧（左ナビの「つなげたメモ」から開いた画面）。
// s2 から 3 本出ているので、s2 が軸として 1 回だけ出る。s4—s5 は 1 対 1
export const ConnectedMemos: Story = {
  name: "つなげたメモ（軸ごとにまとめる）",
  args: { ...sourceArgs, connectionsOnly: true },
  decorators: [
    (StoryFn) => {
      installMemoryReactionProvider({
        "memo:s2": ["convinced", "spark"],
        "memo:s1": ["spark"],
        "memo:s3": ["convinced"],
        "memo:s5": ["convinced", "spark"],
      });
      installMemoryMemoConnectionProvider({
        connections: [
          ["s2", "s1"],
          ["s2", "s3"],
          ["s2", "s4"],
          ["s4", "s5"],
        ],
      });
      return <StoryFn />;
    },
  ],
};
