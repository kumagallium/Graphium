// カスタムブロックの棚（一覧の画面）のストーリー: 一覧・詳細を開いた状態・空
// 隔離枠は Storybook で動かないので、プレビューは絵で置く（renderPreview）。表・版・使っているノートは実物。
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider } from "@/i18n";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { CustomBlockShelfView, type ShelfNote } from "./CustomBlockShelfView";
import "../../app.css";

const manifest = (name: string, description: string) =>
  `<html><script type="application/json" id="graphium-block">${JSON.stringify({ name, description })}</script></html>`;

const HTMLS: Record<string, string> = {
  p1: manifest("リン酸バッファー秤量", "pH・総量・濃度から NaH₂PO₄ と Na₂HPO₄ の秤量を計算"),
  p2: manifest("リン酸バッファー秤量", "pH・総量・濃度から NaH₂PO₄ と Na₂HPO₄ の秤量を計算"),
  p3: manifest("リン酸バッファー秤量", "pH・総量・濃度から NaH₂PO₄ と Na₂HPO₄ の秤量を計算"),
  a1: manifest("圧力換算", "Pa・kPa・bar・atm・Torr を相互に換算"),
  a2: manifest("圧力換算", "Pa・kPa・bar・atm・Torr を相互に換算"),
  s1: manifest("標準溶液の質量計算", "式量・モル濃度・体積・純度から量り取る質量"),
  d1: manifest("希釈の計算", "C₁V₁ = C₂V₂ で原液量と溶媒量を計算"),
  w1: manifest("秤量の換算表", "組成と総量から各原料の秤量を出す"),
};

const mat = (fileId: string, name: string, uploadedAt: string, usedIn: string[] = []) =>
  ({
    fileId,
    name: `${name}.html`,
    type: "other",
    mimeType: "text/html",
    url: "",
    thumbnailUrl: "",
    uploadedAt,
    usedIn: usedIn.map((noteId) => ({ noteId, noteTitle: noteId, blockId: "b" })),
  }) as MediaIndexEntry;

const MEDIA: MediaIndexEntry[] = [
  mat("p1", "リン酸バッファー秤量", "2026-12-08T11:33:00", []),
  mat("p2", "リン酸バッファー秤量", "2026-12-08T11:34:00", ["n1"]),
  mat("p3", "リン酸バッファー秤量", "2026-12-08T11:52:00", ["n1", "n2"]),
  mat("a1", "圧力換算", "2026-12-08T14:00:00", []),
  mat("a2", "圧力換算", "2026-12-08T15:20:00", ["n2"]),
  mat("s1", "標準溶液の質量計算", "2026-12-08T13:16:00", ["n1"]),
  mat("d1", "希釈の計算", "2026-12-08T11:05:00", ["n2"]),
  mat("w1", "秤量の換算表", "2026-12-07T23:40:00"),
];
const NOTES: ShelfNote[] = [
  { noteId: "n1", title: "バッファーの調製" },
  { noteId: "n2", title: "熱電材料の合成 #12" },
];

const loadHtml = async (id: string) => HTMLS[id] ?? "";
const noop = () => {};
const preview = () => (
  <div className="space-y-1.5 text-[12px]">
    {["pH　　7.4", "総量　100 mL", "濃度　100 mM"].map((x) => (
      <div key={x} className="rounded-md border border-border bg-background px-2 py-1 text-foreground">
        {x}
      </div>
    ))}
    <div className="rounded-md bg-muted px-2 py-1.5 text-foreground">NaH₂PO₄ 541.40 mg ／ Na₂HPO₄ 862.60 mg</div>
  </div>
);

const meta: Meta<typeof CustomBlockShelfView> = {
  title: "Features/CustomBlocks/CustomBlockShelfView",
  component: CustomBlockShelfView,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <LocaleProvider>
        <div className="flex h-[600px] bg-background" style={{ width: 1000 }}>
          <div className="min-w-0 flex-1">
            <Story />
          </div>
        </div>
      </LocaleProvider>
    ),
  ],
  args: {
    onBack: noop,
    media: MEDIA,
    notes: NOTES,
    onOpenNote: noop,
    onUploadHtml: async () => ({ fileId: "new" }),
    onArchive: noop,
    onCreateNote: async () => {},
    loadHtml,
    renderPreview: preview,
  },
};
export default meta;

type Story = StoryObj<typeof CustomBlockShelfView>;

/** 一覧だけ */
export const List: Story = {};

/** 行を開いたところ（動くプレビュー・版・使っているノート） */
export const Opened: Story = { args: { initialSelectedName: "リン酸バッファー秤量" } };

/** カスタムブロックがまだ無いとき */
export const Empty: Story = { args: { media: [] } };

/** 書き込みの口が無い（読み取り専用）: 取り込む・新しいノートに置く・しまうが出ない */
export const ReadOnly: Story = {
  args: { initialSelectedName: "圧力換算", onUploadHtml: undefined, onArchive: undefined, onCreateNote: undefined },
};
