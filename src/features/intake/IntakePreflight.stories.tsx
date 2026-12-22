// 取り込み前の確認の画面のストーリー
//
// 見出し 1 行・種類ごとの行・空きの 1 行・ボタン 2 つ。説明文が無くても読めるかが合否。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { Modal, ModalBody, ModalHeader } from "@/ui/modal";
import { IntakePreflight } from "./IntakePreflight";
import { summarizeIntake } from "./preflight";
import type { IntakeFile } from "./types";

const GB = 1024 ** 3;

function file(name: string, size: number | undefined): IntakeFile {
  return { path: name, name, type: "", size, getFile: async () => new File([], name) };
}

/** 種類ごとに指定した件数・容量の一覧を作る（名前の拡張子で種類が決まる） */
function many(ext: string, count: number, totalBytes: number | undefined): IntakeFile[] {
  return Array.from({ length: count }, (_, i) =>
    file(`f${i}.${ext}`, totalBytes === undefined ? undefined : Math.round(totalBytes / count)),
  );
}

const mixed = [
  ...many("pdf", 800, 40 * GB),
  ...many("docx", 200, 2 * GB),
  ...many("jpg", 3000, 90 * GB),
  ...many("mp4", 40, 180 * GB),
  ...many("md", 120, 0.01 * GB),
];

const meta: Meta<typeof IntakePreflight> = {
  title: "Features/Intake/IntakePreflight",
  component: IntakePreflight,
  parameters: { layout: "fullscreen" },
  args: { onConfirm: () => {}, onCancel: () => {} },
  render: (args) => (
    <Modal open onClose={() => {}}>
      <div className="w-[560px] max-w-[calc(100vw-2rem)]">
        <ModalHeader onClose={() => {}}>手元にあるものを取り込む</ModalHeader>
        <ModalBody>
          <IntakePreflight {...args} />
        </ModalBody>
      </div>
    </Modal>
  ),
};
export default meta;

type Story = StoryObj<typeof IntakePreflight>;

/** ふつう。文書・画像・動画が混ざり、容量の大きい順に並ぶ。空きに余裕がある */
export const Normal: Story = {
  args: { summary: summarizeIntake(mixed), freeBytes: 900 * GB, sizing: false },
};

/** 容量を計算中。走査では大きさを持たないので、裏で調べながら増えていく（見出しの横と行に「計算中」） */
export const Sizing: Story = {
  args: {
    summary: summarizeIntake([...many("pdf", 800, 12 * GB), ...many("jpg", 3000, undefined), ...many("mp4", 40, undefined)]),
    freeBytes: 900 * GB,
    sizing: true,
  },
};

/** 空きが足りない。空きの行が警告の色になり、開始ボタンが押せない。種類を外すと押せるようになる */
export const NotEnoughSpace: Story = {
  args: { summary: summarizeIntake(mixed), freeBytes: 120 * GB, sizing: false },
};

/** 空きが分からない（Web 版）。括弧が出ず、警告も出ない */
export const FreeUnknown: Story = {
  args: { summary: summarizeIntake(mixed), freeBytes: null, sizing: false },
};
