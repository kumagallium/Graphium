// 計算ブロックの「表」の見せ方（試作）のストーリー
// 実際の計算エンジンで評価する。式の側を書き換えると、表の側も変わる

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useState, type CSSProperties } from "react";
import { Calculator } from "lucide-react";
import { t } from "../../i18n";
import { buildCalcView, sliceView, splitSections, type CalcView } from "./table-view";
import { CalcTableView } from "./calc-table-view";
import { ZT_SOURCE, ZT_TABLES } from "./table-view.fixture";
import type { TableColumnsIndex } from "../../features/table-meta/types";

const meta: Meta = { title: "Blocks/CalcTableView", parameters: { layout: "padded" } };
export default meta;

function useCalcView(source: string, tables?: TableColumnsIndex): CalcView | null {
  const [view, setView] = useState<CalcView | null>(null);
  useEffect(() => {
    let live = true;
    void buildCalcView(source, tables).then((v) => live && setView(v));
    return () => {
      live = false;
    };
  }, [source, tables]);
  return view;
}

function SourceArea({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <textarea aria-label={t("calc.view.formula")} value={value} onChange={(e) => onChange(e.target.value)} rows={value.split("\n").length} wrap="off" spellCheck={false} style={s.source} />;
}

/** 式の下に、いつも表を出す。式を直すとすぐ下が変わる */
function StackedPrototype({ name, initial, tables }: { name: string; initial: string; tables?: TableColumnsIndex }) {
  const [source, setSource] = useState(initial);
  const view = useCalcView(source, tables);
  return (
    <div style={s.frame}>
      <div style={s.head}><Calculator size={14} strokeWidth={2} /><span>{name}</span></div>
      <SourceArea value={source} onChange={setSource} />
      {view && <CalcTableView view={view} />}
    </div>
  );
}

/** 空行で区切ったまとまりごとに「式 → できた値」を並べる（Jupyter 風）。変数は全体で共有する */
function CellsPrototype({ name, initial, tables }: { name: string; initial: string; tables?: TableColumnsIndex }) {
  const [cells, setCells] = useState(() => splitSections(initial).map((x) => x.text));
  const source = cells.join("\n\n");
  const view = useCalcView(source, tables);
  let from = 0;
  return (
    <div style={s.frame}>
      <div style={s.head}><Calculator size={14} strokeWidth={2} /><span>{name}</span></div>
      {cells.map((text, i) => {
        const start = from;
        const end = start + text.split("\n").length;
        from = end + 1;
        return (
          <div key={i} style={s.section}>
            <SourceArea value={text} onChange={(v) => setCells(cells.map((c, k) => (k === i ? v : c)))} />
            {view && <CalcTableView view={sliceView(view, start, end)} whole={view} />}
          </div>
        );
      })}
    </div>
  );
}

/** 計算ブロックの枠に「表・式」の切り替えを付けた姿。枠と切り替えは試作用で、保存はしない */
function CalcBlockPrototype({ name, initial, tables, start = "table" }: { name: string; initial: string; tables?: TableColumnsIndex; start?: "table" | "formula" }) {
  const [source, setSource] = useState(initial);
  const [mode, setMode] = useState(start);
  const view = useCalcView(source, tables);
  return (
    <div style={s.frame}>
      <div style={s.head}>
        <Calculator size={14} strokeWidth={2} />
        <span style={{ flex: 1 }}>{name}</span>
        <div role="group" aria-label={t("calc.view.switch")} style={s.switch}>
          {(["table", "formula"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} style={{ ...s.switchBtn, ...(mode === m ? s.switchOn : {}) }}>
              {t(`calc.view.${m}`)}
            </button>
          ))}
        </div>
      </div>
      {mode === "formula" ? (
        <SourceArea value={source} onChange={setSource} />
      ) : (
        view && <CalcTableView view={view} />
      )}
    </div>
  );
}

export const Zt: StoryObj = {
  name: "① 切り替え",
  render: () => (
    <div style={{ maxWidth: 760 }}>
      <CalcBlockPrototype name="ZT の計算" initial={ZT_SOURCE} tables={ZT_TABLES} />
    </div>
  ),
};

export const Stacked: StoryObj = {
  name: "② 式と表を上下に並べる",
  render: () => (
    <div style={{ maxWidth: 760 }}>
      <StackedPrototype name="ZT の計算" initial={ZT_SOURCE} tables={ZT_TABLES} />
    </div>
  ),
};

