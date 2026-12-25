// Excel の列ごとの式の規則（plan.ts）を、AI に頼らず計算ブロックの式に訳す（純粋な関数）
//
// 研究室のテンプレートの式は、たいてい四則演算と AVERAGE・PI・別シートの同じ行の参照だけで書ける。
// ここを機械的に訳せば、AI の強さに左右されない（弱いモデルは、計算をブロックに分ける・
// 行ごとの例外を条件式で書く、といった癖で最後までたどり着けないことが多かった）。
//
// 決め事:
// - ブック全体を 1 つの計算ブロックにする。変数はブロックをまたがないので、シートをまたぐ
//   計算（音速のシートが相対密度のシートの平均厚さを読む）も 1 つのブロックの中で変数を共有する
// - 列の値は Excel と同じく「単位の無い数」のまま扱う。Excel の式は単位の換算を数で埋め込んでいる
//   （*1000 は mm と cm の換算）ので、列に単位を付けると換算が二重になる
// - 訳せない式（ほかの行の参照・固定したセル・知らない関数・文字の演算）の列は訳さず、理由を返す。
//   その列は AI に頼む
// - 一部の行だけ違う式（例外）は、いちばん多い式で訳し、例外の行をコメントに残す。
//   Excel の値との照合で、その行は合わないと分かる
// - 変数名は mathjs が読める英数字にする（t1_H = 表 1 の H 列）。列名は式の右の注釈に書く。
//   結果の表の見出しは注釈を読むので（calc/table-view.ts）、変数名でなく Excel の列名で出る

import type { PlanSheet } from "./plan";
import { ownTable } from "../../lib/own-table";

export type TranslatedColumn = { sheet: string; column: string; letter: string; variable: string };
export type UntranslatedColumn = {
  sheet: string;
  column: string;
  letter: string;
  reason: string;
  /** 文字（名前・日付）の列。計算ではないので、訳せなくても困らない */
  text?: true;
};

export type Translation = {
  /** 計算ブロックの式（訳せた列がなければ ""） */
  source: string;
  /** 訳せた列（変数 → 表と列。照合と書き戻しに使う） */
  columns: TranslatedColumn[];
  /** 訳せなかった列 */
  untranslated: UntranslatedColumn[];
};

/** Excel の関数 → 計算ブロックの書き方（引数はそのまま並べる） */
const FUNCTIONS: Record<string, string> = ownTable({
  SQRT: "sqrt",
  ABS: "abs",
  EXP: "exp",
  LN: "log",
  LOG10: "log10",
  // Excel の LOG は既定で常用対数
  LOG: "log10",
});

type Token =
  | { kind: "num"; text: string }
  | { kind: "ref"; sheet?: string; col: string; row: string }
  | { kind: "range"; sheet?: string; from: string; to: string; row: string }
  | { kind: "func"; name: string }
  | { kind: "op"; text: string }
  | { kind: "bad"; text: string };

const REF_HEAD = /^(?:('(?:[^']|''){1,64}'|[^\s=+\-*/^&(),:;<>!"'{}[\]%]{1,64})!)?(\$?)([A-Z]{1,3})(\$?)(\{r[+-]?\d*\}|\d{1,7})/;

/** 規則の式（{r} 入り）を字句に分ける。分けられない文字は bad にする */
function tokenize(formula: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const s = formula;
  while (i < s.length) {
    const rest = s.slice(i);
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const num = rest.match(/^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/);
    // 数（列の文字の後ろの数字は参照なので、直前が英字のときは数として読まない）
    if (num && !/[A-Za-z$}]/.test(s[i - 1] ?? "")) {
      out.push({ kind: "num", text: num[0].replace("E", "e") });
      i += num[0].length;
      continue;
    }
    // 関数（名前の直後が「(」）。参照の直後に「(」が来ることはないので、LOG10( も関数として読む
    const fn = rest.match(/^([A-Z][A-Z0-9.]*)\(/);
    if (fn) {
      out.push({ kind: "func", name: fn[1] });
      i += fn[1].length;
      continue;
    }
    const ref = rest.match(REF_HEAD);
    if (ref) {
      const sheet = ref[1] ? (ref[1].startsWith("'") ? ref[1].slice(1, -1).replace(/''/g, "'") : ref[1]) : undefined;
      if (ref[2] === "$" || ref[4] === "$" || ref[5] !== "{r}") {
        out.push({ kind: "bad", text: ref[0] });
        i += ref[0].length;
        continue;
      }
      // 範囲（C{r}:G{r}）
      const after = s.slice(i + ref[0].length);
      const range = after.match(/^:(\$?)([A-Z]{1,3})(\$?)(\{r\})/);
      if (range && !range[1] && !range[3]) {
        out.push({ kind: "range", sheet, from: ref[3], to: range[2], row: "{r}" });
        i += ref[0].length + range[0].length;
        continue;
      }
      out.push({ kind: "ref", sheet, col: ref[3], row: "{r}" });
      i += ref[0].length;
      continue;
    }
    if ("+-*/^(),".includes(ch)) {
      out.push({ kind: "op", text: ch });
      i++;
      continue;
    }
    out.push({ kind: "bad", text: ch });
    i++;
  }
  return out;
}

