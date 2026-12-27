// 計算ブロックの「表」の見せ方
//
// 式から作った値を、定数・近似・行のそろう表に分けて見せる。列やセルを押すと、
// その値の式と、元になった値が分かる（Excel の「参照元のトレース」にあたる）。
// データの組み立ては table-view.ts。ここは描画と選択だけを持つ

import { useMemo, useState, type CSSProperties } from "react";
import { AlertTriangle } from "lucide-react";
import { t } from "../../i18n";
import { setCalcTranslator } from "./engine";
import { VIEW_ROWS, type CalcView, type CalcViewFit, type CalcViewGroup, type CalcViewItem } from "./table-view";
import { ownTable } from "../../lib/own-table";

// 近似の次数や範囲の文言を、画面の言語で出す（エンジンは i18n を読まない）
setCalcTranslator((key, params) => t(key as Parameters<typeof t>[0], params));

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";

const SUPERSCRIPT: Record<string, string> = ownTable({ "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" });

/** mathjs の単位表記を、論文や表の見出しの書き方に寄せる（uV / K → µV/K） */
export function prettyUnit(unit: string): string {
  // `/` の前後の空白を詰める（正規表現だと、長い空白の並びで長さの 2 乗の時間がかかる）
  return unit
    .split("/")
    .map((part, i, all) => {
      const head = i > 0 ? part.trimStart() : part;
      return i < all.length - 1 ? head.trimEnd() : head;
    })
    .join("/")
    .replace(/\^(-?\d+)/g, (_, d: string) => [...d].map((c) => SUPERSCRIPT[c]).join(""))
    .replace(/\bu(?=[A-Za-z])/g, "µ")
    .replace(/(?<![A-Za-z])([mukMG]?)ohm\b/g, "$1Ω")
    .replace(/\bdegC\b/g, "℃");
}

type Selection = { id: string; row: number | null };

function itemsOf(view: CalcView): Map<string, CalcViewItem> {
  const all: CalcViewItem[] = [...view.scalars, ...view.fits, ...view.groups.flatMap((g) => g.columns)];
  return new Map(all.map((i) => [i.id, i]));
}

