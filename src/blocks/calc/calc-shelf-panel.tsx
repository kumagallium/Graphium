// 計算ブロックの「定義の棚」の一覧（式の欄の見出しのボタンから開く）
//
// 上: 棚に置いてある定義。押すと、いまの式の欄へ写す
// 下: この計算のうち、棚に置けるもの（まるごと・1 行ずつ）。押すと棚に置く（同じ名前で中身が違えば置き換える）
// 写すだけで、つながりは持たない（shelf.ts の決まり）。ここは描画だけを持つ

import { useMemo, useState, type CSSProperties } from "react";
import { Check, Trash2 } from "lucide-react";
import { t } from "../../i18n";
import { renderMath } from "../../features/math/render-katex";
import { CALC_DEFINITION_LINE_MAX, definitionLabel, filterDefinitions, formulaCount, type CalcDefinition, type CalcDefinitionDraft, type Placeable } from "./shelf";

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";

/** 絞り込みの欄を出し始める件数 */
const FILTER_FROM = 7;
/** 一度に並べる件数。これより多いときは、絞り込んで探す */
const SHOWN_MAX = 40;
/** 数式の見た目にする HTML の大きさの上限（文字数）。これより大きいものは元の文字で見せる */
const FORMULA_HTML_MAX = 20_000;

export type CalcShelfPanelProps = {
  definitions: CalcDefinition[];
  /** この計算をまるごと置くときの形。"unnamed" は、ブロックに名前を付ければ置ける。null はまるごとでは置けない */
  block: Placeable | "unnamed" | null;
  /** この計算の式のうち、1 行ずつ棚に置けるもの */
  placeable: Placeable[];
  /** 式の 1 行を数式の見た目（TeX）にする。作れなければ null（元の文字で見せる） */
  texOf: (line: string) => string | null;
  /** 棚の定義を式の欄へ写す */
  onCopy: (def: CalcDefinition) => void;
  /** この計算の式を棚に置く（置き換える） */
  onPlace: (def: CalcDefinitionDraft) => void;
  onDelete: (name: string) => void;
  /** 直前の保存・削除が失敗した */
  failed?: boolean;
};

/** 注釈を除いた式 */
function withoutComment(line: string): string {
  // 文字列の外の最初の # から後ろが注釈（chain.ts の trailingComment と同じ読み方）
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#") return line.slice(0, i).trim();
  }
  return line;
}