const lettersToIndex = (l: string) => [...l].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0);

const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** コメント行に添える「例外の行」の文（ノートの言語で。既定は英語） */
export type ExceptionNote = (rows: string) => string;

const defaultExceptionNote: ExceptionNote = (rows) => `rows ${rows} used another formula in Excel`;

export function translateWorkbook(sheets: PlanSheet[], opts: { exceptionNote?: ExceptionNote } = {}): Translation {
  const exceptionNote = opts.exceptionNote ?? defaultExceptionNote;
  const sheetIndex = new Map(sheets.map((s, i) => [s.name, i]));
  const varOf = (si: number, letter: string) => `t${si + 1}_${letter}`;
  const columnOf = (si: number, letter: string) => sheets[si]?.columns.find((c) => c.letter === letter);

  type Item = { si: number; letter: string; expr: string; deps: string[]; comment: string };
  const items: Item[] = [];
  const untranslated: UntranslatedColumn[] = [];

  sheets.forEach((sheet, si) => {
    for (const c of sheet.columns) {
      if (!c.rule) continue;
      const fail = (reason: string, text?: true) =>
        untranslated.push({ sheet: sheet.name, column: c.name, letter: c.letter, reason, ...(text ? { text } : {}) });
      // 文字（試料名・日付）を持つ列、文字の列を写すだけの列は計算にしない（数として照らせず、計算する意味も無い）
      const tokens = tokenize(c.rule.formula);
      const copied = tokens.length === 1 && tokens[0].kind === "ref" ? tokens[0] : null;
      const copiedSheet = copied ? (copied.sheet === undefined ? si : sheetIndex.get(copied.sheet)) : undefined;
      const source = copiedSheet !== undefined && copied ? { si: copiedSheet, col: columnOf(copiedSheet, copied.col) } : null;
      if (isTextColumn(sheet, c) || (source?.col && isTextColumn(sheets[source.si], source.col))) {
        fail("holds text such as names or dates; left as it is", true);
        continue;
      }
      const bad = tokens.find((t): t is Extract<Token, { kind: "bad" }> => t.kind === "bad");
      if (bad) {
        fail(/\$|\{r[+-]|\d/.test(bad.text) ? `reads another row or a fixed cell (${bad.text})` : `uses ${JSON.stringify(bad.text)}`);
        continue;
      }
      const deps: string[] = [];
      let ok = true;
      let reason = "";
      // 参照を、入力の列なら col()、計算の列なら変数にする
      const refExpr = (sheetName: string | undefined, letter: string): string | null => {
        const target = sheetName === undefined ? si : sheetIndex.get(sheetName);
        if (target === undefined) {
          reason = `reads a sheet that was not imported (${sheetName})`;
          return null;
        }
        const col = columnOf(target, letter);
        if (!col) {
          reason = `reads column ${letter}${sheetName ? ` of ${sheetName}` : ""}, which has no heading or values`;
          return null;
        }
        if (col.rule) {
          const v = varOf(target, letter);
          deps.push(v);
          return v;
        }
        return `col(${q(sheets[target].name)}, ${q(col.name)})`;
      };
      const parts: string[] = [];
      for (let k = 0; k < tokens.length && ok; k++) {
        const t = tokens[k];
        if (t.kind === "num" || t.kind === "op") parts.push(t.text);
        else if (t.kind === "ref") {
          const e = refExpr(t.sheet, t.col);
          if (e === null) ok = false;
          else parts.push(e);
        } else if (t.kind === "range") {
          // 範囲は AVERAGE / SUM の引数としてだけ訳す（行の中の列の並び）
          const prev = tokens[k - 2];
          const fn = prev?.kind === "func" ? prev.name : "";
          if (fn !== "AVERAGE" && fn !== "SUM") {
            reason = `uses a range outside AVERAGE / SUM`;
            ok = false;
            break;
          }
          const a = lettersToIndex(t.from);
          const b = lettersToIndex(t.to);
          if (b < a || b - a > 60) {
            reason = "uses a range that is too wide";
            ok = false;
            break;
          }
          const list: string[] = [];
          for (let x = a; x <= b; x++) {
            const name = indexToLetters(x);
            const e = refExpr(t.sheet, name);
            if (e === null) {
              ok = false;
              break;
            }
            list.push(e);
          }
          if (ok) parts.push(list.join(", "));
        } else if (t.kind === "func") {
          if (t.name === "PI") {
            // PI() → pi（後ろの "()" を飛ばす）
            const isOp = (tk: Token | undefined, text: string) => tk?.kind === "op" && tk.text === text;
            if (isOp(tokens[k + 1], "(") && isOp(tokens[k + 2], ")")) k += 2;
            parts.push("pi");
          } else if (t.name === "AVERAGE") parts.push("rowmean");
          else if (t.name === "SUM") parts.push("rowsum");
          else if (t.name === "POWER") parts.push("pow");
          else if (FUNCTIONS[t.name]) parts.push(FUNCTIONS[t.name]);
          else {
            reason = `uses the Excel function ${t.name}`;
            ok = false;
          }
        }
      }
      if (!ok) {
        fail(reason || "could not translate");
        continue;
      }
      const exceptionRows = c.rule.exceptions.map((e) => e.row);
      // 例外の行があるときだけ、式の上に 1 行書く（列名は式の右に出る）
      const comment =
        exceptionRows.length > 0
          ? `# ${sheet.name} / ${headingOf(c)} — ${exceptionNote(`${exceptionRows.slice(0, 12).join(", ")}${exceptionRows.length > 12 ? ", …" : ""}`)}`
          : "";
      items.push({ si, letter: c.letter, expr: joinParts(parts), deps, comment });
    }
  });

  // 依存の順に並べる（読む変数を先に）。循環する列・訳せない列に頼る列は訳さない
  const byVar = new Map(items.map((it) => [varOf(it.si, it.letter), it]));
  const failedVars = new Set(untranslated.map((u) => varOf(sheetIndex.get(u.sheet) ?? -1, u.letter)));
  const ordered: Item[] = [];
  const state = new Map<string, "visiting" | "done" | "failed">();
  const visit = (v: string): boolean => {
    const st = state.get(v);
    if (st === "done") return true;
    if (st === "failed" || st === "visiting") return false;
    const it = byVar.get(v);
    if (!it) return false;
    state.set(v, "visiting");
    for (const d of it.deps) {
      if (failedVars.has(d) || !visit(d)) {
        state.set(v, "failed");
        const sheet = sheets[it.si];
        const col = columnOf(it.si, it.letter)!;
        if (!untranslated.some((u) => u.sheet === sheet.name && u.letter === it.letter)) {
          untranslated.push({ sheet: sheet.name, column: col.name, letter: it.letter, reason: `depends on a column that could not be translated (${d})` });
        }
        return false;
      }
    }
    state.set(v, "done");
    ordered.push(it);
    return true;
  };
  for (const v of byVar.keys()) visit(v);

  const lines: string[] = [];
  const columns: TranslatedColumn[] = [];
  // 別のシートに同じ名前の列があれば、見出しで見分けられるようシート名を付ける
  const headings = ordered.map((it) => headingOf(columnOf(it.si, it.letter)!));
  for (const it of ordered) {
    const v = varOf(it.si, it.letter);
    const col = columnOf(it.si, it.letter)!;
    const heading = headingOf(col);
    const shared = headings.filter((h) => h === heading).length > 1;
    if (it.comment) lines.push(it.comment);
    lines.push(`${v} = ${it.expr}  # ${shared ? `${sheets[it.si].name} / ` : ""}${heading}`);
    columns.push({ sheet: sheets[it.si].name, column: col.name, letter: it.letter, variable: v });
  }
  return { source: lines.join("\n"), columns, untranslated };
}

/** 列の見出し（単位つき）。注釈は 1 行なので、改行は空白にする */
function headingOf(column: PlanSheet["columns"][number]): string {
  return `${column.name}${column.unit ? ` (${column.unit})` : ""}`.replace(/\s+/g, " ").trim();
}

/** 列の値の多くが数でない（試料名・日付の文字）か */
function isTextColumn(sheet: PlanSheet, column: PlanSheet["columns"][number]): boolean {
  const index = sheet.columns.indexOf(column);
  const values = sheet.cells.map((row) => (row[index] ?? "").trim()).filter((v) => v !== "" && v !== "0");
  const numeric = values.filter((v) => /^[+-]?(\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(v)).length;
  return values.length > 0 && numeric < values.length / 2;
}

/** 字句を、読みやすい式の文字にする（演算子の前後に空白、括弧の内側と関数名の後ろには空けない） */
function joinParts(parts: string[]): string {
  return parts
    .join(" ")
    .replace(/\(\s+/g, "(")
    .replace(/(?<!\s)\s+\)/g, ")")
    .replace(/(?:(?<!\s)\s+)?,\s*/g, ", ")
    .replace(/\b(rowmean|rowsum|pow|sqrt|abs|exp|log|log10)\s+\(/g, "$1(")
    .replace(/\s+/g, " ")
    .trim();
}

function indexToLetters(index: number): string {
  let s = "";
  let n = index;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
