// 本文の用語の印を見比べるためのストーリー（中身はパン作りの作り話）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import type { Term } from "./find-term-ranges";
import { TermMentionChips, TermMentionText, TermPopover, type TermMentionVariant } from "./term-mention-text";

const meta: Meta<typeof TermMentionText> = {
  title: "Features/TermMention/TermMentionText",
  component: TermMentionText,
  parameters: { layout: "padded" },
};
export default meta;

type Story = StoryObj<typeof TermMentionText>;

const TERMS: Term[] = [
  { id: "sour", title: "サワー種", excerpt: "粉と水を継ぎ足して育てる種。酸味と香りのもとになり、温度で働き方が変わる。" },
  { id: "autolyse", title: "オートリーズ", excerpt: "こねる前に、粉と水だけを合わせて休ませる工程。生地が伸びやすくなる。" },
  { id: "bench", title: "ベンチタイム", excerpt: "分割して丸めた生地を休ませる時間。成形しやすくなる。" },
  { id: "rye", title: "ライ麦", excerpt: "グルテンができにくい穀物。生地はべたつき、どっしり焼き上がる。" },
  { id: "hydration", title: "加水率", excerpt: "粉の量に対する水の量の割合。高いほど生地はやわらかい。" },
  { id: "poolish", title: "Poolish（液種）", excerpt: "粉と水を同量にし、少しのイーストで一晩寝かせる種。" },
  { id: "kope", title: "クープ", excerpt: "焼く前に生地へ入れる切り込み。膨らむ向きが決まる。" },
  { id: "proof", title: "二次発酵", excerpt: "成形のあと、焼く前にもう一度膨らませる工程。" },
];

const PARAGRAPHS = [
  "今朝はライ麦を 3 割にして仕込んだ。前の晩からサワー種を起こしておいたので、香りは十分に出ている。",
  "先にオートリーズを 40 分とってから塩を入れた。加水率を少し上げたせいか、生地はいつもよりゆるい。",
  "分割のあとのベンチタイムは 20 分。二次発酵は短めで切り上げて、クープは浅く 1 本だけ入れた。",
];

const openTerm = (id: string) => console.log("open term", id);

function Para({ text, variant }: { text: string; variant: TermMentionVariant }) {
  return (
    <p className="m-0 text-sm leading-relaxed text-foreground">
      <TermMentionText text={text} terms={TERMS} variant={variant} onOpenTerm={openTerm} />
    </p>
  );
}

export const Dotted: Story = {
  render: () => (
    <div className="max-w-xl">
      <Para text={PARAGRAPHS[0]} variant="dotted" />
    </div>
  ),
};

export const HoverOnly: Story = {
  render: () => (
    <div className="max-w-xl">
      <Para text={PARAGRAPHS[0]} variant="hover" />
    </div>
  ),
};

export const VariantComparison: Story = {
  render: () => (
    <div className="flex flex-wrap gap-8">
      <section className="flex w-72 flex-col gap-4">
        <h3 className="m-0 text-sm font-semibold text-foreground">A: 点線を常に出す</h3>
        {PARAGRAPHS.map((p) => (
          <Para key={p} text={p} variant="dotted" />
        ))}
      </section>
      <section className="flex w-72 flex-col gap-4">
        <h3 className="m-0 text-sm font-semibold text-foreground">B: マウスが載った段落だけ</h3>
        {PARAGRAPHS.map((p) => (
          <Para key={p} text={p} variant="hover" />
        ))}
      </section>
      <section className="flex w-72 flex-col gap-4">
        <h3 className="m-0 text-sm font-semibold text-foreground">C: 本文の下に並べる</h3>
        {PARAGRAPHS.map((p) => (
          <p key={p} className="m-0 text-sm leading-relaxed text-foreground">
            {p}
          </p>
        ))}
        <TermMentionChips texts={PARAGRAPHS} terms={TERMS} onOpenTerm={openTerm} />
      </section>
    </div>
  ),
};