export const Cells: StoryObj = {
  name: "③ 区切りごとに式 → 表（Jupyter 風）",
  render: () => (
    <div style={{ maxWidth: 760 }}>
      <CellsPrototype name="ZT の計算" initial={ZT_SOURCE} tables={ZT_TABLES} />
    </div>
  ),
};

/** ノートの中に置いた姿。元の表 2 つと、計算ブロックの並び */
export const InNote: StoryObj = {
  name: "ノートの中に置いた姿",
  render: () => (
    <div style={{ background: "var(--color-background)", padding: "32px 0" }}>
      <div style={{ maxWidth: 760, margin: "0 auto", display: "flex", flexDirection: "column", gap: 16 }}>
        <h1 style={{ fontSize: 26, fontWeight: 600, margin: 0 }}>試料 A の ZT を出す</h1>
        <p style={{ margin: 0, lineHeight: 1.7 }}>熱拡散率は Laser Flash、電気特性は ZEM-1 で測った。温度の点が違うので、熱拡散率を近似して ZEM-1 の温度にそろえる。</p>
        {Object.entries(ZT_TABLES).map(([name, columns]) => (
          <div key={name}>
            <div style={{ fontSize: 13, marginBottom: 4 }}>{name}</div>
            <table style={{ borderCollapse: "collapse", fontSize: 14, background: "var(--color-card)" }}>
              <thead>
                <tr>{Object.keys(columns).map((c) => <th key={c} style={{ ...s.cell, background: "var(--color-accent)" }}>{c}</th>)}</tr>
              </thead>
              <tbody>
                {Object.values(columns)[0].values.map((_, r) => (
                  <tr key={r}>{Object.entries(columns).map(([c, d]) => <td key={c} style={s.cell}>{d.values[r]}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <CalcBlockPrototype name="ZT の計算" initial={ZT_SOURCE} tables={ZT_TABLES} />
      </div>
    </div>
  ),
};

const WEIGHING = ["target = 5 g  # 作る量", "BaCO3 = 197.34 g/mol", "TiO2 = 79.87 g/mol", "BaTiO3 = 233.19 g/mol", "mol = target / BaTiO3  # 物質量", "w1 = mol * BaCO3 to g  # BaCO3 の量", "w2 = mol * TiO2 to g  # TiO2 の量"].join("\n");

export const ScalarsOnly: StoryObj = {
  name: "列の無い計算（秤量）",
  render: () => (
    <div style={{ maxWidth: 760 }}>
      <CalcBlockPrototype name="秤量" initial={WEIGHING} />
    </div>
  ),
};

/** 注釈の無い、いままでの書き方のノート。空欄と読めない行も混ぜる */
export const ExistingStyle: StoryObj = {
  name: "いままでの書き方（注釈なし・空欄・エラー行）",
  render: () => (
    <div style={{ maxWidth: 760 }}>
      <CalcBlockPrototype
        name="Dough"
        initial={['t1_E = col("Dough","Water (g)") / col("Dough","Flour (g)") * 100', 't1_F = col("Dough","Water (g)") + col("Dough","Flour (g)")', "mean(t1_E)", "bad = nope + 1"].join("\n")}
        tables={{ Dough: { "Flour (g)": { values: [500, 500, 500, 480] }, "Water (g)": { values: [325, 350, null, 360] } } }}
      />
    </div>
  ),
};

export const Empty: StoryObj = { name: "空の状態", render: () => <CalcBlockPrototype name="計算" initial="" /> };

const s: Record<string, CSSProperties> = {
  frame: { border: "1px solid var(--color-border-subtle)", borderRadius: 8, padding: 12, display: "flex", flexDirection: "column", gap: 10 },
  head: { display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--color-muted-foreground)" },
  switch: { display: "inline-flex", border: "1px solid var(--color-border)", borderRadius: 6, overflow: "hidden" },
  switchBtn: { border: "none", padding: "2px 12px", fontSize: 12, background: "var(--color-card)", color: "var(--color-muted-foreground)", cursor: "pointer" },
  switchOn: { background: "var(--color-accent)", color: "var(--color-foreground)", fontWeight: 600 },
  source: { width: "100%", boxSizing: "border-box", resize: "none", whiteSpace: "pre", overflowX: "auto", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 13, lineHeight: 1.7, padding: 10, border: "1px solid var(--color-border)", borderRadius: 6, background: "var(--color-card)", color: "var(--color-foreground)" },
  section: { display: "flex", flexDirection: "column", gap: 10, paddingBottom: 12 },
  cell: { border: "1px solid var(--color-border)", padding: "5px 12px", textAlign: "right" },
};
