import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bot, ChevronLeft, ChevronRight, Info, Network, ScanText, StickyNote } from "lucide-react";
import { useState } from "react";
import { IconButton } from "@/ui/icon-button";
import { useT } from "../../i18n";
import { BookletPageTextView } from "./BookletPageTextView";
import "../../app.css";

const PAGES: Record<number, string> = {
  1: "## Sourdough, loaf 12\n\n- Flour 500 g, water 375 g (75 %)\n- Starter 100 g, salt 10 g\n\nBulk ferment 5 h at 26 °C. Dough rose by about half.",
  2: "## Bake\n\n| Step | Temp. | Time |\n| --- | --- | --- |\n| Lid on | 250 °C | 20 min |\n| Lid off | 230 °C | 22 min |\n\nCrumb is more open than loaf 11. Next time: shorter proof.",
  3: "",
};

const meta: Meta<typeof BookletPageTextView> = {
  title: "Booklet/BookletPageText",
  component: BookletPageTextView,
  parameters: { layout: "padded" },
  decorators: [(Story, ctx) => ctx.parameters.layout === "fullscreen" ? <Story /> : <div className="border border-border bg-muted" style={{ width: 360, height: 420 }}><Story /></div>],
  args: { page: 2, total: 50, read: 14, text: PAGES[2], model: "Claude Opus", pending: 0, canRead: true, onReadPage: () => {}, onReadRest: () => {}, onStop: () => {}, onCopy: () => {} },
};
export default meta;
type Story = StoryObj<typeof BookletPageTextView>;

export const Read: Story = {};
export const Unread: Story = { args: { page: 30, text: undefined } };
export const Blank: Story = { args: { page: 3, text: "" } };
export const Reading: Story = { args: { page: 30, text: undefined, pending: 36 } };
export const AllRead: Story = { args: { read: 50 } };
export const Failed: Story = { args: { error: "AI の返事が遅いので止めました。もう一度試すか、別のモデルを選んでください" } };
export const NoAi: Story = { args: { page: 30, text: undefined, canRead: false } };

/** 作り物の手書きページ（図つき） */
function Sheet({ page }: { page: number }) {
  return (
    <svg viewBox="0 0 420 560" className="h-full max-w-full" role="img" aria-label={`page ${page}`}>
      <rect width="420" height="560" fill="#fdfcf7" stroke="#d6d3c6" />
      <g fill="none" stroke="#dfe6ea">{Array.from({ length: 16 }, (_, i) => <path key={i} d={`M30 ${70 + i * 30}H390`} />)}</g>
      <g fill="#2f3b52" fontFamily="'Bradley Hand', 'Klee One', cursive" fontSize="19">
        {page === 1 && ["Sourdough, loaf 12", "- Flour 500 g, water 375 g (75 %)", "- Starter 100 g, salt 10 g", "", "Bulk ferment 5 h at 26 °C.", "Dough rose by about half."].map((l, i) => <text key={i} x="38" y={64 + i * 30}>{l}</text>)}
        {page === 2 && ["Bake", "Lid on    250 °C   20 min", "Lid off   230 °C   22 min", "", "Crumb is more open than loaf 11.", "Next time: shorter proof."].map((l, i) => <text key={i} x="38" y={64 + i * 30}>{l}</text>)}
        {page === 4 && ["Loaf 13", "- Water 400 g (80 %)", "- Proof 40 min"].map((l, i) => <text key={i} x="38" y={64 + i * 30}>{l}</text>)}
        <text x="205" y="545" fontSize="13">{page}</text>
      </g>
      {page === 2 && <path d="M70 420V290M70 420H330M78 402L140 360 210 345 300 306" fill="none" stroke="#2f3b52" strokeWidth="2" />}
    </svg>
  );
}

/** 素材の全画面に入った姿。左のページを替えると、右の文字も替わる */
function InFullView() {
  const t = useT();
  const [page, setPage] = useState(2);
  const [readPages, setReadPages] = useState([1, 2, 3]);
  const texts: Record<number, string> = { ...PAGES, 4: "## Loaf 13\n\n- Water 400 g (80 %)\n- Proof 40 min" };
  const read = (pages: number[]) => setReadPages((p) => [...new Set([...p, ...pages])]);
  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <div className="flex h-11 shrink-0 items-center border-b border-border px-4 text-sm font-medium">Baking notebook A.pdf</div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-10 items-center justify-center gap-2 text-xs tabular-nums text-muted-foreground">
            <IconButton size="sm" aria-label="前のページ" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft /></IconButton>
            {page} / 4
            <IconButton size="sm" aria-label="次のページ" disabled={page === 4} onClick={() => setPage(page + 1)}><ChevronRight /></IconButton>
          </div>
          <div className="flex min-h-0 flex-1 justify-center p-4"><Sheet page={page} /></div>
        </div>
        <div className="flex w-[380px] flex-col border-l border-border bg-muted">
          <div className="border-b border-border px-3 py-2 text-xs font-bold tracking-wide">{t("booklet.pageText")}</div>
          <div className="min-h-0 flex-1">
            <BookletPageTextView page={page} total={4} read={readPages.length} text={readPages.includes(page) ? texts[page] : undefined} model="Claude Opus" pending={0} canRead
              onReadPage={() => read([page])} onReadRest={() => read([1, 2, 3, 4])} onStop={() => {}} onCopy={() => {}} />
          </div>
        </div>
        <div className="flex w-10 flex-col items-center gap-1 border-l border-border bg-muted/50 py-2">
          {[Network, Info, ScanText, StickyNote, Bot].map((Icon, i) => (
            <span key={i} className={`flex h-8 w-8 items-center justify-center rounded-md ${Icon === ScanText ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}><Icon size={18} /></span>
          ))}
        </div>
      </div>
    </div>
  );
}
export const InMaterialFullView: Story = { parameters: { layout: "fullscreen" }, render: () => <InFullView /> };
