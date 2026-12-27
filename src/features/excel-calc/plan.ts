// 式つきで読んだ Excel のシートを、Graphium の表と「列ごとの式の規則」に分ける（純粋な関数）
//
// 研究室のテンプレートは、たいてい次の形をしている:
//   1〜2 行目: 見出し（結合セルの「測定厚さ」の下に 1〜5、単位の「(mm)」など）
//   3 行目から: 1 行 = 1 試料。入力の列と、同じ式を下へコピーした計算の列が並ぶ
// ここでは次を決める:
// - 見出しの行: 式が最初に現れる行より上。式が無ければ 1 行目と、その下に続く単位だけの行（(nm) など）
// - 列名: 見出しの段をつなぐ。結合セルは範囲全体に広げ、括弧だけの段（(mm)）は単位として分ける。
//   同じ名前の列は、単位か番号で分ける（col("表", "列") で区別できるように）
// - データの行: 1 列目（試料名など）に値があるか、入力（式でない値）が 2 つ以上ある行。
//   式だけの空のテンプレート行や、原子数のような定数だけを先に書いておいた行は落とす
// - 列ごとの式の規則: データの行の式を「同じ行」の形（{r}）にそろえ、いちばん多い形を規則に、
//   ほかを例外の行にする

import { indexToLetters, referencedSheets, toRowRelative } from "./formula-refs";
import type { WorkbookCell, WorkbookSheet } from "./workbook";

/** 1 つの表に入れる行の上限（研究室のテンプレートは小さい。大きな表はデータ表の取り込みで扱う） */
export const MAX_PLAN_ROWS = 2_000;
const MAX_HEADER_ROWS = 3;
/** 1 つの表の列数・セル数の上限（細工した疎なシートで、巨大な表を作らせない） */
export const MAX_PLAN_COLUMNS = 200;
export const MAX_PLAN_CELLS = 200_000;
/** 列名・セルの文字・AI に渡す規則の文の長さの上限 */
const MAX_NAME_CHARS = 120;
const MAX_CELL_CHARS = 2_000;
const MAX_RULES_CHARS = 40_000;

export type PlanColumn = {
  /** Excel の列の文字（A, B, …） */
  letter: string;
  /** Graphium の表の列名（シートの中で重ならない） */
  name: string;
  /** 見出しの括弧の段から読んだ単位（無ければ ""） */
  unit: string;
  /** データの行に式がある列 */
  rule?: PlanRule;
};

export type PlanRule = {
  /** いちばん多い式の形（{r} = 同じ行） */
  formula: string;
  /** その形の行数 */
  rows: number;
  /** 形の違う行（データの行の番号 1 始まり → 式の形） */
  exceptions: { row: number; formula: string }[];
};

export type PlanSheet = {
  name: string;
  columns: PlanColumn[];
  /** Excel の行番号（データの行） */
  excelRows: number[];
  /** 表のセルの文字（行 × 列。columns と同じ並び）。計算の列は Excel の計算済みの値 */
  cells: string[][];
  /** 式が読んでいるほかのシート */
  readsSheets: string[];
  /** 行の上限で切った */
  truncated?: boolean;
};

const isUnitPart = (s: string) => /^[([（［].*[)\]）］]$/.test(s) || s === "-";
// 閉じ側は空白の連なりの頭からだけ始める（長い空白で 2 乗になる）
const stripBrackets = (s: string) => s.replace(/^[([（［]\s*/, "").replace(/(?<!\s)\s*[)\]）］]$/, "");
// 見えない文字（制御・ゼロ幅・双方向の制御・タグ文字）は除く。Excel の中身はノートの本文になり、
// AI も読むので、見えない指示を紛れ込ませない
const INVISIBLE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]|[\u{E0000}-\u{E007F}]/gu;
const clean = (s: string, max = MAX_CELL_CHARS) => s.slice(0, max * 4).replace(INVISIBLE, " ").replace(/\s+/g, " ").trim().slice(0, max);

function cellAt(sheet: WorkbookSheet, row: number, col: number): WorkbookCell | undefined {
  return sheet.cells.get(row)?.get(col);
}

