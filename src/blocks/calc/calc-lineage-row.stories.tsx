// 計算ブロックの下に出す「読んだもの / 渡した先」の行（部品だけ）
// データは本物の判定（calcLineageOf）で、見本のノートのブロックから作る

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { calcLineageOf } from "./provenance";
import { CalcLineageRow } from "./calc-lineage-row";

const meta: Meta = { title: "Blocks/CalcLineageRow", parameters: { layout: "padded" } };
export default meta;

const calc = (id: string, name: string, source: string, props: Record<string, unknown> = {}) => ({
  id,
  type: "calc",
  props: { source, results: "", targets: "", name, scope: "note", ...props },
  children: [],
});
const table = (id: string) => ({ id, type: "table", props: {}, content: { type: "tableContent", rows: [] }, children: [] });
const chart = (id: string, caption: string, sourceBlockId: string, x: string, y: string) => ({
  id,
  type: "chart",
  props: { config: JSON.stringify({ caption, series: [{ sourceBlockId, xColumn: x, yColumn: y }] }), sourceBlockId: "" },
  children: [],
});

// 熱電の見本: レーザーフラッシュと ZEM の表 → 材料の値 → 近似 → ZT（表へ書き戻し・チャート）
const BLOCKS = [
  table("t-lf"),
  table("t-zem"),
  calc("c-mat", "材料の値", ["D = 6.9 # 密度", "Cp = 3 * 8.314 / 0.2 # 比熱"].join("\n")),
  calc("c-fit", "熱拡散率の近似", 'fit = polyfit(col("Laser Flash", "T"), col("Laser Flash", "α"), 2) # 熱拡散率の近似 α(T)'),
  calc(
    "c-zt",
    "ZT の計算",
    ['T = col("ZEM-1", "T") # 測定温度', "kappa = D * Cp * fit(T)", 'ZT = col("ZEM-1", "S")^2 * T / kappa # 性能指数'].join("\n"),
    { targets: JSON.stringify({ ZT: { tableBlockId: "t-zem", column: "ZT" } }) },
  ),
  chart("ch", "ZT の温度依存", "c-zt", "T", "ZT"),
];
const NAMES = new Map([["t-lf", "Laser Flash"], ["t-zem", "ZEM-1"]]);

function Row({ blockId, jump = true }: { blockId: string; jump?: boolean }) {
  const [last, setLast] = useState("");
  const lineage = calcLineageOf(BLOCKS, blockId, NAMES);
  return (
    <div style={{ maxWidth: 720, display: "flex", flexDirection: "column", gap: 8 }}>
      {lineage && <CalcLineageRow lineage={lineage} onJump={jump ? setLast : undefined} />}
      {jump && <div style={{ fontSize: 11, color: "#888" }}>押した先: {last || "（まだ）"}</div>}
    </div>
  );
}

export const Middle: StoryObj = { name: "読んで渡す（ZT の計算）", render: () => <Row blockId="c-zt" /> };
export const Top: StoryObj = { name: "渡すだけ（材料の値）", render: () => <Row blockId="c-mat" /> };
export const TableOnly: StoryObj = { name: "表を読んで下へ渡す（近似）", render: () => <Row blockId="c-fit" /> };
export const ReadOnlyView: StoryObj = { name: "押せない表示（閲覧のみ）", render: () => <Row blockId="c-zt" jump={false} /> };
export const Nothing: StoryObj = {
  name: "外とのやり取りなし（行を出さない）",
  render: () => {
    const lineage = calcLineageOf([calc("c", "", "x = 1\ny = x * 2")], "c", new Map());
    return lineage ? <CalcLineageRow lineage={lineage} /> : <></>;
  },
};
export const MissingTable: StoryObj = {
  name: "名前の合わない表",
  render: () => {
    const lineage = calcLineageOf([calc("c", "", 'a = col("消えた表", "x")')], "c", new Map());
    return lineage ? <CalcLineageRow lineage={lineage} /> : <></>;
  },
};