function NotePage({ variant }: { variant: TermMentionVariant }) {
  const mark = (text: string) => (
    <TermMentionText text={text} terms={TERMS} variant={variant} onOpenTerm={openTerm} />
  );
  return (
    <article
      className="mx-auto flex flex-col gap-4 rounded-lg border border-border bg-card p-8 text-sm leading-relaxed text-card-foreground"
      style={{ width: 720, maxWidth: "100%" }}
    >
      <h1 className="m-0 text-2xl font-semibold">冬のライ麦パン 3 回目</h1>
      <h2 className="m-0 text-lg font-semibold">仕込み</h2>
      <p className="m-0">{mark(PARAGRAPHS[0])}</p>
      <p className="m-0">
        前回の手順は <span className="text-info">@ライ麦サワー種の記録</span>{" "}
        を見返した。今回は室温が低いので、起こす時間を 2 時間延ばしている。
      </p>
      <p className="m-0">{mark(PARAGRAPHS[1])}</p>
      <h2 className="m-0 text-lg font-semibold">成形と焼き</h2>
      <p className="m-0">{mark(PARAGRAPHS[2])}</p>
      <p className="m-0">
        {mark("焼き上がりは横に広がり気味だった。次は加水率を 2 ポイント下げて、Poolish も試してみたい。")}
      </p>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-6">
        <li>{mark("サワー種は 26 度の場所で起こす")}</li>
        <li>{mark("オートリーズは 30 分でも足りるか確かめる")}</li>
        <li>{mark("クープの深さを変えて 2 個焼き比べる")}</li>
      </ul>
    </article>
  );
}

export const InNotePage: Story = {
  render: () => <NotePage variant="dotted" />,
};

const EN_TERMS: Term[] = [
  { id: "poolish", title: "Poolish", excerpt: "Equal weights of flour and water with a pinch of yeast, left overnight." },
  { id: "autolyse", title: "Autolyse", excerpt: "Resting flour and water before adding salt and kneading." },
  { id: "bench", title: "Bench rest", excerpt: "A short rest after dividing, so the dough relaxes before shaping." },
  { id: "rye", title: "Rye", excerpt: "A grain that forms little gluten and gives a dense crumb." },
  { id: "starter", title: "Starter (sourdough)", excerpt: "A culture kept alive with regular feedings of flour and water." },
];

export const English: Story = {
  render: () => (
    <div className="flex max-w-xl flex-col gap-4 text-sm leading-relaxed text-foreground">
      {[
        "I fed the starter last night and mixed the poolish before going to bed.",
        "Autolyse for thirty minutes, then a bench rest of twenty. The rye made the dough sticky.",
        // 当たらない例: 英数字がつながる語
        "Not marked: ryegrass, autolysed, nonstarter. Marked: rye, at last.",
      ].map((p) => (
        <p key={p} className="m-0">
          <TermMentionText text={p} terms={EN_TERMS} onOpenTerm={openTerm} />
        </p>
      ))}
    </div>
  ),
};

const GUARD_TERMS: Term[] = [
  { id: "sense", title: "センス", excerpt: "塩加減や焼き色の見極め。" },
  { id: "roll", title: "ロール", excerpt: "小さく丸めて焼くパン。" },
  { id: "rye-en", title: "Rye", excerpt: "ライ麦。" },
];

export const FalseMatchGuard: Story = {
  render: () => (
    <div className="flex max-w-xl flex-col gap-4 text-sm leading-relaxed text-foreground">
      {[
        { label: "当たらない", text: "ライセンスを確認して、温度をコントロールする。Ryegrass は使わない。" },
        { label: "当たる", text: "塩のセンスが大事。朝は、ロールと Rye の食パンを焼く。" },
      ].map(({ label, text }) => (
        <section key={label} className="flex flex-col gap-1">
          <div className="text-xs text-muted-foreground">{label}</div>
          <p className="m-0">
            <TermMentionText text={text} terms={GUARD_TERMS} onOpenTerm={openTerm} />
          </p>
        </section>
      ))}
    </div>
  ),
};

function PopoverWithMuteDemo() {
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  return (
    <div className="h-64 text-sm text-foreground">
      <span ref={setAnchor}>{TERMS[0].title}</span>
      {anchor && (
        <TermPopover
          term={TERMS[0]}
          anchor={anchor}
          onOpenTerm={openTerm}
          onMuteTerm={(id) => console.log("mute term", id)}
          onClose={() => {}}
        />
      )}
    </div>
  );
}

/** エディタ内の小窓（「この語には印を付けない」あり） */
export const PopoverWithMute: Story = {
  render: () => <PopoverWithMuteDemo />,
};
