import type { Meta, StoryObj } from "@storybook/react-vite";
import { VideoPhotosDialogView } from "./VideoPhotosDialogView";
import { VideoPhotosHarness } from "./story-harness";
import type { VideoPhoto } from "./types";
import { BookletReadingView, type BookletReadingViewProps } from "../booklet/BookletReadingView";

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

/** 操作できる見本。開いた直後 */
export const Start: Story = { render: () => <VideoPhotosHarness found={photos} videoName="notebook.mov" videoSize="629 MB" /> };
/** ページをまとめて拾ったあと */
export const PagesFound: Story = { render: () => <VideoPhotosHarness found={photos} initialScan="done" videoName="notebook.mov" /> };
export const PagesSplit: Story = { render: () => <VideoPhotosHarness found={photos} initialScan="done" videoName="notebook.mov" initialSplit /> };
/** 手で足した写真だけ（スイングの動画など。見開きの切り替えは出ない） */
export const HandPicked: Story = { args: { stage: "review", photos: photos.slice(0, 2).map((p) => ({ ...p, manual: true })), selectedId: "p0" } };
export const NothingFound: Story = { args: { stage: "review", photos: [], scan: "done" } };
export const Scanning: Story = { args: { stage: "review", scan: "running", photos: photos.slice(0, 5), progress: 0.42 } };
export const Saving: Story = { args: { stage: "review", photos, selectedId: "p0", scan: "done", saving: true } };
export const Done: Story = { args: { stage: "done", savedCount: 48, videoSize: "629 MB" } };
export const Failed: Story = { args: { stage: "error", errorMessage: "この動画は開けませんでした" } };

// ── 1 冊の PDF にする ──
// 前に作った PDF の最後のページの代わりに描いた絵
const lastPage = "data:image/svg+xml;utf8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="540"><rect width="480" height="540" fill="#cfc8ba"/><rect x="60" y="40" width="420" height="460" fill="#fdfcf7" stroke="#b9c4bd"/><path d="M100 120h260M100 154h180M100 188h230" stroke="#3d4a43" stroke-width="5" stroke-dasharray="26 7 14 9"/></svg>`);
const booklets = [
  { id: "a", name: "実験ノート A", pageCount: 48, lastPageUrl: lastPage },
  { id: "b", name: "実験ノート B", pageCount: 22, lastPageUrl: lastPage },
];
/** 操作できる見本。「1 冊の PDF にする」から進める */
export const BookletFlow: Story = { render: () => <VideoPhotosHarness found={photos} initialScan="done" initialSplit booklets={booklets} videoName="notebook.mov" videoSize="629 MB" /> };
export const BookletNew: Story = { render: () => <VideoPhotosHarness found={photos} initialScan="done" initialSplit booklets={booklets} initialStage="bind" videoName="notebook.mov" /> };
/** 冊子の「続きのページを足す」から開いたとき */
export const BookletAppend: Story = { render: () => <VideoPhotosHarness found={photos.slice(0, 6)} initialScan="done" initialSplit booklets={booklets} appendTo="a" initialStage="bind" videoName="notebook-2.mov" videoSize="210 MB" /> };

// ── PDF ができた直後 ──
const made = (reading: Partial<BookletReadingViewProps>): Story["args"] => ({
  stage: "done", savedMessage: "「{name}」を素材に入れました（50 ページ）", savedName: "実験ノート A", onOpenSaved: () => {}, videoSize: "629 MB", onTrashVideo: () => {},
  reading: <BookletReadingView prominent total={50} read={0} pending={0} canRead onRead={() => {}} onStop={() => {}} {...reading} />,
});
/** AI をつないであるとき。押すまでは何も送らない */
export const BookletMade: Story = { args: made({}) };
export const BookletMadeReading: Story = { args: made({ read: 12, pending: 38, model: "Claude Opus" }) };
