// つなげたメモの一覧の確認。
// 部品だけの確認。画面全体での見え方は Features/MemoGalleryView の「つなげたメモ」で見る。
// 1 つのメモから何本も出ているとき、1 対 1 だけのとき、狭い場所、一言の有無、片方が消えたもの、空のときを見る。

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { MemoConnectionList, type MemoConnectionListItem } from "./MemoConnectionList";
import { MemoReactions } from "../mobile-capture/MemoReactions";
import { installMemoryReactionProvider } from "../reactions/story-provider";
import "../../app.css";

const meta: Meta<typeof MemoConnectionList> = {
  title: "Molecules/MemoConnectionList",
  component: MemoConnectionList,
  parameters: { layout: "padded" },
  decorators: [
    (Story, context) => {
      // 両方・片方だけ・なしが混ざるようにする
      installMemoryReactionProvider({
        "memo:cap_hub": ["convinced", "spark"],
        "memo:cap_h1": ["spark"],
        "memo:cap_h2": ["convinced", "spark"],
        "memo:cap_own_b": ["convinced"],
        "memo:cap_c1": ["spark"],
      });
      syncLocale((context.parameters.locale as "ja" | "en" | undefined) ?? "ja");
      return (
        <LocaleProvider>
          <div
            style={{
              width: (context.parameters.width as number | undefined) ?? 960,
              padding: 16,
              background: "var(--paper, #fff)",
              border: "1px solid var(--color-border-subtle)",
              borderRadius: 8,
            }}
          >
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;
type Story = StoryObj<typeof MemoConnectionList>;

const ITEMS: MemoConnectionListItem[] = [
  {
    key: "cap_own_b|cap_c2",
    a: {
      id: "cap_own_b",
      text: "こね過ぎた生地は戻らない。足りない方は、あとから足せる。",
      createdAt: "2026-12-04T09:30:00.000Z",
      source: { kind: "note", label: "食パンの試作 5 回目" },
    },
    b: {
      id: "cap_c2",
      text: "塩は足せるが引けない。味付けは薄い側から近づく。",
      createdAt: "2026-09-03T19:05:00.000Z",
      source: { kind: "note", label: "カレーの試作 3 回目" },
    },
    keptAt: "2026-12-04T10:12:00.000Z",
    note: "足す方向にしか直せないものは、少ない側から始める",
  },
  {
    key: "cap_own_a|cap_c1",
    a: {
      id: "cap_own_a",
      text: "発酵は温度を上げると早く進むが、香りは弱くなる。急ぐと失うものがある。",
      createdAt: "2026-12-04T09:45:00.000Z",
      source: { kind: "note", label: "食パンの試作 5 回目" },
    },
    b: {
      id: "cap_c1",
      text: "浅く速く読んだ本は、内容は言えるのに自分の言葉にならない。時間をかけた本だけが残っている。",
      createdAt: "2026-10-12T08:20:00.000Z",
      source: { kind: "note", label: "読書の記録" },
    },
    keptAt: "2026-12-04T10:05:00.000Z",
  },
  {
    key: "cap_own_a|cap_gone",
    a: {
      id: "cap_own_a",
      text: "発酵は温度を上げると早く進むが、香りは弱くなる。急ぐと失うものがある。",
      createdAt: "2026-12-04T09:45:00.000Z",
      source: { kind: "note", label: "食パンの試作 5 回目" },
    },
    b: null,
    keptAt: "2026-11-20T21:40:00.000Z",
    note: "速さと引き換えに失うもの",
  },
];

function Live({ initial }: { initial: readonly MemoConnectionListItem[] }) {
  const [items, setItems] = useState<readonly MemoConnectionListItem[]>(initial);
  return (
    <MemoConnectionList
      items={items}
      onNoteChange={(key, note) =>
        setItems((cur) => cur.map((i) => (i.key === key ? { ...i, note: note || undefined } : i)))
      }
      onRemove={(key) => setItems((cur) => cur.filter((i) => i.key !== key))}
      renderReactions={(id) => <MemoReactions captureId={id} via="connections" quiet />}
    />
  );
}

// 1 つのメモから何本も出ているとき（実データで多い形）。同じメモは軸として 1 回だけ出る
const HUB = {
  id: "cap_hub",
  text: "AI は、行き詰まると早めに別の道を探す。経験のある人が「できるはず」と押し続けると、その先まで進む。",
  createdAt: "2026-12-22T08:10:00.000Z",
  source: { kind: "note" as const, label: "作業の記録 12 月" },
};
const HUB_ITEMS: MemoConnectionListItem[] = [
  {
    key: "cap_hub|cap_h1",
    a: {
      id: "cap_h1",
      text: "頼んだ作業の途中で別のことに気づき、面白そうだからと寄り道を始めた。止めなければ戻ってこなかった。",
      createdAt: "2026-12-17T21:00:00.000Z",
      source: { kind: "note", label: "読書の記録" },
    },
    b: HUB,
    keptAt: "2026-12-22T08:30:00.000Z",
    note: "早く諦めることと、自分から寄り道することは、少し逆に見える",
  },
  {
    key: "cap_hub|cap_h2",
    a: {
      id: "cap_h2",
      text: "好奇心は、良い仕事に欠かせない。答えの出ない問いを面白がれるかどうか。",
      createdAt: "2026-12-17T20:40:00.000Z",
      source: { kind: "note", label: "読書の記録" },
    },
    b: HUB,
    keptAt: "2026-12-22T08:20:00.000Z",
  },
  {
    key: "cap_hub|cap_h3",
    a: HUB,
    b: {
      id: "cap_h3",
      text: "主観は個性で、その人らしさの源になる。",
      createdAt: "2026-12-02T07:15:00.000Z",
    },
    keptAt: "2026-12-22T08:15:00.000Z",
  },
  {
    key: "cap_hub|note:n1",
    a: HUB,
    b: { id: "note:n1", kind: "note", text: "食パンの試作 5 回目", createdAt: "2026-12-04T09:00:00.000Z" },
    keptAt: "2026-12-22T08:12:00.000Z",
  },
  ...ITEMS.slice(0, 2),
];

export const Hub: Story = {
  name: "1 つのメモから何本も出ている",
  render: () => <Live initial={HUB_ITEMS} />,
};

// 画面全体に入った姿。メモの一覧の画面と同じ見出しの帯の下に置く（左ナビは省いた）
export const InScreen: Story = {
  name: "画面に入った姿（見出しの帯つき）",
  parameters: { width: 1180 },
  render: () => (
    <div>
      <div className="mb-4 flex items-baseline gap-3 border-b border-border-subtle pb-3">
        <h1 className="text-base font-semibold text-foreground">つなげたメモ</h1>
        <span className="text-xs text-muted-foreground">{HUB_ITEMS.length} 件</span>
      </div>
      <Live initial={HUB_ITEMS} />
    </div>
  ),
};

export const Wide: Story = { name: "1 対 1 のつながりだけ", render: () => <Live initial={ITEMS} /> };

export const Narrow: Story = {
  name: "右パネルの幅",
  parameters: { width: 320 },
  render: () => <Live initial={ITEMS} />,
};

export const Empty: Story = { name: "まだ何も残していない", render: () => <Live initial={[]} /> };

export const English: Story = {
  name: "英語",
  parameters: { locale: "en" },
  render: () => (
    <Live
      initial={[
        {
          key: "a|b",
          a: { id: "a", text: "Warm proofing is faster but the flavor is weaker.", createdAt: "2026-12-04T09:45:00.000Z", source: { kind: "note", label: "Sandwich loaf, trial 5" } },
          b: {
            id: "b",
            text: "Books I skimmed I can summarize, but only the slow ones changed how I think.",
            createdAt: "2026-10-12T08:20:00.000Z",
            source: { kind: "note", label: "Reading log" },
          },
          keptAt: "2026-12-04T10:05:00.000Z",
        },
      ]}
    />
  ),
};
