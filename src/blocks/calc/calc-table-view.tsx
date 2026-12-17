// 計算ブロックの「表」の見せ方
//
// 式から作った値を、定数・近似・行のそろう表に分けて見せる。列やセルを押すと、
// その値の式と、元になった値が分かる（Excel の「参照元のトレース」にあたる）。
// データの組み立ては table-view.ts。ここは描画と選択だけを持つ

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import { t } from "../../i18n";
import { setCalcTranslator } from "./engine";
import { VIEW_ROWS, type CalcView, type CalcViewFit, type CalcViewGroup, type CalcViewItem } from "./table-view";

// 近似の次数や範囲の文言を、画面の言語で出す（エンジンは i18n を読まない）
setCalcTranslator((key, params) => t(key as Parameters<typeof t>[0], params));

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";

const SUPERSCRIPT: Record<string, string> = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };

/** mathjs の単位表記を、論文や表の見出しの書き方に寄せる（uV / K → µV/K） */
export function prettyUnit(unit: string): string {
  return unit
    .replace(/\s*\/\s*/g, "/")
    .replace(/\^(-?\d+)/g, (_, d: string) => [...d].map((c) => SUPERSCRIPT[c]).join(""))
    .replace(/\bu(?=[A-Za-z])/g, "µ")
    .replace(/\bohm\b/g, "Ω")
    .replace(/\bdegC\b/g, "℃");
}

type Selection = { id: string; row: number | null };

function itemsOf(view: CalcView): Map<string, CalcViewItem> {
  const all: CalcViewItem[] = [...view.scalars, ...view.fits, ...view.groups.flatMap((g) => g.columns)];
  return new Map(all.map((i) => [i.id, i]));
}

