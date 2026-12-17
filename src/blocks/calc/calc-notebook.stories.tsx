// 計算を 1 区切り 1 ブロックに分け、上のブロックの変数を下で使う形の試作
//
// 図（Mermaid）ブロックと同じく、ふだんは結果だけを見せ、「編集」で式と行ごとの値を並べる。
// 上を直すと下まで自動で計算し直す（実行ボタンは無く、順番で結果が変わることもない）

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Calculator } from "lucide-react";
import { t } from "../../i18n";
import { borrowedItems, buildCalcView, sliceView, type CalcView } from "./table-view";
import { CalcTableView } from "./calc-table-view";
import { displayResult } from "./result-display";
import { ZT_BLOCKS, ZT_TABLES } from "./table-view.fixture";

const meta: Meta = { title: "Blocks/CalcNotebook", parameters: { layout: "fullscreen" } };
export default meta;

type Cell = { name: string; source: string };

/** 上から順につないで評価する。各ブロックの行の範囲も返す */
function useCells(initial: Cell[]) {
  const [cells, setCells] = useState(initial);
  const [view, setView] = useState<CalcView | null>(null);
  const source = cells.map((c) => c.source).join("\n");
  useEffect(() => {
    let live = true;
    void buildCalcView(source, ZT_TABLES, undefined, { unitsFirst: true }).then((v) => live && setView(v));
    return () => {
      live = false;
    };
  }, [source]);
  const ranges = useMemo(() => {
    let at = 0;
    return cells.map((c) => {
      const from = at;
      at += c.source.split("\n").length;
      return { from, to: at };
    });
  }, [cells]);
  const setSource = (i: number, next: string) => setCells((cs) => cs.map((c, k) => (k === i ? { ...c, source: next } : c)));
  return { cells, ranges, view, setSource };
}

type Cells = ReturnType<typeof useCells>;

