// 「取り込み」の画面の「届いたチャートの案」区画のストーリー。
// 本物の反映の道（edit-proposal の controller）を通すため、ノートの読み書きは見本の口（registerEditFileHost）で
// 差し替える。反映すると、見本のノートにチャートが入り、下の「ノートの中身」に出る。データはパン作りの見本。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import "../../app.css";
import { LocaleProvider } from "../../i18n";
import { registerEditFileHost } from "../ai-assistant/edit-proposal/controller";
import { ChartOfferSection } from "./ChartOfferSection";
import type { ChartOffer } from "./offer-file";

const cell = (t: string) => ({ type: "tableCell", props: {}, content: [{ type: "text", text: t, styles: {} }] });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map(cell) })) },
  children: [],
});
const initialBlocks = () => [
  { id: "p1", type: "paragraph", props: {}, content: [{ type: "text", text: "Second bake.", styles: {} }], children: [] },
  table("tbl1", [
    ["Time (min)", "Height (mm)", "Oven (°C)"],
    ["0", "42", "250"],
    ["5", "55", "246"],
    ["10", "71", "238"],
    ["15", "83", "231"],
    ["20", "88", "226"],
    ["25", "89", "223"],
    ["30", "89", "221"],
  ]),
];

const offer = (id: string, config: object, client = "Claude"): ChartOffer => ({
  version: 1,
  id,
  noteId: "note-bake",
  noteTitle: "Whole wheat loaf, second bake",
  tableBlockId: "tbl1",
  config: JSON.stringify(config),
  client,
  offeredAt: new Date().toISOString(),
});

const blocksRef: { current: any[] } = { current: initialBlocks() };

// 見本のノートの読み書き（アプリでは起動時に登録される口。カードの読み込みより先に要るので、モジュールの外側で登録する）
let onWrite: ((blocks: any[]) => void) | null = null;
registerEditFileHost({
  resolveTarget: () => ({ error: "not used" }),
  listSkills: () => [],
  readFile: async () => structuredClone(blocksRef.current),
  writeFile: async (_t: unknown, next: any[]) => {
    blocksRef.current = next;
    onWrite?.(next);
    return true;
  },
  checkTarget: () => null,
  openTarget: () => {},
} as never);

function Harness({ initialOffers }: { initialOffers: ChartOffer[] }) {
  const [offers, setOffers] = useState(initialOffers);
  const [blocks, setBlocks] = useState<any[]>(() => blocksRef.current);
  useEffect(() => {
    onWrite = setBlocks;
    return () => {
      onWrite = null;
    };
  }, []);
  return (
    <div style={{ width: 460 }} className="flex flex-col gap-4">
      <ChartOfferSection offers={offers} onSettled={(id) => setOffers((p) => p.filter((o) => o.id !== id))} expireDays={14} />
      <p className="text-xs text-muted-foreground" data-testid="note-blocks">
        ノートの中身: {blocks.map((b) => (b.type === "chart" ? `chart(${chartSummary(b)})` : b.type)).join(" → ")}
      </p>
    </div>
  );
}

const meta: Meta = {
  title: "Features/ChartOfferSection",
  decorators: [
    (Story) => {
      blocksRef.current = initialBlocks();
      return (
        <LocaleProvider>
          <div style={{ padding: 24, background: "var(--paper)" }}>
            <Story />
          </div>
        </LocaleProvider>
      );
    },
  ],
};
export default meta;
type Story = StoryObj;

/** Claude から届いた 1 件（散布図・Y はオーブンの温度）。マニュアルの図（scripts/manual-screenshots-chart-offer.mjs）もここから撮る。選び直して反映すると、見本のノートにチャートが入る */
export const OneOffer: Story = {
  render: () => (
    <Harness
      initialOffers={[
        offer(`story-${Date.now()}`, {
          chartType: "scatter",
          series: [{ sourceBlockId: "tbl1", xColumn: "Time (min)", yColumn: "Oven (°C)" }],
        }),
      ]}
    />
  ),
};

/** 入ったチャートの型と列（反映した内容が選び直したものかを見るため） */
function chartSummary(b: any): string {
  try {
    const c = JSON.parse(b.props.config);
    return `${c.chartType}: ${c.series.map((s: any) => `${s.xColumn}/${s.yColumn}`).join(", ")}`;
  } catch {
    return "?";
  }
}
