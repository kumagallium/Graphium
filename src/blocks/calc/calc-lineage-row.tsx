// 計算ブロックの下に出す「どこから読み、どこへ渡したか」の行
//
// 来歴（PROV）に出る計算の流れを、ブロックの中でそのまま見せる。
// Excel が好まれるのは、値の出どころがその場で見えるから。全体グラフまで開かなくても、
// ここで「表 → この計算 → 表・チャート・下の計算」が分かるようにする。
// データは provenance.ts の calcLineageOf（来歴の書き出しと同じ判定）。ここは描画だけ

import type { CSSProperties } from "react";
import { Calculator, ChartColumn, Table2 } from "lucide-react";
import { t } from "../../i18n";
import type { CalcLineage, CalcLineageItem } from "./provenance";

const ICON = { table: Table2, calc: Calculator, chart: ChartColumn } as const;

/** 相手の名前。見出しの無いチャートなどは ""（種別の文字だけを出す。「チャート チャート」と重ねない） */
function itemName(item: CalcLineageItem): string {
  if (item.name) return item.name;
  return item.kind === "calc" ? t("calc.lineage.unnamedCalc") : "";
}

function Chip({ item, onJump }: { item: CalcLineageItem; onJump?: (blockId: string) => void }) {
  const Icon = ICON[item.kind];
  const name = itemName(item);
  const missing = item.kind === "table" && !item.blockId;
  const body = (
    <>
      <Icon size={12} aria-hidden style={styles.icon} />
      <span style={styles.kind}>{t(`calc.lineage.${item.kind}`)}</span>
      {name && <span style={styles.name}>{name}</span>}
      {item.values.length > 0 && <span style={styles.values}>{item.values.join(", ")}</span>}
      {missing && <span style={styles.missing}>{t("calc.lineage.missingTable")}</span>}
    </>
  );
  if (!onJump || !item.blockId) return <span style={styles.chip}>{body}</span>;
  const id = item.blockId;
  return (
    <button
      type="button"
      style={{ ...styles.chip, ...styles.button }}
      aria-label={t("calc.lineage.jump", { name: name || t(`calc.lineage.${item.kind}`) })}
      onClick={() => onJump(id)}
    >
      {body}
    </button>
  );
}

export function CalcLineageRow({ lineage, onJump }: {
  lineage: CalcLineage;
  /** 押した相手のブロックへ移る。無ければ押せない表示 */
  onJump?: (blockId: string) => void;
}) {
  const { reads, passes } = lineage;
  // 読んだ物も渡した先も無いときは、行ごと出さない
  if (reads.length === 0 && passes.length === 0) return null;
  const line = (label: string, items: CalcLineageItem[]) =>
    items.length > 0 && (
      <div style={styles.line}>
        <span style={styles.label}>{label}</span>
        <span style={styles.chips}>
          {items.map((item, i) => <Chip key={`${item.kind}-${item.blockId ?? item.name}-${i}`} item={item} onJump={onJump} />)}
        </span>
      </div>
    );
  return (
    <div style={styles.root} role="group" aria-label={t("calc.lineage.label")} data-calc-lineage contentEditable={false}>
      {line(t("calc.lineage.reads"), reads)}
      {line(t("calc.lineage.passes"), passes)}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  root: { display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "var(--color-muted-foreground)" },
  line: { display: "flex", alignItems: "baseline", gap: 8 },
  label: { flex: "0 0 auto", minWidth: 64, fontSize: 11 },
  chips: { display: "flex", flexWrap: "wrap", gap: 6, minWidth: 0 },
  chip: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    padding: "2px 8px",
    borderRadius: 999,
    border: "1px solid var(--color-border)",
    background: "var(--color-card)",
    color: "var(--color-foreground)",
    fontSize: 12,
    lineHeight: 1.5,
    maxWidth: "100%",
    boxSizing: "border-box",
  },
  button: { cursor: "pointer", font: "inherit", fontSize: 12 },
  icon: { flex: "0 0 auto", color: "var(--color-muted-foreground)" },
  kind: { flex: "0 0 auto", fontSize: 11, color: "var(--color-muted-foreground)" },
  // 幅が足りないときは、変数より先に名前を縮める
  name: { flexShrink: 100, minWidth: "4em", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 220 },
  values: { minWidth: 0, overflowWrap: "anywhere", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11, color: "var(--color-muted-foreground)" },
  missing: { fontSize: 11, color: "var(--color-error)" },
};
