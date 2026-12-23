// 紙の写真から入れるダイアログのストーリー（表示だけ。状態は持たず、操作は何もしない）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { PaperNotesDialogView } from "./PaperNotesDialogView";
import type { PaperPlaceLine } from "./outline";
import type { PaperRecord } from "./types";
import { storyPhotoImages as images } from "../asset-browser/MediaPickerTile.fixtures";

const meta: Meta<typeof PaperNotesDialogView> = {
  title: "Molecules/PaperNotesDialog",
  component: PaperNotesDialogView,
  parameters: { layout: "fullscreen" },
  args: { onClose: () => {} },
};
export default meta;
type Story = StoryObj<typeof PaperNotesDialogView>;

// 本文の並び: 先頭の段落・1 つのステップに複数行・文字のないブロック・ステップの外の段落
const stepTitles = ["計量", "こねる", "一次発酵", "分割とベンチタイム", "成形", "二次発酵", "焼成", "冷却"];
const childTexts: Record<number, string[]> = {
  1: ["強力粉 250 g", "水 175 g", "塩 5 g"],
  2: ["10 分こねる"],
  3: ["28 度で 40 分"],
  7: ["200 度で 20 分"],
};
const outline: PaperPlaceLine[] = [{ kind: "block", step: null, text: "パン作りの手順", blockId: "intro" }];
stepTitles.forEach((title, i) => {
  const n = i + 1;
  outline.push({ kind: "stepStart", step: n, text: title, blockId: `step-${n}` });
  (childTexts[n] ?? []).forEach((text, j) => outline.push({ kind: "block", step: n, text, blockId: `c-${n}-${j}` }));
  if (n === 3) outline.push({ kind: "block", step: n, text: "", blockId: "c-3-table", blockType: "table" });
  outline.push({ kind: "stepEnd", step: n, blockId: `step-${n}` });
});
outline.push({ kind: "block", step: null, text: "メモ: 室温が低い日は発酵を長めに", blockId: "outro" });
// 行番号（1 から）を探す
const lineOf = (pred: (l: PaperPlaceLine) => boolean) => outline.findIndex(pred) + 1;
const startOf = (n: number) => lineOf((l) => l.kind === "stepStart" && l.step === n);
const endOf = (n: number) => lineOf((l) => l.kind === "stepEnd" && l.step === n);
const textLine = (text: string) => lineOf((l) => l.kind === "block" && l.text === text);

const rec = (id: string, over: Partial<PaperRecord>): PaperRecord => ({
  id,
  read: "",
  text: over.read ?? "",
  initialText: over.text ?? over.read ?? "",
  step: null,
  place: null,
  cell: null,
  edge: null,
  readEdge: null,
  stepMemo: null,
  readStepMemo: null,
  boxMemo: null,
  readBoxMemo: null,
  kind: "add",
  replaces: null,
  unsure: [],
  box: null,
  ...over,
});

