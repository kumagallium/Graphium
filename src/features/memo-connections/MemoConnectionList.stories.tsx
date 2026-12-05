// 残した組の一覧の確認。
// 部品だけの確認。画面全体での見え方は dev のメモの一覧（道具の並びの切り替え）で見る。
// 幅のある場所（左右に並ぶ）と狭い場所（上下に並ぶ）、一言の有無、片方が消えたもの、空のときを見る。

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { MemoConnectionList, type MemoConnectionListItem } from "./MemoConnectionList";
import "../../app.css";

const meta: Meta<typeof MemoConnectionList> = {
  title: "Molecules/MemoConnectionList",
  component: MemoConnectionList,
  parameters: { layout: "padded" },
  decorators: [
    (Story, context) => {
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
    />
  );
}

export const Wide: Story = { name: "幅のある場所（左右に並ぶ）", render: () => <Live initial={ITEMS} /> };

export const Narrow: Story = {
  name: "右パネルの幅（上下に並ぶ）",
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
