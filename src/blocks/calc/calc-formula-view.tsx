// 計算ブロックの「数式」の見せ方
//
// 式を、Word の数式の一覧のように並べる。左に呼び名（行の右の注釈）、中央に数式、右に答え。
// 保存する式の文字は変えない。行を押すと、式の欄（source-editor.tsx）がその行で開く。
// 式から TeX を作るのは formula-tex.ts。ここは描画だけを持つ

import { useMemo, type CSSProperties, type KeyboardEvent } from "react";
import { renderMath } from "../../features/math/render-katex";
import type { CalcLineResult } from "./engine";
import { prettyUnit } from "./calc-table-view";
import type { FormulaLine } from "./formula-tex";

const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";

const rowStyle: CSSProperties = {
  gridColumn: "1 / -1",
  display: "grid",
  gridTemplateColumns: "subgrid",
  alignItems: "start",
  borderRadius: 4,
};

const labelStyle: CSSProperties = {
  gridColumn: 1,
  textAlign: "right",
  fontSize: 12,
  lineHeight: 1.5,
  color: "var(--color-muted-foreground)",
  paddingTop: 5,
};

/**
 * 列の答え（`[323 K, 423 K, …]`）を、先頭の数行と行数にする。単位がそろっていれば 1 回だけ書く。
 * 列でなければ null
 */
export function columnAnswer(text: string): string | null {
  if (!text.startsWith("[") || !text.endsWith("]")) return null;
  const items = text.slice(1, -1).split(", ");
  const parts = items.map((item) => /^(-?[\d.]+(?:e[-+]?\d+)?)\s*(.*)$/.exec(item));
  const unit = parts[0]?.[2] ?? "";
  const shared = parts.every((p) => p !== null && p[2] === unit);
  const shown = (shared ? parts.map((p) => p![1]) : items).slice(0, 4);
  const head = `${shown.join(", ")}${items.length > shown.length ? ", …" : ""}`;
  return `${head}${shared && unit ? ` ${prettyUnit(unit)}` : ""}（${items.length}）`;
}

function Formula({ line }: { line: Extract<FormulaLine, { kind: "formula" }> }) {
  const html = useMemo(() => (line.tex ? renderMath(line.tex, false).html : null), [line.tex]);
  // 数式にできない式は、元の文字のまま見せる
  if (!html) return <code style={{ fontFamily: mono, fontSize: 13 }}>{line.raw}</code>;
  return <span style={{ fontSize: 15 }} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function CalcFormulaView({ lines, results, columnAnswers = true, onPickLine, onAdd, addLabel }: {
  lines: FormulaLine[];
  results: CalcLineResult[];
  /** 列になる行の値を、式の下に先頭だけ出す。すぐ下に結果の表を並べるときは false */
  columnAnswers?: boolean;
  /** 渡すと、行を押せる（その行を書き直す） */
  onPickLine?: (index: number) => void;
  /** 渡すと、末尾に「式を書き足す」を出す */
  onAdd?: () => void;
  addLabel?: string;
}) {
  const pickable = (i: number) =>
    onPickLine
      ? {
          role: "button",
          tabIndex: 0,
          "data-calc-line": "",
          onClick: () => onPickLine(i),
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            e.stopPropagation();
            onPickLine(i);
          },
        }
      : {};
  return (
    <div data-calc-math style={{ display: "grid", gridTemplateColumns: "fit-content(14em) minmax(8em, 1fr) fit-content(45%)", columnGap: 20, rowGap: 2 }}>
      {lines.map((line, i) => {
        if (line.kind === "blank") return <div key={i} style={{ gridColumn: "1 / -1", height: 8 }} />;
        if (line.kind === "note") {
          return (
            <div key={i} {...pickable(i)} style={rowStyle}>
              <div style={{ gridColumn: "2 / -1", fontSize: 13, fontWeight: 600, color: "var(--color-foreground)", padding: "6px 0 2px" }}>{line.text}</div>
            </div>
          );
        }
        const result = results[i];
        const isError = result?.kind === "error";
        // 数だけの行・関数の定義は、答えを並べない（同じ値が 2 つ並ぶ・答えを持たない）
        const value = result?.kind === "value" && !line.literal && !line.isFunction && result.text ? result.text : null;
        // 列は右に並べると式の幅を奪うので、式の下に先頭の数行だけを出す
        const column = value === null ? null : columnAnswer(value);
        const answer = value === null || column !== null ? null : prettyUnit(value);
        // 近似は数でなく説明（次数・当てはまり）なので、等号を付けず控えめに出す
        const isNumber = answer !== null && !/\bpolyfit\s*\(/.test(line.raw);
        return (
          <div key={i} {...pickable(i)} style={rowStyle}>
            <div style={labelStyle}>{line.label}</div>
            {/* 右に答えを置かない行は、式に右端まで使わせる */}
            <div style={{ gridColumn: answer === null ? "2 / -1" : 2, padding: "3px 0", minWidth: 0, overflowX: "auto", overflowY: "hidden" }}>
              <Formula line={line} />
              {columnAnswers && column !== null && (
                <div style={{ fontSize: 12, color: "var(--color-muted-foreground)", fontVariantNumeric: "tabular-nums" }}>{column}</div>
              )}
              {result?.warn && <div style={{ fontSize: 12, color: "var(--color-warning)" }}>{result.warn}</div>}
              {isError && <div style={{ fontSize: 12, color: "var(--color-error)" }}>{result.text}</div>}
            </div>
            {answer !== null && (
              <div
                title={result?.kind === "value" ? result.detail ?? result.text : undefined}
                style={{
                  gridColumn: 3,
                  textAlign: "right",
                  paddingTop: 4,
                  fontSize: isNumber ? 14 : 12,
                  fontWeight: isNumber ? 600 : 400,
                  color: isNumber ? "var(--color-foreground)" : "var(--color-muted-foreground)",
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                }}
              >
                {isNumber ? `= ${answer}` : answer}
              </div>
            )}
          </div>
        );
      })}
      {onAdd && (
        <button
          type="button"
          data-calc-ui
          onClick={onAdd}
          style={{ gridColumn: 2, justifySelf: "start", marginTop: 6, padding: 0, border: "none", background: "none", fontSize: 13, color: "var(--color-primary)", cursor: "pointer" }}
        >
          {addLabel}
        </button>
      )}
    </div>
  );
}