/**
 * 見出しの段の、結合セルの索引（"行:列" → 結合の左上）。見出しの段に掛かる結合だけを、
 * 列の上限の範囲で広げる（セルごとに全部の結合を探すと、結合と列の数の積の時間がかかる）
 */
function headerMergeIndex(sheet: WorkbookSheet, headerRows: number): Map<string, { row: number; col: number }> {
  const index = new Map<string, { row: number; col: number }>();
  for (const m of sheet.merges) {
    if (m.r1 > headerRows) continue;
    for (let r = m.r1; r <= Math.min(m.r2, headerRows); r++) {
      for (let c = m.c1; c <= Math.min(m.c2, m.c1 + MAX_PLAN_COLUMNS * 4); c++) index.set(`${r}:${c}`, { row: m.r1, col: m.c1 });
    }
  }
  return index;
}

/** 見出しのセルの文字。結合セルの中なら左上の文字 */
function headerText(sheet: WorkbookSheet, merges: Map<string, { row: number; col: number }>, row: number, col: number): string {
  const top = merges.get(`${row}:${col}`);
  const cell = top ? cellAt(sheet, top.row, top.col) : cellAt(sheet, row, col);
  // 縦に結合した見出し（A1:A2 の「試料名」）は、2 段目でも同じ文字を返す。呼び出し側で重ねない
  return clean(cell?.value ?? "", MAX_NAME_CHARS);
}

/** 見出しの行数: 式が最初に現れる行より上。式が無ければ 1 行目と、その下の単位だけの行 */
function headerRowCount(sheet: WorkbookSheet): number {
  let firstFormulaRow = Infinity;
  for (const [r, rowCells] of sheet.cells) {
    for (const cell of rowCells.values()) if (cell.formula && r < firstFormulaRow) firstFormulaRow = r;
  }
  let headerRows = Number.isFinite(firstFormulaRow) ? Math.min(Math.max(firstFormulaRow - 1, 1), MAX_HEADER_ROWS) : 1;
  if (!Number.isFinite(firstFormulaRow)) {
    // 式の無いシート: 1 行目の下に、単位だけの行が続けば見出しに含める
    while (headerRows < MAX_HEADER_ROWS) {
      const next = [...(sheet.cells.get(headerRows + 1)?.values() ?? [])].map((c) => clean(c.value)).filter(Boolean);
      if (next.length === 0 || !next.every(isUnitPart)) break;
      headerRows++;
    }
  }
  return headerRows;
}

/** データの行の候補（Excel の行番号）。1 列目に値があるか、入力が 2 つ以上ある行 */
function candidateRows(sheet: WorkbookSheet): number[] {
  const rows: number[] = [];
  for (let r = headerRowCount(sheet) + 1; r <= sheet.maxRow; r++) {
    const rowCells = sheet.cells.get(r);
    if (!rowCells) continue;
    const inputs = [...rowCells.values()].filter((c) => !c.formula && c.value.trim() !== "").length;
    const firstCol = Math.min(...rowCells.keys());
    const first = rowCells.get(firstCol);
    const named = firstCol === 1 && !!first && first.value.trim() !== "" && first.value.trim() !== "0" && !first.error;
    if (!named && inputs < 2) continue;
    rows.push(r);
  }
  return rows;
}

/** 式の中で読んでいるほかのシート（データの行に限らず、シートのすべての式から） */
function sheetsReadBy(sheet: WorkbookSheet): Set<string> {
  const out = new Set<string>();
  for (const rowCells of sheet.cells.values()) {
    for (const cell of rowCells.values()) if (cell.formula) for (const s of referencedSheets(cell.formula)) if (s !== sheet.name) out.add(s);
  }
  return out;
}

/**
 * ブック全体を計画にする。ほかのシートを「同じ行の位置」で読んでいるシートどうしは、
 * データの行を同じ Excel の行番号の集まり（和集合）にそろえる。Graphium の表も行の位置で
 * 読むので、シートごとに行を選ぶと、表どうしの行がずれて違う試料の値を読んでしまう
 */