// 写真の代わりに、罫線入りの SVG を置く
const photo =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#faf6ea"/>${Array.from(
      { length: 20 },
      (_, i) => `<line x1="30" x2="570" y1="${60 + i * 36}" y2="${60 + i * 36}" stroke="#c9c2ad"/>`,
    ).join("")}</svg>`,
  );

const records: PaperRecord[] = [
  rec("e1", { read: "室温 26 度", step: null, place: 0, box: [0.08, 0.08, 0.5, 0.05] }),
  rec("e2", { read: "強力粉 250g", step: 1, place: textLine("強力粉 250 g"), box: [0.08, 0.14, 0.4, 0.05] }),
  rec("e3", { read: "こね上げ温度 27 度", step: 2, place: startOf(2), unsure: ["27"], box: [0.08, 0.26, 0.55, 0.05] }),
  rec("e4", {
    read: "40 分で 2 倍",
    step: 3,
    place: textLine("28 度で 40 分"),
    unsure: ["40"],
    box: [0.08, 0.38, 0.4, 0.05],
  }),
  rec("e5", { read: "濡れ布巾をかけた", step: 3, place: endOf(3) - 1, box: [0.08, 0.44, 0.5, 0.05] }),
  rec("e6", {
    read: "210 度",
    text: "訂正: 200 度 → 210 度",
    initialText: "訂正: 200 度 → 210 度",
    kind: "correct",
    replaces: "200 度",
    step: 7,
    place: textLine("200 度で 20 分"),
    box: [0.08, 0.7, 0.3, 0.05],
  }),
  rec("e7", { read: "少し焦げた、次は温度を下げる", step: null, box: [0.08, 0.78, 0.7, 0.05] }),
  rec("e8", { read: "粗熱を取って 30 分", step: 8, place: startOf(8), box: [0.08, 0.86, 0.5, 0.05] }),
  rec("e9", { read: "パンの端に落書き", kind: "skip", prevKind: "add", step: null, box: [0.7, 0.02, 0.2, 0.04] }),
];


export const Pick: Story = { args: { stage: "pick", images } };
export const PickNoImages: Story = { args: { stage: "pick", images: [] } };
export const PickNotImage: Story = { args: { stage: "pick", images, pickMessage: "画像のファイルを選んでください" } };
export const Reading: Story = { args: { stage: "reading" } };
export const Review: Story = {
  args: { stage: "review", photoName: "IMG_2041.jpg", photoUrl: photo, records, outline, selectedId: "e6" },
};
// 高度な処理のモデルが画像を読めず、画像を読めるモデルへ回して読んだとき。どのモデルで読んだかを上に出す
export const ReviewFellBack: Story = {
  args: { ...Review.args, fellBack: { from: "gpt-oss-120b", to: "Gemma 4 31B" } },
};
// 矢印（工程の図）の横の書き込み: 入れ先が「矢印のメモ」の行と、本文へ変えたあと戻せる行
const flowSteps = stepTitles.map((title, i) => ({ blockId: `step-${i + 1}`, title }));
const flowRecords: PaperRecord[] = [
  rec("a1", {
    read: "ここで 10 分置く",
    step: 3,
    place: endOf(3) - 1,
    edge: { from: 2, to: 3 },
    readEdge: { from: 2, to: 3 },
    box: [0.45, 0.62, 0.3, 0.05],
  }),
  // 図の箱の横の書き込み: 入れ先は「ステップのメモ」（本文の場所にも変えられる）
  rec("a3", {
    read: "ここは短く",
    step: 2,
    place: endOf(2) - 1,
    stepMemo: 2,
    readStepMemo: 2,
    box: [0.2, 0.7, 0.3, 0.05],
  }),
  rec("a2", { read: "水は常温", step: 1, place: textLine("水 175 g"), box: [0.08, 0.14, 0.3, 0.05] }),
];
export const ReviewArrowMemo: Story = {
  args: {
    stage: "review",
    photoName: "IMG_2043.jpg",
    photoUrl: photo,
    records: flowRecords,
    outline,
    steps: flowSteps,
    selectedId: "a1",
  },
};
// 付け先をどのステップ・どの矢印にも選び直せる（箱の行・矢印の行・本文の行のどれでも選べる）
export const ReviewMemoTargets: Story = {
  args: {
    stage: "review",
    photoName: "IMG_2043.jpg",
    photoUrl: photo,
    records: flowRecords,
    outline,
    steps: flowSteps,
    selectedId: "a1",
    memoTargets: {
      steps: true,
      edges: [
        { from: 1, to: 2 },
        { from: 2, to: 3 },
        { from: 3, to: 4 },
      ],
    },
  },
};
export const ReviewNoBox: Story = {
  args: {
    stage: "review",
    photoName: "IMG_2041.jpg",
    photoUrl: photo,
    records: records.map((r) => ({ ...r, box: null })),
    outline,
    selectedId: "e3",
  },
};
// 表のある並び: 計画の表（見出し行 + 3 行）。空のセルに値が書かれた紙
const planTable = [
  ["材料", "計画", "実測"],
  ["水", "170 g", ""],
  ["強力粉", "250 g", ""],
  ["塩", "5 g", ""],
];
const tableOutline: PaperPlaceLine[] = [
  { kind: "stepStart", step: 1, text: "計量", blockId: "t-step" },
  { kind: "block", step: 1, text: "材料 | 計画 | 実測", blockId: "t-table", table: planTable },
  { kind: "stepEnd", step: 1, blockId: "t-step" },
];
const tableRecords: PaperRecord[] = [
  // 空のセルに入る（AI が決めたセル）
  rec("c1", { read: "172 g", step: 1, place: 2, cell: [2, 3], box: [0.5, 0.2, 0.2, 0.05] }),
  // 訂正はセルに入れない: 行と列の名前を添えて、表のすぐ下へ
  rec("c2", {
    read: "175 g",
    text: "水・計画: 訂正: 170 → 175",
    initialText: "水・計画: 訂正: 170 → 175",
    kind: "correct",
    replaces: "170",
    step: 1,
    place: 2,
    cell: null,
    box: [0.3, 0.2, 0.2, 0.05],
  }),
  // 表のすぐ下に入る行。空のセルを選び直せる
  rec("c3", { read: "251 g", step: 1, place: 2, cell: null, box: [0.5, 0.3, 0.2, 0.05] }),
];
export const ReviewTableCells: Story = {
  args: { stage: "review", photoName: "IMG_2042.jpg", photoUrl: photo, records: tableRecords, outline: tableOutline, selectedId: "c1" },
};

// 計画ノートの工程の図: 箱 = 工程。工程の箱の横は「工程のメモ」、矢印の横は「矢印のメモ」。本文のステップは 0 件でもよい
const planBoxes = ["原料を混ぜる", "焼成", "焼成後の測定"];
const planRecords: PaperRecord[] = [
  rec("o1", { read: "30 分延長", boxMemo: 2, readBoxMemo: 2, box: [0.5, 0.2, 0.2, 0.05] }),
  rec("o2", { read: "色が濃い", boxMemo: 3, readBoxMemo: 3, box: [0.5, 0.35, 0.2, 0.05] }),
  rec("o3", { read: "先に乾燥", edge: { from: 1, to: 2 }, readEdge: { from: 1, to: 2 }, box: [0.3, 0.28, 0.2, 0.05] }),
  rec("o4", { read: "来週やり直し", place: null, box: [0.1, 0.9, 0.3, 0.05] }),
];
export const ReviewPlanFlow: Story = {
  args: {
    stage: "review",
    photoName: "IMG_2043.jpg",
    photoUrl: photo,
    records: planRecords,
    outline: [],
    steps: [],
    selectedId: "o1",
    memoTargets: {
      steps: false,
      edges: [
        { from: 1, to: 2 },
        { from: 2, to: 3 },
      ],
      boxes: planBoxes,
    },
  },
};

export const ErrorState: Story = {
  args: { stage: "error", errorMessage: "つないでいるモデルは、画像を読めません。画像に対応したモデルを選んでください" },
};

// 本文があるノートで、写真が決まったあと。紙の種類を聞く
export const KindChoice: Story = { args: { stage: "kind", photoName: "IMG_2041.jpg", photoUrl: photo } };
// 白紙のノートでは本文を送らないので、写真だけを送る案内になる
export const PickBlank: Story = { args: { stage: "pick", images, blank: true } };
export const ReadingPage: Story = { args: { stage: "reading", readMode: "page" } };
// 手書きのページの書き起こしを、写真と見比べて直す（読めなかった所は [?]）
export const PageReview: Story = {
  args: {
    stage: "pageReview",
    photoName: "IMG_2042.jpg",
    photoUrl: photo,
    pageText: [
      "## こね上げの条件",
      "",
      "- 強力粉 250 g",
      "- 水 175 g → 室温 26 度",
      "- 塩 [?] g",
      "",
      "```",
      "TEMP = 27",
      "TIME = 10 min",
      "```",
    ].join("\n"),
  },
};

const pageText = ["## こね上げの条件", "", "- 強力粉 250 g", "- 水 175 g → 室温 26 度", "- 塩 [?] g", "- [?] を 10 分"].join("\n");
// 行の場所を写真から探している間も、文は直せる
export const PageReviewLocating: Story = {
  args: { stage: "pageReview", photoName: "IMG_2042.jpg", photoUrl: photo, pageText, locating: "running" },
};
// 行の場所が分かったあと。行にカーソルを置くか「次へ」を押すと、写真に枠と拡大が出る
export const PageReviewLocated: Story = {
  args: {
    ...PageReviewLocating.args,
    locating: "done",
    lineBoxes: [[0.1, 0.08, 0.5, 0.06], null, [0.12, 0.2, 0.4, 0.05], [0.12, 0.3, 0.6, 0.05], [0.12, 0.4, 0.3, 0.05], [0.12, 0.5, 0.4, 0.05]],
  },
};
// 傾いた写真。枠と拡大の中の色が、行の傾きに沿う
export const PageReviewTilted: Story = {
  args: {
    ...PageReviewLocated.args,
    lineBoxes: PageReviewLocated.args!.lineBoxes!.map((b) => (b ? [b[0], b[1], b[2], b[3], -0.087] : null)),
  },
};
