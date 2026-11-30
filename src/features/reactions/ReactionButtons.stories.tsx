// リアクション（ワクワク・納得）のボタンと表示の確認。押すと切り替わる・行の中での見え方・大きさ

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { ReactionButtons, ReactionIndicator, type ReactionValue } from "./ReactionButtons";

const meta: Meta<typeof ReactionButtons> = {
  title: "Molecules/ReactionButtons",
  component: ReactionButtons,
  parameters: { layout: "padded" },
  decorators: [
    (Story, context) => {
      syncLocale((context.parameters.locale as "ja" | "en" | undefined) ?? "ja");
      return (
        <LocaleProvider>
          <div style={{ padding: "48px 24px 24px", background: "var(--paper, #fff)" }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;
type Story = StoryObj<typeof ReactionButtons>;

/** 付け外しを 1 種類ずつ独立に行う入れ物 */
function useToggleSet(initial: readonly ReactionValue[]): [ReactionValue[], (r: ReactionValue) => void] {
  const [value, setValue] = useState<ReactionValue[]>([...initial]);
  const toggle = (r: ReactionValue) => setValue((cur) => (cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r]));
  return [value, toggle];
}

function Live({ initial = [], size }: { initial?: readonly ReactionValue[]; size?: "sm" | "md" }) {
  const [value, toggle] = useToggleSet(initial);
  return <ReactionButtons value={value} onToggle={toggle} size={size} />;
}

export const Playground: Story = { name: "押して試す", render: () => <Live /> };

const STATES: { initial: readonly ReactionValue[]; label: string }[] = [
  { initial: [], label: "なし" },
  { initial: ["convinced"], label: "納得" },
  { initial: ["spark"], label: "ワクワク" },
  { initial: ["convinced", "spark"], label: "両方" },
];

export const States: Story = {
  name: "状態（なし／ワクワク／納得／両方）",
  render: () => (
    <div className="flex items-center gap-10">
      {STATES.map((s) => (
        <div key={s.label} className="flex flex-col items-center gap-2">
          <Live initial={s.initial} />
          <span className="text-xs text-muted-foreground">{s.label}</span>
        </div>
      ))}
    </div>
  ),
};

export const Sizes: Story = {
  name: "大きさ",
  render: () => (
    <div className="flex items-center gap-10">
      <Live initial={["spark"]} size="sm" />
      <Live initial={["spark"]} size="md" />
    </div>
  ),
};

const ROWS: { text: string; reactions: readonly ReactionValue[] }[] = [
  { text: "センス（審美眼）は、試行錯誤の結果。やりたいことだから試行錯誤ができる。", reactions: ["spark"] },
  { text: "発酵の温度が高いほど、生地は早くふくらむが香りは弱くなる", reactions: ["convinced"] },
  { text: "画像加工の来歴が残るのは良いかも", reactions: [] },
];

export const InRows: Story = {
  name: "一覧の行の中で",
  render: () => {
    const [rows, setRows] = useState<ReactionValue[][]>(ROWS.map((r) => [...r.reactions]));
    const toggleAt = (i: number, r: ReactionValue) =>
      setRows((cur) => cur.map((x, j) => (j !== i ? x : x.includes(r) ? x.filter((y) => y !== r) : [...x, r])));
    return (
      <div className="flex flex-col gap-8" style={{ maxWidth: 560 }}>
        <section>
          <h3 className="text-sm font-semibold text-foreground mb-2">行の右端にボタン</h3>
          <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle">
            {ROWS.map((r, i) => (
              <div key={r.text} className="flex items-center gap-3 px-3 py-2 hover:bg-surface-hover">
                <span className="flex-1 text-sm text-foreground">{r.text}</span>
                <ReactionButtons value={rows[i]} onToggle={(v) => toggleAt(i, v)} />
              </div>
            ))}
          </div>
        </section>
        <section>
          <h3 className="text-sm font-semibold text-foreground mb-2">押せない場所ではリアクションだけ</h3>
          <div className="rounded-lg border border-border-subtle divide-y divide-border-subtle">
            {ROWS.map((r, i) => (
              <div key={r.text} className="flex items-center gap-2 px-3 py-2">
                <span className="flex-1 text-sm text-foreground">{r.text}</span>
                <ReactionIndicator value={rows[i]} />
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  },
};

export const English: Story = { name: "英語", parameters: { locale: "en" }, render: () => <Live initial={["convinced"]} /> };