export function CalcTableView({ view, whole = view, autoSelect = true, actionsOf }: {
  view: CalcView;
  /** view が一部だけのとき、元の値を引く全体 */
  whole?: CalcView;
  /** はじめから結果を選んで式を見せる。false なら、押すまで表だけを見せる */
  autoSelect?: boolean;
  /** 表ごとの見出しの右に置くもの */
  actionsOf?: (group: CalcViewGroup) => ReactNode;
}) {
  const items = useMemo(() => itemsOf(view), [view]);
  const lookup = useMemo(() => itemsOf(whole), [whole]);
  // はじめは最後の結果を選んでおく。押せば式が出ると、見ただけで分かるように
  const fallback = useMemo(() => {
    const columns = view.groups.flatMap((g) => g.columns);
    return [...columns].reverse().find((c) => c.role === "result")?.id ?? view.fits[view.fits.length - 1]?.id ?? [...items.keys()].pop();
  }, [view, items]);
  const [picked, setPicked] = useState<Selection | null>(null);
  const selection: Selection | null =
    picked && items.has(picked.id) ? picked : autoSelect && fallback ? { id: fallback, row: null } : null;
  const selected = selection ? items.get(selection.id) : undefined;
  const used = new Set(selected?.uses ?? []);
  /** 近似の図は、元になった測定点の表の横に置く。無ければ（係数の直書きなど）定数と並べる */
  const fitsOf = (columns: { id: string }[]) => view.fits.filter((f) => columns.some((c) => f.uses.includes(c.id)));
  const loose = view.fits.filter((f) => !view.groups.some((g) => fitsOf(g.columns).includes(f)));
  // 押すまで表だけの見せ方では、同じところをもう一度押すと表だけに戻る
  const pick = (id: string, row: number | null = null) =>
    setPicked(!autoSelect && picked?.id === id && picked.row === row ? null : { id, row });

  // 「式 1 行につき、見えるものが 1 つ」を守るため、入力の列もはじめから出す（勝手に畳むと、入力だけの
  // ブロックで表が消えて見える）。幅が足りないときは自分で畳める。どの行かが分かるよう、行の名前が
  // 無ければいちばん左の入力だけは残す。畳んだ列を選んだら開く
  const [closedInputs, setClosedInputs] = useState<ReadonlySet<string>>(new Set());
  const foldedOf = (g: CalcViewGroup) => {
    const computed = g.columns.some((c) => c.role !== "input");
    return g.columns.filter((c, i) => c.role === "input" && !(computed && i === 0 && !g.rowLabels));
  };
  const isOpen = (g: CalcViewGroup) => !closedInputs.has(g.id) || foldedOf(g).some((c) => c.id === selection?.id);
  const toggleInputs = (g: CalcViewGroup) => {
    const open = isOpen(g);
    if (open && foldedOf(g).some((c) => c.id === selection?.id)) setPicked(null);
    setClosedInputs((prev) => {
      const next = new Set(prev);
      if (open) next.add(g.id);
      else next.delete(g.id);
      return next;
    });
  };

  if (items.size === 0 && view.errors.length === 0) return <div style={styles.empty}>{t("calc.view.empty")}</div>;

  const tone = (id: string): CSSProperties =>
    id === selection?.id ? styles.selected : used.has(id) ? styles.used : {};

  const fitCard = (f: CalcViewFit) => (
    <button key={f.id} type="button" aria-pressed={f.id === selection?.id} onClick={() => pick(f.id)} style={{ ...styles.card, ...styles.fitCard, ...tone(f.id) }}>
      {/* 図になるのは polyfit の行だけ。なぜここだけ図なのかを、その場に書く */}
      <span style={styles.role}>{t("calc.view.fit")}</span>
      <span style={{ ...styles.heading, whiteSpace: "normal" }}>{f.label ?? f.name}</span>
      <FitPlot fit={f} />
      <span style={styles.value}>{f.text}</span>
    </button>
  );

  return (
    <div style={styles.root} contentEditable={false}>
      {view.errors.length > 0 && (
        <div style={styles.errors} role="alert">
          <div>{t("calc.view.errorLines", { n: String(view.errors.length) })}</div>
          {view.errors.map((e) => (
            <div key={e.line} style={styles.errorLine}>
              <code style={{ fontFamily: mono }}>{e.source}</code> — {e.message}
            </div>
          ))}
        </div>
      )}

      {(view.scalars.length > 0 || loose.length > 0) && (
        <div style={styles.cards}>
          {view.scalars.map((s) => (
            <button key={s.id} type="button" aria-pressed={s.id === selection?.id} onClick={() => pick(s.id)} style={{ ...styles.card, ...tone(s.id) }}>
              <span style={styles.caption}>{s.label ?? s.name}</span>
              <span style={styles.value}>
                {s.label ? `${s.name} = ` : ""}
                {prettyUnit(s.text)}
              </span>
            </button>
          ))}
          {loose.map(fitCard)}
        </div>
      )}

      {view.groups.map((g) => {
        const folded = foldedOf(g);
        const open = isOpen(g);
        const columns = open ? g.columns : g.columns.filter((c) => !folded.includes(c));
        return (
        <div key={g.id}>
          <div style={styles.groupName}>
            {g.tables.join(" + ")}
            {folded.length > 0 && (
              <button type="button" data-calc-ui aria-expanded={open} onClick={() => toggleInputs(g)} style={styles.fold}>
                {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                {t("calc.view.inputColumns", { n: String(folded.length) })}
              </button>
            )}
            {actionsOf?.(g)}
          </div>
          <div style={styles.groupBody}>
          {columns.length > 0 && (
          <div data-calc-table-scroll style={styles.scroller}>
            <table data-calc-table style={styles.table}>
              <thead>
                <tr>
                  {g.rowLabels && <td style={{ ...styles.th, left: 0, zIndex: 1 }} />}
                  {columns.map((c) => (
                    <th key={c.id} scope="col" style={{ ...styles.th, ...tone(c.id) }}>
                      <button type="button" aria-pressed={c.id === selection?.id} onClick={() => pick(c.id)} style={styles.thButton} data-tooltip={c.warn}>
                        <span style={{ ...styles.role, ...(c.role === "result" ? styles.roleResult : {}) }}>{t(`calc.view.${c.role}`)}</span>
                        <span style={styles.heading}>
                          {c.warn && <AlertTriangle size={12} color="var(--color-warning)" aria-label={t("calc.warnMark")} />}
                          {c.label ?? c.name}
                        </span>
                        <span style={styles.unit}>{prettyUnit(c.unit) || "\u00a0"}</span>
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: Math.min(g.rowCount, VIEW_ROWS) }, (_, r) => (
                  <tr key={r}>
                    {g.rowLabels && <th scope="row" style={styles.rowLabel}>{g.rowLabels[r]}</th>}
                    {columns.map((c) => {
                      const on = c.id === selection?.id && r === selection.row;
                      return (
                        <td key={c.id} title={c.fullCells[r]} onClick={() => pick(c.id, r)} style={{ ...styles.td, ...tone(c.id), ...(on ? styles.cellOn : {}) }}>
                          {c.cells[r]}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          {fitsOf(g.columns).map(fitCard)}
          </div>
          {columns.length > 0 && g.rowCount > VIEW_ROWS && <div style={styles.caption}>{t("calc.view.moreRows", { n: String(g.rowCount - VIEW_ROWS) })}</div>}
        </div>
        );
      })}

      {selected && <Detail item={selected} row={selection!.row} items={lookup} local={items} onPick={pick} />}
    </div>
  );
}

/** 選んだ値の式と、元になった値。セルを選んでいれば、その行の値を添える */
function Detail({ item, row, items, local, onPick }: { item: CalcViewItem; row: number | null; items: Map<string, CalcViewItem>; /** 押して選べる（この画面にある）値 */ local: Map<string, CalcViewItem>; onPick: (id: string, row: number | null) => void }) {
  const origin = item.kind === "fit" ? undefined : item.origin;
  const valueOf = (i: CalcViewItem): string => {
    if (i.kind === "scalar") return prettyUnit(i.text);
    if (i.kind === "fit" || row === null) return "";
    return [i.cells[row] ?? "", prettyUnit(i.unit)].filter(Boolean).join(" ");
  };
  // 行の違う表の列には、選んだ行の値が無い
  const sameRows = (i: CalcViewItem) => i.kind !== "column" || (item.kind === "column" && i.length === item.length);
  return (
    <div style={styles.detail} aria-live="polite">
      <div style={styles.formula}>
        {item.expression ? `${item.name} = ${item.expression}` : origin ? t("calc.view.origin", origin) : item.name}
        {item.kind === "column" && row !== null && <strong style={{ fontWeight: 600 }}>{`  →  ${valueOf(item)}`}</strong>}
      </div>
      {item.uses.length > 0 && (
        <div style={styles.uses}>
          <span style={styles.caption}>{t("calc.view.uses")}</span>
          {item.uses.map((id) => {
            const u = items.get(id);
            if (!u) return null;
            const value = sameRows(u) ? valueOf(u) : "";
            if (!local.has(id)) return <span key={id} style={{ ...styles.useChip, cursor: "default", background: "transparent" }}>{value ? `${u.name} = ${value}` : u.name}</span>;
            return (
              <button key={id} type="button" style={styles.useChip} onClick={() => onPick(id, u.kind === "column" && sameRows(u) ? row : null)} data-tooltip={u.label}>
                {value ? `${u.name} = ${value}` : u.name}
              </button>
            );
          })}
        </div>
      )}
      {item.kind === "fit" && <div style={styles.caption}>{t(item.readAt.length > 0 ? "calc.view.fitLegend" : "calc.view.fitLegendShort")}</div>}
      {item.warn && (
        <div style={styles.warn}>
          <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 3 }} />
          {item.warn}
        </div>
      )}
    </div>
  );
}

const W = 200;
const H = 64;
const PAD = 6;

/** 測定点・近似の線・読み直した位置の小さな図 */
function FitPlot({ fit }: { fit: CalcViewFit }) {
  const all = [...fit.points, ...fit.curve];
  if (all.length === 0) return null;
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const px = (x: number) => PAD + ((x - x0) / (x1 - x0 || 1)) * (W - PAD * 2);
  const py = (y: number) => H - PAD * 2 - ((y - y0) / (y1 - y0 || 1)) * (H - PAD * 3);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={t("calc.view.fitLegend")} style={{ display: "block" }}>
      <polyline points={fit.curve.map(([x, y]) => `${px(x)},${py(y)}`).join(" ")} fill="none" stroke="var(--color-primary)" strokeWidth={1.5} />
      {fit.points.map(([x, y], i) => (
        <circle key={i} cx={px(x)} cy={py(y)} r={2.5} fill="var(--color-card)" stroke="var(--color-foreground)" strokeWidth={1} />
      ))}
      {fit.readAt.map((x, i) => (
        <line key={i} x1={px(x)} x2={px(x)} y1={H - PAD} y2={H - 1} stroke={x < Math.min(...fit.points.map((p) => p[0])) || x > Math.max(...fit.points.map((p) => p[0])) ? "var(--color-warning)" : "var(--color-primary)"} strokeWidth={1.5} />
      ))}
    </svg>
  );
}

const styles: Record<string, CSSProperties> = {
  root: { display: "flex", flexDirection: "column", gap: 12, fontSize: 13, color: "var(--color-foreground)" },
  empty: { padding: "12px 4px", fontSize: 12, color: "var(--color-text-tertiary)" },
  errors: { fontSize: 12, color: "var(--color-error)" },
  errorLine: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  cards: { display: "flex", flexWrap: "wrap", gap: 6, alignItems: "stretch" },
  card: {
    display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 2, padding: "6px 10px", textAlign: "left", font: "inherit",
    border: "1px solid var(--color-border-subtle)", borderRadius: 6, background: "var(--color-card)", color: "inherit", cursor: "pointer",
  },
  fitCard: { width: 260 },
  caption: { fontSize: 11, color: "var(--color-muted-foreground)" },
  value: { fontVariantNumeric: "tabular-nums", fontSize: 12 },
  fold: {
    display: "inline-flex", alignItems: "center", gap: 2, padding: "1px 6px", border: "none", borderRadius: 4, background: "transparent",
    color: "inherit", font: "inherit", cursor: "pointer",
  },
  rowLabel: {
    position: "sticky", left: 0, padding: "5px 10px", textAlign: "left", fontWeight: 400, whiteSpace: "nowrap", background: "var(--color-accent)",
    borderBottom: "1px solid var(--color-border-subtle)", borderRight: "1px solid var(--color-border)",
  },
  groupName: { display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--color-muted-foreground)", marginBottom: 4 },
  groupBody: { display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" },
  // 幅は中身に合わせる。2 列の表を横いっぱいに伸ばすと、行を目で追えない
  scroller: { overflow: "auto", maxWidth: "100%", maxHeight: 360, border: "1px solid var(--color-border)", borderRadius: 6, background: "var(--color-card)" },
  table: { borderCollapse: "separate", borderSpacing: 0, margin: 0, width: "auto", tableLayout: "auto", overflow: "visible" },
  th: {
    position: "sticky", top: 0, padding: 0, verticalAlign: "bottom", background: "var(--color-accent)",
    borderBottom: "1px solid var(--color-border)", borderRight: "1px solid var(--color-border-subtle)",
  },
  thButton: {
    minWidth: 84,
    display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 1, width: "100%", padding: "6px 10px", border: "none",
    background: "transparent", color: "inherit", font: "inherit", textAlign: "right", cursor: "pointer",
  },
  role: { fontSize: 11, fontWeight: 400, color: "var(--color-muted-foreground)" },
  roleResult: { color: "var(--color-primary)", fontWeight: 600 },
  heading: { display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 600, fontSize: 12, whiteSpace: "nowrap" },
  unit: { fontSize: 11, fontWeight: 400, color: "var(--color-muted-foreground)", whiteSpace: "nowrap" },
  td: {
    padding: "5px 10px", textAlign: "right", fontVariantNumeric: "tabular-nums", cursor: "pointer", whiteSpace: "nowrap", height: 18,
    borderBottom: "1px solid var(--color-border-subtle)", borderRight: "1px solid var(--color-border-subtle)",
  },
  // 見出しは下の行が透けないよう、白と混ぜた塗りにする
  selected: { background: "color-mix(in oklab, var(--color-primary) 18%, var(--color-card))" },
  used: { background: "color-mix(in oklab, var(--color-primary) 7%, var(--color-card))" },
  cellOn: { boxShadow: "inset 0 0 0 2px var(--color-primary)" },
  detail: { display: "flex", flexDirection: "column", gap: 6, padding: "8px 10px", borderRadius: 6, background: "var(--color-muted)" },
  formula: { fontFamily: mono, fontSize: 12, whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  uses: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 },
  useChip: {
    padding: "1px 8px", borderRadius: 4, border: "1px solid var(--color-border)", background: "var(--color-card)", color: "inherit",
    fontFamily: mono, fontSize: 12, cursor: "pointer",
  },
  warn: { display: "flex", gap: 4, fontSize: 12, color: "var(--color-warning)" },
};
