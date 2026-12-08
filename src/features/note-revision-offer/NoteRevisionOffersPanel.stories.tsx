// 「AI の改訂案」パネルとヘッダーのバッジのストーリー。
//
//   - OneOffer: 1 件だけ届いている（一覧を挟まずに差分が開く）
//   - TwoOffers: 2 件届いている（一覧から選ぶ）
//   - EditedAfterOffer: 案を出した後にノートで書き足した（その段落は「このノート」の変更で、取り込みの候補に出ない）
//   - Badge: ヘッダーに出る「AI の改訂案 N」
//
// 見本の題材はパン作り。

import type { Meta, StoryObj } from "@storybook/react-vite";
import type { GraphiumDocument } from "../../lib/document-types";
import { NoteRevisionOffersBadge, NoteRevisionOffersPanel } from "./NoteRevisionOffersPanel";
import type { NoteRevisionOffer } from "./offer-file";

function para(id: string, text: string) {
  return { id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] };
}
function heading(id: string, text: string) {
  return { id, type: "heading", props: { level: 2 }, content: [{ type: "text", text, styles: {} }], children: [] };
}

const BASE = [
  heading("h1", "一次発酵"),
  para("p1", "2 時間ほど置いた。"),
  heading("h2", "成形"),
  para("p2", "丸めてから 15 分休ませる。"),
  para("p3", "メモ: 室温が低かった。"),
];

function doc(blocks: unknown[], title = "カンパーニュ 3 回目"): GraphiumDocument {
  return {
    version: 5,
    title,
    pages: [{ id: "main", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-12-06T00:00:00Z",
    modifiedAt: "2026-12-08T00:00:00Z",
  } as unknown as GraphiumDocument;
}

const OFFER: NoteRevisionOffer = {
  version: 1,
  id: "rev-1",
  noteId: "n1",
  client: "Claude",
  model: "claude-opus-5-5",
  reason: "発酵の条件を温度つきで書き直し、焼成の段落を足しました",
  offeredAt: "2026-12-08T09:12:00Z",
  base: { title: "カンパーニュ 3 回目", blocks: BASE },
  proposed: {
    title: "カンパーニュ 3 回目（28℃で発酵）",
    blocks: [
      heading("h1", "一次発酵"),
      para("p1", "28℃で 2 時間。生地が 1.8 倍になったところで止めた。"),
      heading("h2", "成形"),
      para("p2", "丸めてから 15 分休ませる。"),
      heading("n1", "焼成"),
      para("n2", "250℃で予熱し、230℃で 30 分。"),
    ],
  },
  summary: { replaced: 1, inserted: 2, deleted: 1, titleChanged: true },
};

const OFFER_2: NoteRevisionOffer = {
  ...OFFER,
  id: "rev-2",
  client: "ChatGPT / Codex",
  model: undefined,
  reason: "成形のコツを 1 行足しました",
  offeredAt: "2026-12-08T10:40:00Z",
  proposed: { title: OFFER.base.title, blocks: [...BASE, para("n3", "とじ目はしっかりつまむ。")] },
  summary: { replaced: 0, inserted: 1, deleted: 0, titleChanged: false },
};

const meta: Meta<typeof NoteRevisionOffersPanel> = {
  title: "Features/NoteRevisionOffer/Panel",
  component: NoteRevisionOffersPanel,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div style={{ width: 380, height: 640, borderLeft: "1px solid var(--border)", display: "flex", flexDirection: "column" }}>
        <Story />
      </div>
    ),
  ],
  args: {
    offers: [OFFER],
    resolveMine: async () => doc(BASE),
    onAdopt: async () => ({ applied: 4, skipped: [] }),
    onDismiss: () => undefined,
  },
};
export default meta;

type Story = StoryObj<typeof NoteRevisionOffersPanel>;

export const OneOffer: Story = {};

export const TwoOffers: Story = {
  args: { offers: [OFFER_2, OFFER] },
};

export const EditedAfterOffer: Story = {
  args: {
    resolveMine: async () => doc([...BASE, para("m1", "クープは 1 本。浅めに入れた。")]),
  },
};

export const Badge: StoryObj<typeof NoteRevisionOffersBadge> = {
  render: () => (
    <div style={{ padding: 16 }}>
      <NoteRevisionOffersBadge count={2} onClick={() => undefined} />
    </div>
  ),
};