function CalcCell({ state, index, startEditing = false }: { state: Cells; index: number; startEditing?: boolean }) {
  const { cells, ranges, view, setSource } = state;
  const [editing, setEditing] = useState(startEditing);
  const ref = useRef<HTMLDivElement>(null);
  const cell = cells[index];
  const { from, to } = ranges[index];
  const part = view && sliceView(view, from, to);
  const borrowed = view ? borrowedItems(view, from, to) : [];
  const jump = (id: string) => {
    const line = Number(id.slice("line:".length));
    const owner = ranges.findIndex((r) => line >= r.from && line < r.to);
    const el = ref.current?.ownerDocument.querySelector<HTMLElement>(`[data-calc-cell="${owner}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.animate([{ boxShadow: "0 0 0 2px var(--color-primary)" }, { boxShadow: "0 0 0 2px transparent" }], { duration: 1400 });
  };
  return (
    <div ref={ref} data-calc-cell={index} style={s.frame}>
      <div style={s.head}>
        <Calculator size={14} strokeWidth={2} style={{ flexShrink: 0 }} />
        <span>{cell.name}</span>
        {borrowed.length > 0 && (
          <span style={s.borrowed}>
            {t("calc.view.borrowed")}:
            {borrowed.map((b) => (
              <button key={b.id} type="button" style={s.link} data-tooltip={b.label} onClick={() => jump(b.id)}>{b.name}</button>
            ))}
          </span>
        )}
        <button type="button" style={s.edit} aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {t(editing ? "calc.view.close" : "calc.view.edit")}
        </button>
      </div>
      {editing && (
        <div style={s.editor}>
          <textarea aria-label={t("calc.view.formula")} value={cell.source} onChange={(e) => setSource(index, e.target.value)} rows={cell.source.split("\n").length} wrap="off" spellCheck={false} style={s.source} />
          <div style={s.results}>
            {part?.lines.map((l, i) => (
              <div key={i} title={l.text} style={{ ...s.result, ...(l.kind === "error" ? { color: "var(--color-error)" } : {}) }}>
                {l.kind === "value" ? displayResult(l.text ?? "").text : l.kind === "error" ? t("calc.errorMark") : " "}
              </div>
            ))}
          </div>
        </div>
      )}
      {part && <CalcTableView view={part} whole={view!} autoSelect={false} />}
    </div>
  );
}

/** 温度と ZT のグラフ（実際のチャートブロックの代わりの、置き場所を見るための図） */
function ZtChart({ view }: { view: CalcView | null }) {
  const columns = view?.groups.flatMap((g) => g.columns) ?? [];
  const xs = columns.find((c) => c.name === "T")?.fullCells.map(Number) ?? [];
  const ys = columns.find((c) => c.name === "ZT")?.fullCells.map(Number) ?? [];
  if (xs.length === 0 || ys.length !== xs.length) return null;
  const top = Math.max(...ys) * 1.15;
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const px = (x: number) => 48 + ((x - x0) / (x1 - x0)) * 340;
  const py = (y: number) => 170 - (y / top) * 150;
  return (
    <svg viewBox="0 0 420 214" width={420} style={{ maxWidth: "100%" }} role="img" aria-label="温度と ZT のグラフ">
      <path d="M40 14V170H404" fill="none" stroke="var(--color-border)" />
      <polyline points={xs.map((x, i) => `${px(x)},${py(ys[i])}`).join(" ")} fill="none" stroke="var(--color-primary)" strokeWidth={2} />
      {xs.map((x, i) => (
        <g key={i} fontSize={11} fill="var(--color-muted-foreground)" textAnchor="middle">
          <circle cx={px(x)} cy={py(ys[i])} r={4} fill="var(--color-primary)" />
          <text x={px(x)} y={py(ys[i]) - 9}>{ys[i].toFixed(2)}</text>
          <text x={px(x)} y={186}>{x}</text>
        </g>
      ))}
      <text x={222} y={206} fontSize={12} textAnchor="middle" fill="var(--color-foreground)">温度 (K)</text>
      <text x={34} y={20} fontSize={12} textAnchor="end" fill="var(--color-foreground)">ZT</text>
    </svg>
  );
}

function SourceTable({ name }: { name: string }) {
  const columns = Object.entries(ZT_TABLES[name]);
  return (
    <div>
      <div style={{ fontSize: 13, marginBottom: 4 }}>{name}</div>
      <table style={{ borderCollapse: "collapse", fontSize: 14, background: "var(--color-card)" }}>
        <thead><tr>{columns.map(([c]) => <th key={c} style={{ ...s.cell, background: "var(--color-accent)" }}>{c}</th>)}</tr></thead>
        <tbody>{columns[0][1].values.map((_, r) => <tr key={r}>{columns.map(([c, d]) => <td key={c} style={s.cell}>{d.values[r]}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const P = ({ children }: { children: ReactNode }) => <p style={{ margin: 0, fontSize: 15, lineHeight: 1.7 }}>{children}</p>;

function Note({ editing }: { editing?: number }) {
  const state = useCells(ZT_BLOCKS);
  return (
    <div style={{ background: "var(--color-background)", color: "var(--color-foreground)", padding: "32px 24px", minHeight: "100vh" }}>
      <div style={{ maxWidth: 760, margin: "0 auto", display: "flex", flexDirection: "column", gap: 18 }}>
        <h1 style={{ fontSize: 26, fontWeight: 600, margin: 0 }}>試料 A の ZT を出す</h1>
        <CalcCell state={state} index={0} startEditing={editing === 0} />
        <P>熱拡散率は Laser Flash で測った。電気特性とは温度の点が違うので、2 次式で近似する。</P>
        <SourceTable name="Laser Flash" />
        <CalcCell state={state} index={1} startEditing={editing === 1} />
        <P>700 K は測定の範囲の外なので、その温度の値は参考にとどめる。</P>
        <SourceTable name="ZEM-1" />
        <CalcCell state={state} index={2} startEditing={editing === 2} />
        <ZtChart view={state.view} />
      </div>
    </div>
  );
}

export const Reading: StoryObj = { name: "ノートに並べた姿（表だけ）", render: () => <Note /> };
export const Editing: StoryObj = { name: "ZT のブロックで「編集」を開いた姿", render: () => <Note editing={2} /> };

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";
const line: CSSProperties = { fontFamily: mono, fontSize: 13, lineHeight: "22px" };
const s: Record<string, CSSProperties> = {
  frame: { border: "1px solid var(--color-border-subtle)", borderRadius: 8, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 10 },
  head: { display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--color-muted-foreground)" },
  borrowed: { display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginLeft: 8 },
  link: { border: "none", padding: 0, background: "transparent", color: "var(--color-primary)", fontFamily: mono, fontSize: 12, textDecoration: "underline", textUnderlineOffset: 2, cursor: "pointer" },
  edit: { marginLeft: "auto", flexShrink: 0, padding: "2px 10px", border: "1px solid var(--color-border)", borderRadius: 6, background: "var(--color-card)", color: "var(--color-foreground)", fontSize: 12, cursor: "pointer" },
  editor: { display: "flex", border: "1px solid var(--color-border)", borderRadius: 6, overflow: "hidden", background: "var(--color-card)" },
  source: { ...line, flex: 1, minWidth: 0, resize: "none", border: "none", outline: "none", padding: "6px 10px", whiteSpace: "pre", overflowX: "auto", background: "transparent", color: "var(--color-foreground)" },
  results: { width: "34%", padding: "6px 10px", background: "var(--color-muted)", borderLeft: "1px solid var(--color-border-subtle)" },
  result: { ...line, textAlign: "right", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--color-primary)" },
  cell: { border: "1px solid var(--color-border)", padding: "5px 12px", textAlign: "right" },
};
