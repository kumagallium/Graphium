// 計算ブロックの「数式」の見せ方の試作（部品だけ。ブロックにはまだ組み込んでいない）
// 実際の計算エンジンで評価する。行を押すと、その行の式の文字を書き直せる

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState } from "react";
import { evaluateSource, type CalcLineResult } from "./engine";
import { loadMathJs } from "./mathjs-loader";
import { formulaLines, type FormulaLine, type FormulaMath } from "./formula-tex";
import { CalcFormulaView } from "./calc-formula-view";
import { ZT_SOURCE, ZT_TABLES } from "./table-view.fixture";
import type { TableColumnsIndex } from "../../features/table-meta/types";

type Args = { greek: boolean; editable: boolean };

const meta: Meta<Args> = {
  title: "Blocks/CalcFormulaView",
  parameters: { layout: "padded" },
  args: { greek: true, editable: true },
  argTypes: {
    greek: { name: "ギリシャ文字にする（kappa → κ）", control: "boolean" },
    editable: { name: "行を押して書き直す", control: "boolean" },
  },
};
export default meta;

function Evaluated({ initial, tables, greek, editable }: Args & { initial: string; tables?: TableColumnsIndex }) {
  const [source, setSource] = useState(initial);
  const [state, setState] = useState<{ lines: FormulaLine[]; results: CalcLineResult[] } | null>(null);
  useEffect(() => {
    let stale = false;
    void Promise.all([loadMathJs(), evaluateSource(source, tables)]).then(([math, outcome]) => {
      if (!stale) setState({ lines: formulaLines(math as unknown as FormulaMath, source, { greek }), results: outcome.lines });
    });
    return () => {
      stale = true;
    };
  }, [source, tables, greek]);
  if (!state) return null;
  const setLine = (index: number, text: string) => setSource((s) => s.split("\n").map((l, i) => (i === index ? text : l)).join("\n"));
  return (
    <CalcFormulaView
      lines={state.lines}
      source={source}
      results={state.results}
      onChangeLine={editable ? setLine : undefined}
      onAddLine={editable ? () => setSource((s) => `${s}\n`) : undefined}
      addLabel="式を書き足す"
    />
  );
}

// 値は説明用に作ったもの（実測ではない）
const FUNCTIONS_TABLES: TableColumnsIndex = {
  LF: { T: { values: [298, 373, 473, 573, 673] }, alpha: { values: [0.0412, 0.0366, 0.0322, 0.0297, 0.0288] } },
  ZEM: { T: { values: [323, 423, 523, 623, 700] }, S: { values: [1.21e-4, 1.42e-4, 1.57e-4, 1.66e-4, 1.72e-4] }, rho: { values: [2.05e-5, 2.31e-5, 2.58e-5, 2.83e-5, 3.02e-5] } },
};
const FUNCTIONS_SOURCE = [
  "D = 4.209  # 密度 g/cm³",
  "Cp = 0.45  # 比熱 J/(g·K)",
  "C = D * Cp  # 体積熱容量 J/(cm³·K)",
  'fit = polyfit(col("LF","T"), col("LF","alpha"), 4)  # 熱拡散率 cm²/s',
  "kappa(T) = polyval(fit, T) * C * 100  # 熱伝導率 W/(m·K)",
  "kappa(312.49)",
  "ZT(T, S, rho) = S^2 * T / (rho * kappa(T))  # 性能指数",
  "ZT_312 = ZT(312.49, 1.21e-4, 2.05e-5)",
  'S_mean = mean(col("ZEM","S"))  # 平均ゼーベック係数 V/K',
  'corr(col("ZEM","T"), col("ZEM","rho"))',
].join("\n");

export const Functions: StoryObj<Args> = {
  name: "定数・関数・近似（単位なし）",
  render: (args) => (
    <div style={{ maxWidth: 760 }}>
      <Evaluated {...args} initial={FUNCTIONS_SOURCE} tables={FUNCTIONS_TABLES} />
    </div>
  ),
};

export const Units: StoryObj<Args> = {
  name: "単位つき・見出しの行・表の列（ZT）",
  render: (args) => (
    <div style={{ maxWidth: 760 }}>
      <Evaluated {...args} initial={ZT_SOURCE} tables={ZT_TABLES} />
    </div>
  ),
};

const ROUGH = ["m = 5 g  # 質量", "n = m / (197.34 g/mol) to mmol  # 物質量", "t = 25 ℃", "bad = nope + 1", "x = (1 +", "y = sqrt(3^2 + 4^2) / 2"].join("\n");
export const Rough: StoryObj<Args> = {
  name: "エラー・読めない式",
  render: (args) => (
    <div style={{ maxWidth: 760 }}>
      <Evaluated {...args} initial={ROUGH} />
    </div>
  ),
};

// ノートの本文の中に置いた姿（本文の幅・前後の段落との並び）
export const InNote: StoryObj<Args> = {
  name: "ノートの中に置いた姿",
  render: (args) => (
    <div style={{ maxWidth: 720, margin: "0 auto", fontSize: 16, lineHeight: 1.7, color: "var(--color-foreground)" }}>
      <h2 style={{ fontSize: 24, fontWeight: 600, margin: "0 0 8px" }}>ZT の計算</h2>
      <p style={{ margin: "0 0 16px" }}>Laser Flash の熱拡散率を近似して、ZEM-1 の温度で読み直してから ZT を出す。</p>
      <div style={{ border: "1px solid var(--color-border)", borderRadius: 8, padding: "12px 16px", background: "var(--color-card)" }}>
        <Evaluated {...args} initial={ZT_SOURCE} tables={ZT_TABLES} />
      </div>
      <p style={{ margin: "16px 0 0" }}>700 K で ZT が最大になった。次は組成を変えて同じ計算を回す。</p>
    </div>
  ),
};
