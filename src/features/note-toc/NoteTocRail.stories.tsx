// ノートの目次（本文の列の右端の線）。ふだんは線だけ、載せると見出しの一覧が開く。
import { useEffect, useRef, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { NoteTocRail, type NoteTocItem } from "./NoteTocRail";
import "../../app.css";

const BREAD: NoteTocItem[] = [
  { id: "h1", text: "1. 材料をそろえる", level: 1 },
  { id: "h2", text: "粉の配合", level: 2 },
  { id: "h3", text: "水の温度", level: 2 },
  { id: "h4", text: "2. こねる", level: 1 },
  { id: "h5", text: "3. 一次発酵", level: 1 },
  { id: "h6", text: "見きわめ方", level: 2 },
  { id: "h7", text: "指で押して確かめる", level: 3 },
  { id: "h8", text: "4. 成形と二次発酵", level: 1 },
  { id: "h9", text: "5. 焼く", level: 1 },
  { id: "h10", text: "焼き色が薄いときに見直すところ（オーブンの予熱と天板の位置）", level: 2 },
];

/** 見出しとステップが混ざるノート。ステップは直前の見出しの 1 段下 */
const WITH_STEPS: NoteTocItem[] = [
  { id: "s-h1", text: "材料", level: 1 },
  { id: "s-h2", text: "工程", level: 1 },
  { id: "s-1", text: "生地をこねる", level: 2, kind: "step", stepNumber: 1 },
  { id: "s-2", text: "一次発酵", level: 2, kind: "step", stepNumber: 2 },
  { id: "s-2a", text: "見きわめ方", level: 3 },
  { id: "s-3", text: "成形と二次発酵", level: 2, kind: "step", stepNumber: 3 },
  { id: "s-4", text: "ステップ 4", level: 2, kind: "step" },
  { id: "s-5", text: "焼成（予熱 250℃ → 蒸気を入れて 230℃ で 25 分、ふたを外して 15 分）", level: 2, kind: "step", stepNumber: 5 },
  { id: "s-h3", text: "結果", level: 1 },
  { id: "s-h4", text: "次に試すこと", level: 1 },
];

/** 見出しに自分で番号を付けたノート。ステップの番号（ノート全体の通し番号）と値が近くなる */
const NUMBERED_HEADINGS: NoteTocItem[] = [
  { id: "n-h1", text: "1. 材料", level: 1 },
  { id: "n-h2", text: "2. 工程", level: 1 },
  { id: "n-1", text: "生地をこねる", level: 2, kind: "step", stepNumber: 1 },
  { id: "n-2", text: "一次発酵", level: 2, kind: "step", stepNumber: 2 },
  { id: "n-h3", text: "3. 分析", level: 1 },
  { id: "n-h31", text: "3.1 断面の観察", level: 2 },
  { id: "n-3", text: "切って撮影する", level: 3, kind: "step", stepNumber: 3 },
  { id: "n-4", text: "気泡の大きさを測る", level: 3, kind: "step", stepNumber: 4 },
  { id: "n-h4", text: "4. 結果", level: 1 },
  { id: "n-12", text: "まとめの表を作る", level: 2, kind: "step", stepNumber: 12 },
];

/** 見出しを使わず、ステップだけで書いたノート */
const STEPS_ONLY: NoteTocItem[] = [
  { id: "o-1", text: "粉を量る", level: 1, kind: "step", stepNumber: 1 },
  { id: "o-2", text: "こねる", level: 1, kind: "step", stepNumber: 2 },
  { id: "o-3", text: "一次発酵", level: 1, kind: "step", stepNumber: 3 },
  { id: "o-4", text: "成形", level: 1, kind: "step", stepNumber: 4 },
  { id: "o-5", text: "焼く", level: 1, kind: "step", stepNumber: 5 },
];

const MANY: NoteTocItem[] = Array.from({ length: 60 }, (_, i) => ({
  id: `m${i}`,
  text: i % 4 === 0 ? `${i / 4 + 1} 回目の試作` : `気づいたこと ${i}`,
  level: (i % 4 === 0 ? 1 : i % 4 === 3 ? 3 : 2) as 1 | 2 | 3,
}));

const meta: Meta<typeof NoteTocRail> = {
  title: "Molecules/NoteTocRail",
  component: NoteTocRail,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "ノートの目次。本文の列の右端に細い線を並べ、マウスを載せる・フォーカスすると見出しの一覧が開く。見出しとステップが合わせて 3 つ以上のノートでだけ出す想定。",
      },
    },
  },
  args: { label: "目次", untitledLabel: "無題", onSelect: () => {} },
  decorators: [
    (Story) => {
      syncLocale("ja");
      return (
        <LocaleProvider>
          <div style={{ display: "flex", justifyContent: "flex-end", minHeight: 320, padding: 16 }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;

type Story = StoryObj<typeof NoteTocRail>;

/** ふだんは線だけ。長さが見出しの段、緑が今いる節 */
export const Default: Story = {
  name: "ふだん（線だけ）",
  args: { items: BREAD, activeId: "h5" },
};

/** マウスを載せる・フォーカスすると一覧が開く */
export const Open: Story = {
  name: "開いたとき",
  args: { items: BREAD, activeId: "h5", defaultOpen: true },
};

/** ステップは番号つきで、直前の見出しの 1 段下に並ぶ。題が既定のままのステップは番号を重ねない */
export const WithSteps: Story = {
  name: "ステップ入り・開いたとき",
  args: { items: WITH_STEPS, activeId: "s-2", defaultOpen: true },
};

export const WithStepsClosed: Story = {
  name: "ステップ入り（線だけ）",
  args: { items: WITH_STEPS, activeId: "s-2" },
};

/** 見出しに番号を付ける人のノート。ステップの番号は丸い札なので、見出しの番号の続きに見えない */
export const NumberedHeadings: Story = {
  name: "番号つきの見出しとステップ",
  args: { items: NUMBERED_HEADINGS, activeId: "n-3", defaultOpen: true },
};

/** 見出しの無いノートでも、ステップが 3 つ以上あれば出す */
export const StepsOnly: Story = {
  name: "ステップだけ・開いたとき",
  args: { items: STEPS_ONLY, activeId: "o-3", defaultOpen: true },
};

/** 見出しが多いノート。線は間引き、一覧は中でスクロールする */
export const Many: Story = {
  name: "見出しが多い（60 個）",
  args: { items: MANY, activeId: "m33" },
};

export const ManyOpen: Story = {
  name: "見出しが多い・開いたとき",
  args: { items: MANY, activeId: "m33", defaultOpen: true },
};

/** 本文の列に入った姿。スクロールすると今いる節が動き、一覧を押すとその見出しへ移る */
function InNote() {
  const scroller = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState<string | null>(BREAD[0].id);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      const top = el.getBoundingClientRect().top + 80;
      let current = BREAD[0].id;
      for (const item of BREAD) {
        const h = el.querySelector(`[data-toc-id="${item.id}"]`);
        if (h && h.getBoundingClientRect().top <= top) current = item.id;
      }
      setActiveId(current);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div style={{ display: "flex", width: "100%", height: 520, border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
      <div style={{ width: 180, flex: "none", background: "var(--paper-2)", padding: 12 }} className="text-xs text-muted-foreground">
        左ナビ
      </div>
      <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
        <div ref={scroller} style={{ height: "100%", overflowY: "auto", padding: "32px 72px 200px 48px" }}>
          <h1 className="text-2xl font-semibold" style={{ marginBottom: 16 }}>カンパーニュの試作</h1>
          {BREAD.map((item) => (
            <section key={item.id}>
              <div
                data-toc-id={item.id}
                className={item.level === 1 ? "text-xl font-semibold" : item.level === 2 ? "text-base font-semibold" : "text-sm font-semibold"}
                style={{ marginTop: 28, marginBottom: 8 }}
              >
                {item.text}
              </div>
              {[0, 1, 2].map((n) => (
                <p key={n} className="text-sm text-muted-foreground" style={{ marginBottom: 8, lineHeight: 1.7 }}>
                  強力粉と全粒粉を合わせ、水を少しずつ加えてまとめる。生地の温度と部屋の温度を書き留めておく。
                </p>
              ))}
            </section>
          ))}
        </div>
        <div style={{ position: "absolute", right: 12, top: 96 }}>
          <NoteTocRail
            items={BREAD}
            activeId={activeId}
            label="目次"
            untitledLabel="無題"
            onSelect={(id) => scroller.current?.querySelector(`[data-toc-id="${id}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" })}
          />
        </div>
      </div>
    </div>
  );
}

export const InNoteColumn: Story = {
  name: "本文の列に入った姿",
  parameters: { layout: "fullscreen" },
  render: () => <InNote />,
};
