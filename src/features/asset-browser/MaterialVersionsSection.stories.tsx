// 素材の詳細に出す「版」の並びの Storybook ストーリー

import type { Meta, StoryObj } from "@storybook/react-vite";
import { MaterialVersionsSection } from "./MaterialVersionsSection";
import type { MediaIndex, MediaIndexEntry } from "./media-index";
import "../../app.css";

const photo = (
  fileId: string,
  name: string,
  uploadedAt: string,
  noteIds: string[],
  revisionOf?: string,
): MediaIndexEntry => ({
  fileId,
  name,
  type: "image",
  mimeType: "image/png",
  url: "",
  thumbnailUrl: "",
  uploadedAt,
  usedIn: noteIds.map((noteId, i) => ({ noteId, noteTitle: `パン作りノート ${noteId}`, blockId: `b${i}` })),
  ...(revisionOf ? { revisionOf, derivedFromAssets: [revisionOf] } : {}),
});

const V1 = photo("crumb-1", "crumb-photo.png", "2026-11-01T09:00:00.000Z", ["n1"]);
const V2 = photo("crumb-2", "crumb-photo-retouched.png", "2026-11-08T09:00:00.000Z", ["n1", "n2"], "crumb-1");
const V3 = photo("crumb-3", "proofing-curve.png", "2026-11-15T09:00:00.000Z", [], "crumb-2");

const INDEX: MediaIndex = {
  version: 1,
  updatedAt: "2026-11-15T09:00:00.000Z",
  media: [V1, V2, V3],
};

const meta: Meta<typeof MaterialVersionsSection> = {
  title: "AssetBrowser/MaterialVersionsSection",
  component: MaterialVersionsSection,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div style={{ width: 380, border: "1px solid var(--color-border)" }}>
        <Story />
      </div>
    ),
  ],
  args: { mediaIndex: INDEX, onSwitchAsset: () => {} },
};
export default meta;
type Story = StoryObj<typeof MaterialVersionsSection>;

/** 版が 3 つ。最新の版を開いている */
export const ThreeVersionsLatestOpen: Story = {
  args: { entry: V3 },
};

/** 古い版を開いている（最新の印は最新の行に付いたまま） */
export const OlderOpen: Story = {
  args: { entry: V1 },
};

/** 押せない並び（onSwitchAsset なし。並びを見せるだけ） */
export const ReadOnly: Story = {
  args: { entry: V3, onSwitchAsset: undefined },
};