export function CalcTableView({ view, whole = view, autoSelect = true }: {
  view: CalcView;
  /** view が一部だけのとき、元の値を引く全体 */
  whole?: CalcView;
  /** はじめから結果を選んで式を見せる。false なら、押すまで表だけを見せる */
  autoSelect?: boolean;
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

      {view.groups.map((g) => (
        <div key={g.id}>
          <div style={styles.groupName}>
            {g.tables.join(" + ")}
          </div>
          <div style={styles.groupBody}>
          <div data-calc-table-scroll style={styles.scroller}>
            <table data-calc-table style={styles.table}>
              <thead>
                <tr>
                  {g.rowLabels && <td style={{ ...styles.th, left: 0, zIndex: 3 }} />}
                  {g.columns.map((c, i) => (
                    <th key={c.id} scope="col" style={{ ...styles.th, ...(i === 0 && !g.rowLabels ? { ...styles.pinned, zIndex: 3 } : {}), ...tone(c.id) }}>
                      <button type="button" aria-pressed={c.id === selection?.id} onClick={() => pick(c.id)} style={styles.thButton} data-tooltip={c.warn}>
                        <span style={{ ...styles.role, ...(c.role === "result" ? styles.roleResult : {}) }}>{t(`calc.view.${c.role}`)}</span>
                        <span style={{ ...styles.heading, ...styles.columnHeading }}>
                          {c.warn && <AlertTriangle size={12} color="var(--color-warning)" aria-label={t("calc.warnMark")} style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />}
                          {c.heading ?? c.label ?? c.name}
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
                    {g.columns.map((c, i) => {
                      const on = c.id === selection?.id && r === selection.row;
                      return (
                        <td key={c.id} title={c.fullCells[r]} onClick={() => pick(c.id, r)} style={{ ...styles.td, ...(i === 0 && !g.rowLabels ? { ...styles.pinned, background: "var(--color-background)" } : {}), ...tone(c.id), ...(on ? styles.cellOn : {}) }}>
                          {c.cells[r]}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {fitsOf(g.columns).map(fitCard)}
          </div>
          {g.rowCount > VIEW_ROWS && <div style={styles.caption}>{t("calc.view.moreRows", { n: String(g.rowCount - VIEW_ROWS) })}</div>}
        </div>
      ))}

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
    // data-calc-ui: 選んだ値の式は画面だけのもの。印刷には出さず、改ページの目安も組み直さない
    <div data-calc-ui style={styles.detail} aria-live="polite">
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
  rowLabel: {
    position: "sticky", left: 0, zIndex: 1, padding: "5px 10px", textAlign: "left", fontWeight: 400, whiteSpace: "nowrap", background: "var(--color-background)",
    borderBottom: "1px solid var(--table-grid, var(--color-border-subtle))", borderRight: "1px solid var(--table-grid, var(--color-border-subtle))",
  },
  groupName: { display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--color-muted-foreground)", marginBottom: 4 },
  groupBody: { display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start" },
  // 幅は中身に合わせる。2 列の表を横いっぱいに伸ばすと、行を目で追えない
  // エディタの CSS がどのセルにも position を付けるので、重なりの順（角 > 見出し > 左端の列 > 値）は自分で決める
  // 見た目はノートの表（app.css の「論文で一般的な形」）にそろえる: 上と下は太い線、見出しの下は細い線、
  // ほかは画面だけの薄い格子（--table-grid。印刷・PDF では消える）。塗りと角の丸みは付けない
  scroller: { isolation: "isolate", overflow: "auto", maxWidth: "100%", maxHeight: 360, borderTop: "2px solid var(--table-rule, var(--color-border))", borderBottom: "2px solid var(--table-rule, var(--color-border))", background: "var(--color-background)" },
  table: { borderCollapse: "separate", borderSpacing: 0, margin: 0, width: "max-content", tableLayout: "auto", overflow: "visible" },
  th: {
    position: "sticky", top: 0, zIndex: 2, padding: 0, verticalAlign: "bottom", background: "var(--color-background)",
    borderBottom: "1px solid var(--table-rule, var(--color-border))", borderRight: "1px solid var(--table-grid, var(--color-border-subtle))",
  },
  // 横に送っても、どの行かが分かるようにいちばん左の列を残す
  pinned: { position: "sticky", left: 0, zIndex: 1, borderRight: "1px solid var(--table-grid, var(--color-border-subtle))" },
  thButton: {
    minWidth: 84,
    display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 1, width: "100%", padding: "6px 10px", border: "none",
    background: "transparent", color: "inherit", font: "inherit", textAlign: "right", cursor: "pointer",
  },
  role: { fontSize: 11, fontWeight: 400, color: "var(--color-muted-foreground)" },
  roleResult: { color: "var(--color-primary)", fontWeight: 600 },
  heading: { display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 600, fontSize: 12, whiteSpace: "nowrap" },
  // 長い名前が列の幅を決めないよう、見出しだけ折り返す（値と単位は折らない。数が途中で切れると読み違える）
  columnHeading: { display: "block", whiteSpace: "normal", maxWidth: 112, lineHeight: 1.35, overflowWrap: "break-word", textWrap: "balance" } as CSSProperties,
  unit: { fontSize: 11, fontWeight: 400, color: "var(--color-muted-foreground)", whiteSpace: "nowrap" },
  td: {
    padding: "5px 10px", textAlign: "right", fontVariantNumeric: "tabular-nums", cursor: "pointer", whiteSpace: "nowrap", height: 18,
    borderBottom: "1px solid var(--table-grid, var(--color-border-subtle))", borderRight: "1px solid var(--table-grid, var(--color-border-subtle))",
  },
  // 見出しは下の行が透けないよう、白と混ぜた塗りにする
  selected: { background: "color-mix(in oklab, var(--color-primary) 18%, var(--color-background))" },
  used: { background: "color-mix(in oklab, var(--color-primary) 7%, var(--color-background))" },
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