export function planWorkbook(sheets: WorkbookSheet[], opts: { rowColumnName?: string } = {}): PlanSheet[] {
  const names = new Set(sheets.map((s) => s.name));
  const parent = new Map(sheets.map((s) => [s.name, s.name]));
  const find = (x: string): string => {
    let p = parent.get(x)!;
    while (p !== parent.get(p)) p = parent.get(p)!;
    return p;
  };
  for (const s of sheets) for (const t of sheetsReadBy(s)) if (names.has(t)) parent.set(find(s.name), find(t));
  const candidates = new Map(sheets.map((s) => [s.name, candidateRows(s)]));
  const groupRows = new Map<string, Set<number>>();
  for (const s of sheets) {
    const g = find(s.name);
    const set = groupRows.get(g) ?? new Set<number>();
    for (const r of candidates.get(s.name)!) set.add(r);
    groupRows.set(g, set);
  }
  const groupSize = new Map<string, number>();
  for (const s of sheets) groupSize.set(find(s.name), (groupSize.get(find(s.name)) ?? 0) + 1);
  return sheets.map((s) => {
    const plan = planSheet(s, [...groupRows.get(find(s.name))!].sort((a, b) => a - b));
    // 読み合うシートの表には、先頭に「Excel の行」の列を足す。表は末尾の空の行を「記入待ち」として
    // 読まないので、データがほかのシートにしか無い行が続くと、表ごとに行の数がずれて、列どうしの
    // 計算ができなくなる。行番号の列は空にならないので行の数がそろい、どの行から来たかも見える
    if ((groupSize.get(find(s.name)) ?? 0) > 1 && plan.excelRows.length > 0) {
      const name = opts.rowColumnName ?? "Excel row";
      plan.columns.unshift({ letter: "", name: plan.columns.some((c) => c.name === name) ? `${name} #` : name, unit: "" });
      plan.cells = plan.cells.map((row, i) => [String(plan.excelRows[i]), ...row]);
    }
    return plan;
  });
}

export function planSheet(sheet: WorkbookSheet, rows: number[] = candidateRows(sheet)): PlanSheet {
  const headerRows = headerRowCount(sheet);
  let truncated = rows.length > MAX_PLAN_ROWS;
  let excelRows = rows.slice(0, MAX_PLAN_ROWS);
  const merges = headerMergeIndex(sheet, headerRows);
  // データの行に中身のある列（列ごとに全部の行を見ると、列と行の数の積の時間がかかる）
  const usedCols = new Set<number>();
  for (const r of excelRows) {
    for (const [c, cell] of sheet.cells.get(r) ?? []) if (cell.formula || cell.value.trim() !== "") usedCols.add(c);
  }

  // 列: 見出しか、データの行に中身のある列だけ
  const raw: { col: number; name: string; unit: string }[] = [];
  for (let c = 1; c <= sheet.maxCol; c++) {
    const parts: string[] = [];
    let unit = "";
    if (raw.length >= MAX_PLAN_COLUMNS) {
      truncated = true;
      break;
    }
    for (let r = 1; r <= headerRows; r++) {
      const text = headerText(sheet, merges, r, c);
      if (!text || parts.includes(text)) continue;
      if (isUnitPart(text)) unit = stripBrackets(text);
      else parts.push(text);
    }
    const used = usedCols.has(c);
    if (parts.length === 0 && !unit && !used) continue;
    raw.push({ col: c, name: clean(parts.join(" "), MAX_NAME_CHARS) || indexToLetters(c), unit: clean(unit, MAX_NAME_CHARS) });
  }
  // 表のセル数の上限: 列が多ければ行を減らす
  const maxRows = Math.max(1, Math.floor(MAX_PLAN_CELLS / Math.max(1, raw.length)));
  if (excelRows.length > maxRows) {
    excelRows = excelRows.slice(0, maxRows);
    truncated = true;
  }
  // 同じ名前の列を分ける: 単位が違えば単位で、同じなら番号で
  const count = new Map<string, number>();
  for (const r of raw) count.set(r.name, (count.get(r.name) ?? 0) + 1);
  const taken = new Set<string>();
  const seen = new Map<string, number>();
  const named = raw.map((r) => {
    let name = r.name;
    if ((count.get(r.name) ?? 0) > 1) {
      const sameUnit = raw.filter((x) => x.name === r.name && x.unit === r.unit).length > 1;
      if (r.unit && !sameUnit) name = `${r.name} (${r.unit})`;
      else {
        const n = (seen.get(r.name) ?? 0) + 1;
        seen.set(r.name, n);
        name = `${r.name} ${n}`;
      }
    }
    while (taken.has(name)) name = `${name} ${indexToLetters(r.col)}`;
    taken.add(name);
    return { ...r, name };
  });

  const reads = new Set<string>();
  const columns: PlanColumn[] = named.map((r) => {
    const shapes = new Map<string, number[]>();
    excelRows.forEach((er, i) => {
      const f = cellAt(sheet, er, r.col)?.formula;
      if (!f) return;
      for (const s of referencedSheets(f)) if (s !== sheet.name) reads.add(s);
      const shape = toRowRelative(f, er);
      const list = shapes.get(shape);
      if (list) list.push(i + 1);
      else shapes.set(shape, [i + 1]);
    });
    const col: PlanColumn = { letter: indexToLetters(r.col), name: r.name, unit: r.unit };
    if (shapes.size > 0) {
      const sorted = [...shapes.entries()].sort((a, b) => b[1].length - a[1].length);
      const [formula, rows] = sorted[0];
      col.rule = {
        formula,
        rows: rows.length,
        exceptions: sorted.slice(1).flatMap(([f, rs]) => rs.map((row) => ({ row, formula: f }))).sort((a, b) => a.row - b.row),
      };
    }
    return col;
  });

  const cells = excelRows.map((er) => named.map((r) => {
    const cell = cellAt(sheet, er, r.col);
    return cell && !cell.error ? displayValue(cell.value) : "";
  }));
  return { name: clean(sheet.name, MAX_NAME_CHARS) || "Sheet", columns, excelRows, cells, readsSheets: [...reads], ...(truncated || sheet.truncated ? { truncated: true } : {}) };
}

