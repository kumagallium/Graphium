// 素材ピッカーの 1 枚と、それが入る 2 つの小窓（画像ブロックの素材ピッカー・紙の書き込み）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { MediaPickerTile } from "./MediaPickerTile";
import { MediaPickerModal } from "./MediaPickerModal";
import { storyPhotoImages } from "./MediaPickerTile.fixtures";
import { PaperNotesDialogView } from "../paper-notes/PaperNotesDialogView";

const meta: Meta<typeof MediaPickerTile> = {
  title: "Molecules/MediaPickerTile",
  component: MediaPickerTile,
  args: { entry: storyPhotoImages[0], onSelect: () => {} },
};
export default meta;
type Story = StoryObj<typeof MediaPickerTile>;

/** 1 枚（素材ピッカーの 4 列の 1 列ぶんの幅） */
export const Tile: Story = {
  render: (args) => (
    <div style={{ width: 136 }}>
      <MediaPickerTile {...args} />
    </div>
  ),
};

/** 4 列の並び */
export const Grid: Story = {
  render: () => (
    <div className="grid grid-cols-4 gap-2" style={{ width: 568 }}>
      {storyPhotoImages.map((e) => (
        <MediaPickerTile key={e.fileId} entry={e} onSelect={() => {}} />
      ))}
    </div>
  ),
};

/** 画像ブロックの素材ピッカーに入った姿（/画像 → 素材から選ぶ） */
export const InImageBlockPicker: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <MediaPickerModal
      mediaIndex={{ version: 15, updatedAt: "2026-12-06T00:00:00Z", media: storyPhotoImages }}
      mediaType="image"
      onSelect={() => {}}
      onClose={() => {}}
      onUpload={async () => ""}
    />
  ),
};

/** 紙の書き込みの小窓に入った姿（写真を選ぶ段） */
export const InPaperNotesDialog: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <PaperNotesDialogView stage="pick" onClose={() => {}} images={storyPhotoImages} onPickMaterial={() => {}} />,
};