export function Formula({ line, texOf }: { line: string; texOf: (line: string) => string | null }) {
  const html = useMemo(() => {
    // まるごとの中の行には長さの決まりが無い。長い式は組み立てに時間がかかるので、文字で見せる
    const tex = line.length <= CALC_DEFINITION_LINE_MAX ? texOf(line) : null;
    const rendered = tex ? renderMath(tex, false).html : null;
    // 記号を何百も重ねた式は、1 行でも巨大な HTML になる。並べると一覧が固まるので、文字で見せる
    return rendered && rendered.length <= FORMULA_HTML_MAX ? rendered : null;
  }, [line, texOf]);
  if (!html) return <code style={{ fontFamily: mono, fontSize: 12 }}>{withoutComment(line)}</code>;
  return <span style={{ fontSize: 14 }} dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * 1 件の中身: 左に名前、右に式（計算ブロックの「左に説明、右に式」と同じ並び）。
 * 名前は、1 行の式なら説明（無ければ式が作る名前）、まるごとなら計算の名前。まるごとの式は行の数だけ見せる
 */
function Entry({ def, texOf, note }: { def: Pick<CalcDefinition, "kind" | "name" | "source">; texOf: (line: string) => string | null; note?: string }) {
  const isBlock = def.kind === "block";
  return (
    <>
      <span style={{ ...styles.name, fontWeight: isBlock ? 600 : undefined }}>{isBlock ? def.name : definitionLabel(def) || def.name}</span>
      {isBlock ? (
        <span style={styles.count}>
          {t("calc.shelf.lines", { n: String(formulaCount(def)) })}
          {note && ` · ${note}`}
        </span>
      ) : (
        <span style={styles.formula}><Formula line={def.source} texOf={texOf} /></span>
      )}
    </>
  );
}

export function CalcShelfPanel({ definitions, block, placeable, texOf, onCopy, onPlace, onDelete, failed = false }: CalcShelfPanelProps) {
  const [query, setQuery] = useState("");
  // 外す前に 1 回確かめる（押し間違いで消さない）
  const [armed, setArmed] = useState<string | null>(null);
  const matched = useMemo(() => filterDefinitions(definitions, query), [definitions, query]);
  const shown = matched.slice(0, SHOWN_MAX);

  return (
    <>
      <div style={styles.scroll}>
        <div style={styles.group}>
          <div style={styles.groupLabel}>{t("calc.shelf.title")}</div>
          {definitions.length >= FILTER_FROM && (
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder={t("calc.shelf.filter")}
              aria-label={t("calc.shelf.filter")}
              style={styles.filter}
            />
          )}
          {definitions.length === 0 && <div style={styles.empty}>{t("calc.shelf.empty")}</div>}
          {definitions.length > 0 && shown.length === 0 && <div style={styles.empty}>{t("calc.shelf.noMatch")}</div>}
          {matched.length > shown.length && (
            <div style={styles.empty}>{t("calc.shelf.more", { n: String(matched.length - shown.length) })}</div>
          )}
          {shown.map((def) => (
            <div key={def.name} data-calc-shelf-row style={styles.row} onMouseLeave={() => setArmed((cur) => (cur === def.name ? null : cur))}>
              <button
                type="button"
                data-test="calc-shelf-copy"
                // まるごとの 1 件は、中身の式を先に確かめられるように添える
                data-tooltip={def.kind === "block" ? undefined : t("calc.shelf.copyHint")}
                title={def.kind === "block" ? def.source : undefined}
                onClick={() => onCopy(def)}
                style={styles.rowMain}
              >
                <Entry def={def} texOf={texOf} />
              </button>
              {armed === def.name ? (
                <button type="button" data-test="calc-shelf-delete-confirm" onClick={() => { setArmed(null); onDelete(def.name); }} style={styles.danger}>
                  {t("calc.shelf.removeConfirm")}
                </button>
              ) : (
                <button
                  type="button"
                  data-test="calc-shelf-delete"
                  aria-label={t("calc.shelf.remove", { name: def.name })}
                  data-tooltip={t("calc.shelf.remove", { name: def.name })}
                  onClick={() => setArmed(def.name)}
                  style={styles.iconBtn}
                >
                  <Trash2 size={12} strokeWidth={2} />
                </button>
              )}
            </div>
          ))}
        </div>
        {(placeable.length > 0 || block !== null) && (
          <div style={{ ...styles.group, ...styles.groupNext }}>
            <div style={styles.groupLabel}>{t("calc.shelf.fromHere")}</div>
            {block === "unnamed" && <div style={styles.empty}>{t("calc.shelf.nameFirst")}</div>}
            {[...(block !== null && block !== "unnamed" ? [block] : []), ...placeable].map((p) => (
              <div key={`${p.kind}:${p.name}`} style={styles.row}>
                <span style={{ ...styles.rowMain, cursor: "default" }}>
                  <Entry def={p} texOf={texOf} note={p.kind === "block" ? t("calc.shelf.whole") : undefined} />
                </span>
                {p.state === "same" ? (
                  <span style={styles.placed} aria-label={t("calc.shelf.placed")} data-tooltip={t("calc.shelf.placed")}>
                    <Check size={12} strokeWidth={2.4} />
                  </span>
                ) : (
                  <button
                    type="button"
                    data-test={p.kind === "block" ? "calc-shelf-place-block" : "calc-shelf-place"}
                    data-tooltip={p.state === "differs" ? t("calc.shelf.replaceHint") : undefined}
                    onClick={() => onPlace({ kind: p.kind, name: p.name, source: p.source })}
                    style={styles.action}
                  >
                    {t(p.state === "differs" ? "calc.shelf.replace" : "calc.shelf.place")}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <div style={styles.footer}>
        {failed ? <span style={{ color: "var(--color-error)" }}>{t("calc.shelf.failed")}</span> : t("calc.shelf.note")}
      </div>
    </>
  );
}

const styles: Record<string, CSSProperties> = {
  scroll: { overflowY: "auto", padding: 4 },
  group: { display: "flex", flexDirection: "column", padding: "4px 0" },
  groupNext: { borderTop: "1px solid var(--color-border-subtle)", marginTop: 4, paddingTop: 8 },
  groupLabel: { padding: "2px 8px 4px", fontSize: 11, color: "var(--color-muted-foreground)" },
  filter: {
    margin: "0 8px 6px",
    padding: "4px 8px",
    fontSize: 12,
    border: "1px solid var(--color-border)",
    borderRadius: 4,
    background: "var(--color-background)",
    color: "var(--color-foreground)",
    outline: "none",
  },
  empty: { padding: "4px 8px 8px", fontSize: 12, lineHeight: 1.6, color: "var(--color-muted-foreground)" },
  row: { display: "flex", alignItems: "center", gap: 4, paddingRight: 4, borderRadius: 4 },
  rowMain: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    columnGap: 12,
    border: "none",
    borderRadius: 4,
    padding: "4px 8px",
    background: "transparent",
    color: "var(--color-foreground)",
    cursor: "pointer",
    textAlign: "left",
  },
  // 名前の列は幅をそろえ、長い名前は折り返す。長い式は、式の列の中で横に送る
  name: { flex: "0 0 112px", minWidth: 0, fontSize: 12, lineHeight: 1.4, overflowWrap: "anywhere" },
  formula: { flex: 1, minWidth: 0, overflowX: "auto", overflowY: "hidden", whiteSpace: "nowrap", padding: "2px 0" },
  count: { flex: 1, minWidth: 0, fontSize: 11, color: "var(--color-muted-foreground)" },
  iconBtn: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 20,
    height: 20,
    padding: 0,
    border: "none",
    borderRadius: 4,
    background: "transparent",
    color: "var(--color-text-tertiary)",
    cursor: "pointer",
    flexShrink: 0,
  },
  danger: {
    flexShrink: 0,
    padding: "2px 8px",
    fontSize: 11,
    border: "1px solid var(--color-error)",
    borderRadius: 4,
    background: "transparent",
    color: "var(--color-error)",
    cursor: "pointer",
  },
  action: {
    flexShrink: 0,
    padding: "2px 8px",
    fontSize: 11,
    border: "1px solid var(--color-border)",
    borderRadius: 4,
    background: "transparent",
    color: "var(--color-primary)",
    cursor: "pointer",
  },
  placed: { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 20, height: 20, flexShrink: 0, color: "var(--color-muted-foreground)" },
  footer: { padding: "6px 12px", borderTop: "1px solid var(--color-border-subtle)", fontSize: 11, color: "var(--color-text-tertiary)" },
};
