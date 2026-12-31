// 検索（⌘K）などから開いたメモのカードの下に出す、引用した文と戻り口。
// 付け先の無いメモ・元が見つからないメモも含めて、全部の状態を並べる。
// 本体（MemoPreviewCard）は同じ部品で、足すのは below に入れる MemoOrigin だけ。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { MemoPreviewCard } from "../asset-browser/media-preview";
import { buildMemoPeekEntry } from "../asset-browser/media-index";
import type { CaptureEntry } from "./capture-store";
import { MemoOrigin } from "./MemoOrigin";
import { memoSources } from "./memo-source";

const meta: Meta = { title: "MobileCapture/MemoOrigin", parameters: { layout: "fullscreen" } };
export default meta;
type Story = StoryObj;

const ASSETS: Record<string, { name: string; type: "pdf" | "url" | "document" }> = {
  pdf: { name: "パンの科学.pdf", type: "pdf" },
  long: { name: "高加水の生地における蒸気の量と焼き始めの温度が皮の厚みに与える影響（第 2 版）.pdf", type: "pdf" },
  web: { name: "家庭用オーブンで蒸気を足す方法", type: "url" },
  word: { name: "試作の記録 春.docx", type: "document" },
};
const lookup = {
  noteTitle: (id: string) => (id === "n1" ? "カンパーニュの試作" : undefined),
  asset: (id: string) => ASSETS[id],
};

const QUESTION = "うちの窯でも、蒸気を早めに止めたほうが皮は薄くなる？";
const quote = { exact: "蒸気は焼き始めの 10 分だけ入れる。長く入れると皮が厚くなる。" };
const memo = (rest: Partial<CaptureEntry>): CaptureEntry => ({
  id: "m1",
  text: QUESTION,
  createdAt: "2026-12-24T10:20:00+09:00",
  ...rest,
});

const CASES: { name: string; memo: CaptureEntry }[] = [
  { name: "PDF・引用した文あり", memo: memo({ sourceAsset: { fileId: "pdf", type: "pdf", pageNumber: 12, quote } }) },
  { name: "PDF・ページだけ（古いメモ）", memo: memo({ sourceAsset: { fileId: "pdf", type: "pdf", pageNumber: 12 } }) },
  { name: "Web ページ", memo: memo({ sourceAsset: { fileId: "web", type: "url", quote } }) },
  { name: "Word", memo: memo({ sourceAsset: { fileId: "word", type: "document", quote } }) },
  {
    name: "ノートの段落",
    memo: memo({ sourceNote: { fileId: "n1", title: "カンパーニュの試作", blockId: "b1", blockText: "生地を仕込む" } }),
  },
  { name: "元の資料が無い", memo: memo({ sourceAsset: { fileId: "gone", type: "pdf", pageNumber: 12, quote } }) },
  {
    name: "引用に問いを書き足したメモ（文は繰り返さない）",
    memo: memo({
      text: `${quote.exact}\n\n${QUESTION}`,
      sourceAsset: { fileId: "pdf", type: "pdf", pageNumber: 12, quote },
    }),
  },
  { name: "長い資料名", memo: memo({ sourceAsset: { fileId: "long", type: "pdf", pageNumber: 12, quote } }) },
  { name: "付け先なし（何も足さない）", memo: memo({}) },
];

function Card({ memo: m, origin }: { memo: CaptureEntry; origin: boolean }) {
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <div>
      <MemoPreviewCard
        entry={buildMemoPeekEntry(m)}
        onEditMemo={async () => {}}
        below={
          origin ? (
            <MemoOrigin memo={m} sources={memoSources(m, lookup)} onOpen={(s) => setOpened(s.label)} />
          ) : undefined
        }
      />
      {opened && <p className="mt-1 text-xs text-muted-foreground">（見本）「{opened}」を開く操作が呼ばれました</p>}
    </div>
  );
}

const Heading = ({ children }: { children: string }) => (
  <h3 className="mb-2 text-xs font-medium text-muted-foreground">{children}</h3>
);

export const Compare: Story = {
  name: "出どころの有無を並べる",
  render: () => (
    <div className="grid max-w-[960px] grid-cols-2 gap-6 bg-background p-6">
      <div>
        <Heading>出どころなし</Heading>
        <Card memo={CASES[0].memo} origin={false} />
      </div>
      <div>
        <Heading>出どころあり</Heading>
        <Card memo={CASES[0].memo} origin />
      </div>
    </div>
  ),
};

export const States: Story = {
  name: "全部の状態",
  render: () => (
    <div className="grid max-w-[1320px] grid-cols-3 items-start gap-6 bg-background p-6">
      {CASES.map((c) => (
        <div key={c.name}>
          <Heading>{c.name}</Heading>
          <Card memo={c.memo} origin />
        </div>
      ))}
    </div>
  ),
};

export const Narrow: Story = {
  name: "いちばん狭いピーク（320px）",
  render: () => (
    <div className="w-[320px] space-y-6 bg-background p-3">
      {[CASES[0], CASES[2], CASES[4], CASES[7]].map((c) => (
        <Card key={c.name} memo={c.memo} origin />
      ))}
    </div>
  ),
};
