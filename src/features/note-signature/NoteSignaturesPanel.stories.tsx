// NoteSignaturesPanel — 署名の一覧。
// 変わっていない / 変更あり / 確定待ち / 取り下げ済み の 4 つを並べて見る。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { LocaleProvider, syncLocale } from "../../i18n";
import type { SignatureSummary } from "./signature-actions";
import { NoteSignaturesPanel, type SignatureInk } from "./NoteSignaturesPanel";
import "../../app.css";

/** それらしい手書きの線（波） */
function wave(offset: number): SignatureInk {
  const points = Array.from({ length: 40 }, (_, i) => ({
    x: 20 + i * 6,
    y: 80 + Math.sin((i + offset) / 3) * 28,
    p: 0.5,
  }));
  return { strokes: [{ color: "#1f2328", width: 2.2, points }], width: 300, height: 160 };
}

const base = {
  noteId: "n1",
  contentHash: "h",
  sigHash: "s",
  changed: false,
  problem: false,
  pending: false,
};

const SIGNATURES: SignatureSummary[] = [
  {
    ...base,
    id: "a",
    signedAt: "2026-12-18T01:00:00.000Z",
    signerName: "山田 太郎",
    role: "author",
    snapshotId: "snap-a",
    provenAt: "2026-12-18T01:00:05.000Z",
  },
  {
    ...base,
    id: "b",
    signedAt: "2026-12-19T02:30:00.000Z",
    signerName: "佐藤 花子",
    role: "reviewer",
    snapshotId: "snap-b",
    provenAt: "2026-12-19T02:30:04.000Z",
    changed: true,
  },
  {
    ...base,
    id: "c",
    signedAt: "2026-12-20T05:00:00.000Z",
    signerName: "鈴木 一郎",
    role: "witness",
    snapshotId: "snap-c",
    pending: true,
  },
  {
    ...base,
    id: "d",
    signedAt: "2026-12-17T05:00:00.000Z",
    signerName: "田中 次郎",
    role: "reviewer",
    withdrawnAt: "2026-12-20T09:00:00.000Z",
  },
];

const INKS: Record<string, SignatureInk> = { a: wave(0), b: wave(2), c: wave(4), d: wave(6) };

const meta: Meta<typeof NoteSignaturesPanel> = {
  title: "NoteSignature/NoteSignaturesPanel",
  component: NoteSignaturesPanel,
  parameters: { layout: "fullscreen" },
  args: {
    open: true,
    signatures: SIGNATURES,
    inks: INKS,
    onClose: () => console.log("[storybook] close"),
    onOpenVersion: (id: string) => console.log("[storybook] open version", id),
    onWithdraw: (id: string) => console.log("[storybook] withdraw", id),
  },
  decorators: [
    (Story) => {
      syncLocale("ja");
      return (
        <LocaleProvider>
          <Story />
        </LocaleProvider>
      );
    },
  ],
};
export default meta;
type Story = StoryObj<typeof NoteSignaturesPanel>;

/** 変わっていない / 変更あり / 確定待ち / 取り下げ済み */
export const FourStates: Story = {};
export const Empty: Story = { args: { signatures: [], inks: {} } };
