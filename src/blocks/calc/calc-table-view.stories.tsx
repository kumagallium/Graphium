// 計算ブロックの「結果の表」のストーリー（部品だけ。ブロックとしての姿は view.stories.tsx）
// 実際の計算エンジンで評価する

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { buildCalcView, type CalcView } from "./table-view";
import { CalcTableView } from "./calc-table-view";
import { ZT_SOURCE, ZT_TABLES } from "./table-view.fixture";
import type { TableColumnsIndex, TableRowNamesIndex } from "../../features/table-meta/types";

const meta: Meta = { title: "Blocks/CalcTableView", parameters: { layout: "padded" } };
export default meta;

function Evaluated({ source, tables, rowNames }: { source: string; tables?: TableColumnsIndex; rowNames?: TableRowNamesIndex }) {
  const [view, setView] = useState<CalcView | null>(null);
  useEffect(() => void buildCalcView(source, tables, rowNames).then(setView), [source, tables, rowNames]);
  return <div style={{ maxWidth: 760 }}>{view && <CalcTableView view={view} autoSelect={false} />}</div>;
}

export const Zt: StoryObj = { name: "定数・近似・表（ZT）", render: () => <Evaluated source={ZT_SOURCE} tables={ZT_TABLES} /> };

const POWDERS: TableColumnsIndex = { 秤量表: { "質量 (g)": { values: [3.56, 1.44] }, "モル質量 (g/mol)": { values: [197.34, 79.87] } } };
const POWDER_NAMES: TableRowNamesIndex = { 秤量表: ["BaCO3", "TiO2"] };
export const RowNames: StoryObj = {
  name: "行に名前のある表",
  render: () => <Evaluated source={'n = col("秤量表","質量 (g)") * 1 g / (col("秤量表","モル質量 (g/mol)") * 1 g/mol) to mmol  # 物質量'} tables={POWDERS} rowNames={POWDER_NAMES} />,
};

const DOUGH: TableColumnsIndex = { Dough: { "Flour (g)": { values: [500, 500, 500, 480] }, "Water (g)": { values: [325, 350, null, 360] } } };
const NO_NOTES = ['t1_E = col("Dough","Water (g)") / col("Dough","Flour (g)") * 100', 't1_F = col("Dough","Water (g)") + col("Dough","Flour (g)")', "mean(t1_E)", "bad = nope + 1"].join("\n");
export const NoLabels: StoryObj = { name: "注釈なし・空欄・エラー行", render: () => <Evaluated source={NO_NOTES} tables={DOUGH} /> };
