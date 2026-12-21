// 「関連メモ」の段の確認。
// 右パネルの幅で、候補の数・残す前後・一言の有無・メモの並びの下に置いたときの見え方を見る。
// 候補の選び方と保存先はまだ無い（見た目の合意を取る段階）。残したものは story を開いている間だけ残る。

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import { MemoList } from "../asset-browser/MemoList";
import type { CaptureIndex } from "../mobile-capture";
import { installMemoryReactionProvider } from "../reactions/story-provider";
import {
  MemoConnectionSuggestions,
  type MemoConnectionCandidate,
  type SavedMemoConnection,
} from "./MemoConnectionSuggestions";
import "../../app.css";

// 右パネルの幅（狭いとき）
const PANEL_WIDTH = 320;

const meta: Meta<typeof MemoConnectionSuggestions> = {
  title: "Molecules/MemoConnectionSuggestions",
  component: MemoConnectionSuggestions,
  parameters: { layout: "padded" },
  decorators: [
    (Story, context) => {
      syncLocale((context.parameters.locale as "ja" | "en" | undefined) ?? "ja");
      return (
        <LocaleProvider>
          <div
            style={{
              width: PANEL_WIDTH,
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
type Story = StoryObj<typeof MemoConnectionSuggestions>;

const OWN_A = { id: "cap_own_a", text: "発酵は温度を上げると早く進むが、香りは弱くなる。急ぐと失うものがある。" };
const OWN_B = { id: "cap_own_b", text: "こね過ぎた生地は戻らない。足りない方は、あとから足せる。" };

const CANDIDATES: MemoConnectionCandidate[] = [
  {
    key: "cap_own_a|cap_c1",
    own: OWN_A,
    candidate: {
      id: "cap_c1",
      text: "浅く速く読んだ本は、内容は言えるのに自分の言葉にならない。時間をかけた本だけが残っている。",
      createdAt: "2026-10-12T08:20:00.000Z",
      sourceLabel: "読書の記録",
    },
  },
  {
    key: "cap_own_b|cap_c2",
    own: OWN_B,
    candidate: {
      id: "cap_c2",
      text: "塩は足せるが引けない。味付けは薄い側から近づく。",
      createdAt: "2026-09-03T19:05:00.000Z",
      sourceLabel: "カレーの試作 3 回目",
    },
  },
  {
    key: "cap_own_a|cap_c3",
    own: OWN_A,
    candidate: {
      id: "cap_c3",
      text: "苗を早く大きくしようと肥料を増やしたら、葉ばかり茂って実が付かなかった。\n来年は控える。\n水やりも同じかもしれない。\n（4 行目以降は畳まれる）",
      createdAt: "2026-06-21T07:40:00.000Z",
    },
  },
];

function Live({
  candidates,
  initial = {},
  showOwn,
}: {
  candidates: readonly MemoConnectionCandidate[];
  initial?: Record<string, SavedMemoConnection>;
  showOwn?: "kept" | "always" | "never";
}) {
  const [saved, setSaved] = useState<Record<string, SavedMemoConnection>>(initial);
  const [dismissed, setDismissed] = useState<string[]>([]);
  return (
    <MemoConnectionSuggestions
      candidates={candidates.filter((c) => !dismissed.includes(c.key))}
      saved={saved}
      showOwn={showOwn}
      onDismiss={(key) => setDismissed((cur) => [...cur, key])}
      onToggle={(key) =>
        setSaved((cur) => {
          if (cur[key] === undefined) return { ...cur, [key]: {} };
          const next = { ...cur };
          delete next[key];
          return next;
        })
      }
      onNoteChange={(key, note) => setSaved((cur) => ({ ...cur, [key]: note ? { note } : {} }))}
    />
  );
}

export const Playground: Story = { name: "押して試す（3 件）", render: () => <Live candidates={CANDIDATES} /> };

export const One: Story = { name: "候補が 1 件", render: () => <Live candidates={CANDIDATES.slice(0, 1)} /> };

export const Kept: Story = {
  name: "残したあと（一言なし／一言あり）",
  render: () => (
    <Live
      candidates={CANDIDATES.slice(0, 2)}
      initial={{
        "cap_own_a|cap_c1": {},
        "cap_own_b|cap_c2": { note: "足す方向にしか直せないものは、少ない側から始める" },
      }}
    />
  ),
};

export const AlwaysOwn: Story = {
  name: "組の相手をいつも添える（見比べ用）",
  render: () => <Live candidates={CANDIDATES.slice(0, 2)} showOwn="always" />,
};

const NOTE_FILE_ID = "note:story";
const captureIndex: CaptureIndex = {
  version: 1,
  updatedAt: "2026-12-04T10:00:00.000Z",
  captures: [
    { ...OWN_A, createdAt: "2026-12-04T09:45:00.000Z", sourceNote: { fileId: NOTE_FILE_ID, title: "食パンの試作 5 回目" } },
    { ...OWN_B, createdAt: "2026-12-04T09:30:00.000Z", sourceNote: { fileId: NOTE_FILE_ID, title: "食パンの試作 5 回目" } },
  ],
};

// 「ほか n 件」を見るための追加の候補（1 件目のメモに付く）
const MORE_CANDIDATES: MemoConnectionCandidate[] = [
  {
    key: "cap_own_a|cap_c4",
    own: OWN_A,
    candidate: {
      id: "cap_c4",
      text: "締切の前日に一気に書いた報告書は、通るが誰の記憶にも残らない。",
      createdAt: "2026-08-02T21:15:00.000Z",
      sourceLabel: "仕事の振り返り",
    },
  },
  {
    key: "cap_own_a|cap_c5",
    own: OWN_A,
    candidate: {
      id: "cap_c5",
      text: "強火で炒めた玉ねぎは色は付くが甘くならない。",
      createdAt: "2026-07-14T18:30:00.000Z",
      sourceLabel: "カレーの試作 1 回目",
    },
  },
];

function LiveInline({ candidates }: { candidates: readonly MemoConnectionCandidate[] }) {
  const [saved, setSaved] = useState<Record<string, SavedMemoConnection>>({});
  const [dismissed, setDismissed] = useState<string[]>([]);
  return (
    <MemoConnectionSuggestions
      variant="inline"
      collapseAfter={2}
      candidates={candidates.filter((c) => !dismissed.includes(c.key))}
      saved={saved}
      onToggle={(key) =>
        setSaved((cur) => {
          if (cur[key] === undefined) return { ...cur, [key]: {} };
          const next = { ...cur };
          delete next[key];
          return next;
        })
      }
      onNoteChange={(key, note) => setSaved((cur) => ({ ...cur, [key]: note ? { note } : {} }))}
      onDismiss={(key) => setDismissed((cur) => [...cur, key])}
    />
  );
}

export const InlineUnderMemo: Story = {
  name: "メモごとに、すぐ下へ字下げして（素材のメモ欄）",
  // 描画の前に保存先を差す（描画中に差すと、購読しているボタンが描画中に更新される）
  loaders: [
    async () => {
      installMemoryReactionProvider({ "memo:cap_own_a": ["convinced", "spark"] });
      return {};
    },
  ],
  render: () => (
    <MemoList
      memos={captureIndex.captures}
      reactions
      onDeleteMemo={() => {}}
      onEditMemo={() => {}}
      renderBelow={(id) => {
        const list = [...CANDIDATES, ...MORE_CANDIDATES].filter((c) => c.own.id === id);
        return list.length > 0 ? <LiveInline candidates={list} /> : null;
      }}
    />
  ),
};

// マニュアルの図（manual/mobile.md #memo-connections）。英語・パン作りの世界観で、素材のメモ欄に入った姿。
// 1 件目のメモはワクワク付きで、AI の候補（一言つき）が先に並ぶ
const EN_OWN_A = { id: "en_own_a", text: "Warm proofing is faster, but the bread loses its aroma. Rushing costs something." };
const EN_OWN_B = { id: "en_own_b", text: "Over-kneaded dough can't be undone. Under-kneaded dough can still be worked more." };
const EN_NOTE = { fileId: "note:manual", title: "Sandwich loaf, trial 5" };
const EN_INDEX: CaptureIndex = {
  version: 1,
  updatedAt: "2026-12-04T10:00:00.000Z",
  captures: [
    { ...EN_OWN_A, createdAt: "2026-12-04T09:45:00.000Z", sourceNote: EN_NOTE },
    { ...EN_OWN_B, createdAt: "2026-12-04T09:30:00.000Z", sourceNote: EN_NOTE },
  ],
};
const EN_CANDIDATES: MemoConnectionCandidate[] = [
  {
    key: "en_own_a|en_c1",
    own: EN_OWN_A,
    origin: "ai",
    reason: "Both say that speeding something up loses what only time builds.",
    candidate: {
      id: "en_c1",
      text: "Books I skimmed I can summarize, but only the slow ones changed how I think.",
      createdAt: "2026-10-12T08:20:00.000Z",
      sourceLabel: "Reading log",
    },
  },
  {
    key: "en_own_a|en_c2",
    own: EN_OWN_A,
    origin: "near",
    candidate: {
      id: "en_c2",
      text: "Cold overnight proof: slower, but the crumb smells sweeter.",
      createdAt: "2026-11-20T21:10:00.000Z",
      sourceLabel: "Baguette, trial 2",
    },
  },
  {
    key: "en_own_a|en_c3",
    own: EN_OWN_A,
    origin: "spread",
    candidate: { id: "en_c3", text: "Onions fried on high heat brown fast but never turn sweet.", createdAt: "2026-07-14T18:30:00.000Z" },
  },
  {
    key: "en_own_b|en_c4",
    own: EN_OWN_B,
    origin: "near",
    candidate: {
      id: "en_c4",
      text: "You can add salt but not take it out. Season from the light side.",
      createdAt: "2026-09-03T19:05:00.000Z",
      sourceLabel: "Curry, trial 3",
    },
  },
];

export const ManualEnglish: Story = {
  name: "Manual (English, bread world)",
  parameters: { locale: "en" },
  loaders: [
    async () => {
      installMemoryReactionProvider({ "memo:en_own_a": ["spark"] });
      return {};
    },
  ],
  render: () => (
    <MemoList
      memos={EN_INDEX.captures}
      reactions
      onDeleteMemo={() => {}}
      onEditMemo={() => {}}
      renderBelow={(id) => {
        const list = EN_CANDIDATES.filter((c) => c.own.id === id);
        return list.length > 0 ? <LiveInline candidates={list} /> : null;
      }}
    />
  ),
};

export const English: Story = {
  name: "英語",
  parameters: { locale: "en" },
  render: () => (
    <Live
      candidates={[
        {
          key: "a|b",
          own: { id: "a", text: "Warm proofing is faster but the flavor is weaker." },
          candidate: {
            id: "b",
            text: "Books I skimmed I can summarize, but only the slow ones changed how I think.",
            createdAt: "2026-10-12T08:20:00.000Z",
            sourceLabel: "Reading log",
          },
        },
      ]}
      initial={{ "a|b": {} }}
    />
  ),
};
