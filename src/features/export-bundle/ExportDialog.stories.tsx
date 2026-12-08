// ExportDialog — ノートの書き出しの中身を選ぶ画面（Molecules）。
// Markdown・来歴（PROV-JSON-LD）・素材のファイルを選び、1 つの ZIP にする。
// 書き出しは偽物（少し待って結果を返す）。進み具合と結果の出方を見る。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { ExportDialog } from "./ExportDialog";
import type { BundleOptions, BundleProgress, BundleResult } from "./download";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 偽の書き出し: ノート 12 件・素材 5 件を進めて、結果を返す */
async function fakeExport(options: BundleOptions, onProgress: (p: BundleProgress) => void): Promise<BundleResult> {
  for (let i = 0; i <= 12; i++) {
    onProgress({ phase: "notes", done: i, total: 12 });
    await wait(120);
  }
  if (options.knowledge) {
    for (let i = 0; i <= 7; i++) {
      onProgress({ phase: "knowledge", done: i, total: 7 });
      await wait(120);
    }
  }
  if (options.materials) {
    for (let i = 0; i <= 5; i++) {
      onProgress({ phase: "materials", done: i, total: 5 });
      await wait(150);
    }
  }
  return {
    ...(options.output === "folder" ? { folderName: "Graphium-export-20261208-101500" } : {}),
    notes: 12,
    knowledge: options.knowledge ? 7 : 0,
    failed: 1,
    materials: options.materials ? 4 : 0,
    materialBytes: options.materials ? 8_400_000 : 0,
    skippedMaterials: options.materials ? 1 : 0,
  };
}

const meta: Meta<typeof ExportDialog> = {
  title: "Molecules/ExportDialog",
  component: ExportDialog,
  parameters: { layout: "fullscreen" },
  args: {
    open: true,
    onClose: () => {},
    estimateMaterials: async () => 5,
    onExport: fakeExport,
  },
};
export default meta;

type Story = StoryObj<typeof ExportDialog>;

/** ノート一覧で 12 件を選んで開いたとき */
export const Selected: Story = { args: { count: 12 } };

/** 設定 → ストレージ →「全ノートを書き出す…」から開いたとき */
export const AllNotes: Story = { args: { count: "all", estimateMaterials: async () => 86 } };

/** デスクトップ版: 保存の形（ZIP ファイル／フォルダ）を選べる */
export const CanWriteFolder: Story = {
  args: { count: 12, canWriteFolder: true },
};
