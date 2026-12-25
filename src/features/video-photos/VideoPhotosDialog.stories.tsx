import type { Meta, StoryObj } from "@storybook/react-vite";
import { VideoPhotosDialogView } from "./VideoPhotosDialogView";
import { VideoPhotosHarness } from "./story-harness";
import type { VideoPhoto } from "./types";

const meta: Meta<typeof VideoPhotosDialogView> = {
  title: "Molecules/VideoPhotosDialog",
  component: VideoPhotosDialogView,
  parameters: { layout: "fullscreen" },
  args: { onClose: () => {}, videoName: "notebook.mov" },
};
export default meta;
type Story = StoryObj<typeof VideoPhotosDialogView>;

// 見開きのノートの代わりに描いた絵（実物の写真は置かない）
const spread = (n: number) => {
  const page = (x: number, p: number) =>
    `<rect x="${x}" y="40" width="420" height="460" fill="#fdfcf7" stroke="#b9c4bd"/><text x="${x + 20}" y="80" font-size="22" fill="#5b6b62">${p}</text>` +
    Array.from({ length: 5 + ((n * 3 + p) % 6) }, (_, i) =>
      `<path d="M${x + 40} ${120 + i * 34} h${150 + ((i * 53 + p * 37) % 200)}" stroke="#3d4a43" stroke-width="5" stroke-dasharray="26 7 14 9"/>`).join("");
  return "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="#cfc8ba"/>${page(60, n * 2)}${page(480, n * 2 + 1)}</svg>`);
};
const photos: VideoPhoto[] = Array.from({ length: 12 }, (_, i) => ({
  id: `p${i}`, time: 2 + i * 8, url: spread(i === 7 ? 6 : i), width: 960, height: 540, similar: i === 7,
}));

/** 操作できる見本 */
export const Review: Story = { render: () => <VideoPhotosHarness initial={photos} videoName="notebook.mov" videoSize="629 MB" /> };
export const ReviewSplit: Story = { render: () => <VideoPhotosHarness initial={photos} videoName="notebook.mov" initialSplit /> };
export const Empty: Story = { args: { stage: "review", photos: [] } };
export const Scanning: Story = { args: { stage: "scanning", photos: photos.slice(0, 5), progress: 0.42 } };
export const Saving: Story = { args: { stage: "review", photos, selectedId: "p0", saving: true } };
export const Done: Story = { args: { stage: "done", savedCount: 48, videoSize: "629 MB" } };
export const Failed: Story = { args: { stage: "error", errorMessage: "この動画は開けませんでした" } };