/**
 * 表に書く値。Excel が保存した値の、浮動小数の端数（13.033999999999997）を 12 桁で丸める
 * （Excel の画面に出ていた数に近づける）。数でなければそのまま
 */
function displayValue(raw: string): string {
  const text = clean(raw);
  if (!/^[+-]?(\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text)) return text;
  const n = Number(text);
  if (!Number.isFinite(n)) return text;
  return String(Number(n.toPrecision(12)));
}

/** 式のあるシートがあるか（無ければ計算ブロックにするものが無い） */
export function hasFormulas(sheets: PlanSheet[]): boolean {
  return sheets.some((s) => s.columns.some((c) => c.rule));
}

/**
 * AI に渡す「列ごとの式の規則」の文。列の文字と列名の対応も書く
 * （式は Excel の列の文字で書かれているので、それを表の列名に読み替えられるように）
 */
export function describePlanForAi(sheets: PlanSheet[]): string {
  const out: string[] = [];
  for (const s of sheets) {
    if (s.columns.length === 0) continue;
    out.push(`[${s.name}]${s.readsSheets.length > 0 ? ` (reads ${s.readsSheets.map((x) => `"${x}"`).join(", ")} by row position)` : ""}`);
    for (const c of s.columns) {
      if (!c.letter) continue;
      const label = `${c.letter} "${c.name}"${c.unit ? ` (${c.unit})` : ""}`;
      if (!c.rule) {
        out.push(`  ${label}: input`);
        continue;
      }
      out.push(`  ${label} = ${c.rule.formula}`);
      // 例外の行は、同じ式ごとにまとめる（rows 1, 2, 3: …）
      const byFormula = new Map<string, number[]>();
      for (const e of c.rule.exceptions) byFormula.set(e.formula, [...(byFormula.get(e.formula) ?? []), e.row]);
      for (const [f, rows] of [...byFormula.entries()].slice(0, 10)) {
        const list = rows.length > 12 ? `${rows.slice(0, 12).join(", ")}, …` : rows.join(", ");
        out.push(`      but row${rows.length > 1 ? "s" : ""} ${list}: ${f}`);
      }
    }
  }
  const text = out.join("\n");
  return text.length > MAX_RULES_CHARS ? `${text.slice(0, MAX_RULES_CHARS)}\n…` : text;
}
