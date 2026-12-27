// チャットの「計算ブロックの案」（propose_calc）の中身を作る・確かめる
//
// 表から数値を計算したい（熱拡散率 → 熱伝導率、多項式で近似して相手の温度点に揃える、ZT を出す）
// という依頼に、AI が自作の HTML ではなく計算ブロックで答えられるようにする。
// 計算ブロックなら、式がノートの表の列を名前で読み、表が変われば結果も追従し、来歴にも残る。
//
// 設計の決め事:
// - **案を出す前に、その場で一度評価する**。列名の打ち間違い・単位の次元違いは、AI に
//   エラーの行として返して直させる。利用者のカードに壊れた式を並べない
// - 評価に使う表の名前は、計算ブロックが実際に解決する名前と同じ規則（キャプション →
//   データ表の名前 → 文書順の自動名）で作る。AI に見せる名前と食い違うと、カードでは
//   通った式がノートでは「表が無い」になる
// - 案に残すのは式と名前だけ。評価結果はブロックが置かれた時点で計算し直す（その時の表で）
// - **試し評価は Web Worker で、時間を切って動かす**。式は利用者が承認する前に評価されるので、
//   巨大な配列を作る式（ノートに書かれた指示で AI が書かされることもある）で画面を固めない。
//   mathjs のインスタンスも別になり、画面の計算ブロックの状態に触れない

import { evaluateSource, headerUnitLines, type CalcLineResult, type HeaderUnitOptions } from "../../../blocks/calc/engine";
import type { TableColumnsIndex, TableRowNamesIndex } from "../../table-meta/types";
import { buildTableIndex, collectTableColumns, collectTableRowNames } from "../../../blocks/calc/table-scope";
import { CALC_UNITS_HEADER } from "../../../blocks/calc/header-unit";
import { isVariableName } from "../../../blocks/calc/familiar";
import { assignedVariableOf } from "../../../blocks/calc/writeback";
import { borrowedLines, collectCalcSources, sourcesAbove } from "../../../blocks/calc/chain";
import { computeTableDisplayNames } from "../../table-meta/auto-name";
import { parseNumeric } from "../../../blocks/chart/chart-data";
import { ownGet } from "../../../lib/own-table";

export const CALC_BLOCK_TYPE = "calc";

/** 式の上限（行数と文字数）。カードで読み切れる量に抑える */
export const MAX_CALC_LINES = 60;
export const MAX_CALC_CHARS = 6000;
export const MAX_CALC_NAME = 80;

export type CalcPayloadProps = {
  source: string;
  /** ブロックの名前（空なら付けない） */
  name?: string;
  /** 式が読む表のブロック ID（置き場所の照合だけに使う。ブロックには保存しない） */
  tables?: string[];
};

/** 改行を揃え、末尾の空行を落とす */
export function normalizeCalcSource(raw: string): string {
  // 末尾の空白は trimEnd で落とす（正規表現だと、長い空白の並びで長さの 2 乗の時間がかかる）
  return raw.replace(/\r\n?/g, "\n").trimEnd();
}

/** 式として受け付けるか。だめなら理由（AI 向けの英語） */
export function checkCalcSource(source: string): string | null {
  if (source.trim() === "") return "source is empty.";
  if (source.length > MAX_CALC_CHARS) return `source is too long (at most ${MAX_CALC_CHARS} characters).`;
  if (source.split("\n").length > MAX_CALC_LINES) return `source has too many lines (at most ${MAX_CALC_LINES}).`;
  return null;
}

/** 見えない文字（制御・ゼロ幅・双方向の制御・タグ文字）を空白にする。カードの見た目と中身をずらさせない */
export function stripInvisible(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]|[\u{E0000}-\u{E007F}]/gu, " ");
}

/** 名前を整える（見えない文字を除き、1 行・上限まで） */
export function cleanCalcName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return stripInvisible(raw).replace(/\s+/g, " ").trim().slice(0, MAX_CALC_NAME);
}

/** AI に返す文字列の 1 片（見えない文字を除き、1 行・上限まで） */
export function textForAi(s: string, max: number): string {
  return stripInvisible(s).replace(/\s+/g, " ").trim().slice(0, max);
}

/** 文書の表の表示名（計算ブロックが col("名前", …) で引く名前と同じ規則） */
export function calcTableNames(blocks: any[], captions: Record<string, string>): Map<string, string> {
  return computeTableDisplayNames(blocks, (id) => ownGet(captions, id) ?? "");
}

/** 式が読んでいる表のブロック ID（名前の付いた表のうち、式に出てくるもの） */
export function calcReadTableIds(source: string, names: Map<string, string>): string[] {
  // table["表"]["列"] / col("表", "列") / cell("表", "行", "列") の表名（writeback.ts の抽出と同じ書き方）
  const read = new Set<string>();
  for (const m of source.matchAll(/table\[\s*"([^"]+)"\s*\]/g)) read.add(m[1]);
  for (const m of source.matchAll(/\b(?:col(?:umn)?|cell)\(\s*"([^"]+)"/g)) read.add(m[1]);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const [id, name] of names) {
    // 同名は文書順で先の表（計算ブロックの読み取りと同じ規則）
    if (read.has(name) && !seen.has(name)) {
      seen.add(name);
      out.push(id);
    }
  }
  return out;
}

/** 式が、その表のその列を col("表", "列") / table["表"]["列"] で読んでいるか */
export function calcReadsColumn(source: string, table: string, column: string): boolean {
  // 文字列は "…" と '…' のどちらでも書ける（mathjs）。中の同じ引用符は \ を付けて書く
  for (const m of source.matchAll(/table\[\s*(["'])((?:\\.|(?!\1|\\).)+)\1\s*\]\s*\[\s*(["'])((?:\\.|(?!\3|\\).)+)\3\s*\]/g)) if (m[2] === table && m[4] === column) return true;
  for (const m of source.matchAll(/\bcol(?:umn)?\(\s*(["'])((?:\\.|(?!\1|\\).)+)\1\s*,\s*(["'])((?:\\.|(?!\3|\\).)+)\3/g)) if (m[2] === table && m[4] === column) return true;
  return false;
}

export type CalcTrial = {
  lines: CalcLineResult[];
  /** 頼んだ変数の、行ごとの値（表のセルに書ける文字）。照合に使う */
  exports: Record<string, string[]>;
  /** 評価に使った表の列（照合の相手。Excel の計算済みの値） */
  tables: TableColumnsIndex;
  /** エラーの行（1 始まりの行番号と、その行の式・理由） */
  errors: { line: number; text: string; reason: string }[];
};

/** 試し評価の打ち切り時間（Worker の起動と mathjs の読み込みも含む） */
export const CALC_TRIAL_TIMEOUT_MS = 8_000;

/** 式を評価する口。null は時間切れ・失敗 */
export type CalcTrialEvaluator = (
  source: string,
  tables: TableColumnsIndex,
  rowNames: TableRowNamesIndex,
  timeoutMs: number,
  exportNames?: string[],
  unitsFirst?: boolean,
  headerUnits?: boolean[],
  exportColumns?: HeaderUnitOptions["exportColumns"],
) => Promise<{ lines: CalcLineResult[]; exports: Record<string, string[]> } | null>;

/** 本番: Web Worker で評価し、時間切れなら terminate する。Worker の無い環境（テスト）はその場で評価する */
export const workerCalcEvaluator: CalcTrialEvaluator = (source, tables, rowNames, timeoutMs, exportNames = [], unitsFirst = false, headerUnits, exportColumns) => {
  if (typeof Worker === "undefined") {
    return evaluateSource(source, tables, exportNames, rowNames, undefined, undefined, unitsFirst, { ...headerUnitLines(headerUnits), exportColumns }).then((r) => ({ lines: r.lines, exports: r.exports }), () => null);
  }
  return new Promise((resolve) => {
    const worker = new Worker(new URL("./calc-trial.worker.ts", import.meta.url), { type: "module" });
    type Res = { lines: CalcLineResult[]; exports: Record<string, string[]> } | null;
    const done = (v: Res) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(v);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    worker.onmessage = (ev: MessageEvent<Res>) => done(ev.data && Array.isArray(ev.data.lines) ? ev.data : null);
    worker.onerror = () => done(null);
    worker.postMessage({ source, tables, rowNames, exportNames, unitsFirst, headerUnits, exportColumns });
  });
};

function unitsPropOf(blocks: any[], id: string): unknown {
  for (const b of blocks ?? []) {
    if (b?.id === id) return b.props?.units;
    const inside = Array.isArray(b?.children) ? unitsPropOf(b.children, id) : undefined;
    if (inside !== undefined) return inside;
  }
  return undefined;
}

/** 今の文書の表で式を一度評価する */
export async function trialEvaluateCalc(
  source: string,
  blocks: any[],
  captions: Record<string, string>,
  evaluate: CalcTrialEvaluator = workerCalcEvaluator,
  timeoutMs: number = CALC_TRIAL_TIMEOUT_MS,
  exportNames: string[] = [],
  /** 書き直す計算ブロックの ID。変数を受け渡すブロックなら、上から借りる行も付けて評価する */
  blockId?: string,
  /** 変数を照らす（書き戻す）列。見出しに単位があれば、本番の書き戻しと同じくその単位の数で比べる */
  exportColumns?: HeaderUnitOptions["exportColumns"],
): Promise<CalcTrial> {
  const names = calcTableNames(blocks, captions);
  const tables = buildTableIndex(collectTableColumns(blocks, names));
  const rowNames = collectTableRowNames(blocks, names);
  const above = blockId ? sourcesAbove(collectCalcSources(blocks), blockId) : null;
  const borrowed = above ? borrowedLines(above, source) : [];
  // 書き直すブロックの、表の見出しの単位の使い方。新しく足す計算は使わない（AI には、単位を掛けて付けるよう頼んでいる）
  const ownUnits = blockId ? unitsPropOf(blocks, blockId) === CALC_UNITS_HEADER : false;
  const headerUnits = [...borrowed.map((b) => b.headerUnits === true), ...source.split("\n").map(() => ownUnits)];
  const result = await evaluate([...borrowed.map((b) => b.line), source].join("\n"), tables, rowNames, timeoutMs, exportNames, above !== null, headerUnits, exportColumns);
  const lines = result?.lines.slice(borrowed.length);
  if (!lines) {
    return {
      lines: [],
      exports: {},
      tables,
      errors: [{ line: 0, text: "", reason: `the calculation did not finish within ${timeoutMs / 1000} seconds; avoid building very large arrays or matrices` }],
    };
  }
  const srcLines = source.split("\n");
  const errors = lines
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.kind === "error")
    .map(({ r, i }) => ({ line: i + 1, text: textForAi(srcLines[i] ?? "", 200), reason: textForAi(r.text ?? "error", 300) }));
  return { lines, exports: result?.exports ?? {}, tables, errors };
}

/** AI に返す評価の要約（行ごとの結果を短く。長い配列は先頭だけ） */
export function describeCalcTrial(source: string, trial: CalcTrial): string {
  const srcLines = source.split("\n");
  const out: string[] = [];
  trial.lines.forEach((r, i) => {
    if (r.kind !== "value" && r.kind !== "error") return;
    const expr = textForAi(srcLines[i] ?? "", 120);
    const value = textForAi(r.text ?? "", 160);
    const mark = r.kind === "error" ? "ERROR" : "=";
    const warn = r.warn ? ` (warning: ${textForAi(r.warn, 120)})` : "";
    out.push(`  line ${i + 1}: ${expr}  ${mark} ${value}${warn}`);
  });
  return out.slice(0, MAX_CALC_LINES).join("\n");
}

/** 案の props を検証して、ブロックに入れる props にする。通らなければ null */
/** 書き戻し先（変数 → 表のブロック ID と列）。案の props に持たせ、反映で計算ブロックの targets にする */
export type CalcWriteTo = { variable: string; tableBlockId: string; column: string; /** カードに出す表の名前（表示だけ） */ tableName?: string };

/** 照合の結果（カードに出す） */
export type CalcCheckSummary = {
  matched: number;
  total: number;
  /** 合わない行が「式では計算できない（入力が空）のに表には値がある」行だけだった列の数（書き戻さない） */
  uncomputable?: number;
  note?: string;
};

/**
 * 合わない行がすべて「式では計算できない（入力が空）のに、表には値がある」行の列か。
 * 手で書き込んだ値や、式を値で上書きした行で起きる。訳の誤りの証拠ではないので案は止めないが、
 * 書き戻すとその値が消えるので、この列は書き戻さない
 */
export function isUncomputableOnly(m: CalcColumnMismatch): boolean {
  return !m.reason && m.rows.length > 0 && m.rows.every((r) => r.calc === null && r.table !== null);
}

const VARIABLE_MAX = 64;

/** 案の writeTo を読む（信頼しない入力。blocks を渡すと、今の文書のふつうの表だけに絞る） */
export function readCalcWriteTo(props: Record<string, unknown>, blocks?: any[]): CalcWriteTo[] {
  if (!Array.isArray(props.writeTo)) return [];
  const tableIds = blocks ? tableBlockIdsOf(blocks, ["table"]) : null;
  const out: CalcWriteTo[] = [];
  const seen = new Set<string>();
  for (const raw of props.writeTo.slice(0, 60)) {
    const w = (raw ?? {}) as Record<string, unknown>;
    if (typeof w.variable !== "string" || w.variable.length > VARIABLE_MAX || !isVariableName(w.variable)) continue;
    if (typeof w.tableBlockId !== "string" || typeof w.column !== "string" || w.column.length > 200) continue;
    if (tableIds && !tableIds.has(w.tableBlockId)) continue;
    // 1 つの変数は 1 つの列にだけ書く（計算ブロックの targets が変数ごとに 1 つのため）
    if (seen.has(w.variable)) continue;
    seen.add(w.variable);
    const tableName = typeof w.tableName === "string" ? cleanCalcName(w.tableName) : "";
    out.push({ variable: w.variable, tableBlockId: w.tableBlockId, column: w.column, ...(tableName ? { tableName } : {}) });
  }
  return out;
}

export function readCalcCheck(props: Record<string, unknown>): CalcCheckSummary | null {
  const c = props.check as Record<string, unknown> | undefined;
  if (!c || typeof c.matched !== "number" || typeof c.total !== "number") return null;
  const note = typeof c.note === "string" ? textForAi(c.note, 300) : "";
  const uncomputable = typeof c.uncomputable === "number" ? Math.max(0, Math.floor(c.uncomputable)) : 0;
  return {
    matched: Math.max(0, Math.floor(c.matched)),
    total: Math.max(0, Math.floor(c.total)),
    ...(uncomputable ? { uncomputable } : {}),
    ...(note ? { note } : {}),
  };
}

function tableBlockIdsOf(blocks: any[], types: string[]): Set<string> {
  const ids = new Set<string>();
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if (types.includes(b?.type) && typeof b.id === "string") ids.add(b.id);
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  return ids;
}

export function buildCalcProps(
  props: Record<string, unknown>,
  blocks?: any[],
): { source: string; results: string; name?: string; targets?: string } | null {
  if (typeof props.source !== "string") return null;
  const source = normalizeCalcSource(props.source);
  if (checkCalcSource(source) !== null) return null;
  const name = cleanCalcName(props.name);
  // 書き戻し先は、式で代入している変数だけ
  const assigned = new Set(source.split("\n").map(assignedVariableOf).filter(Boolean) as string[]);
  const writeTo = readCalcWriteTo(props, blocks).filter((w) => assigned.has(w.variable));
  const targets = Object.fromEntries(writeTo.map((w) => [w.variable, { tableBlockId: w.tableBlockId, column: w.column }]));
  return { source, results: "", ...(name ? { name } : {}), ...(writeTo.length > 0 ? { targets: JSON.stringify(targets) } : {}) };
}

/**
 * 案が読む表の ID（信頼しない入力なので文字列だけを残す）。blocks を渡すと、今の文書に
 * ある表・データ表のブロックだけに絞る（保存された案の tables で、表でない場所を
 * 「表の直後」と偽って置き場所の照合を飛ばさせない）
 */
export function calcPayloadRefs(props: Record<string, unknown>, blocks?: any[]): string[] {
  const ids = Array.isArray(props.tables) ? props.tables.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
  if (!blocks) return ids;
  const tableIds = new Set<string>();
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      if ((b?.type === "table" || b?.type === "dataTable") && typeof b.id === "string") tableIds.add(b.id);
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  return ids.filter((id) => tableIds.has(id));
}

/** 既存の計算ブロックの書き直し（op: "calc"）の after。{ source, name? } の JSON */
export function serializeCalcRewrite(source: string, name?: string): string {
  return JSON.stringify(name !== undefined ? { source, name } : { source });
}

export function parseCalcRewrite(after: string | undefined): { source: string; name?: string } | null {
  if (typeof after !== "string") return null;
  let raw: unknown;
  try {
    raw = JSON.parse(after);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.source !== "string") return null;
  const source = normalizeCalcSource(r.source);
  if (checkCalcSource(source) !== null) return null;
  return { source, ...(typeof r.name === "string" ? { name: cleanCalcName(r.name) } : {}) };
}

// ── Excel の値との照合（propose_calc の columns） ─────────────────
// Excel から作ったノートの表には、Excel が計算して保存した値が入っている。AI が書いた式の
// 変数を、その列と行ごとに照らす。合えば、反映のときにその列へ書き戻す（計算ブロックの targets）。
// 弱いモデルは、もっともらしい訳し間違い（列の取り違え）をする。実物の照合でだけ見つかる

/** 照らす組: 変数と、同じ値を持つはずの表の列（表は計算ブロックが引く名前） */
export type CalcColumnCheck = { variable: string; table: string; column: string };

export type CalcColumnMismatch = CalcColumnCheck & {
  /** 合わなかった行（1 始まり）と、表の値・計算の値（読めなければ null） */
  rows: { row: number; table: number | null; calc: number | null }[];
  /** 行ごとに比べられなかった理由（変数が無い・長さが違う） */
  reason?: string;
};

/** 相対 1e-6 まで同じとみなす（表は 12 桁、計算の書き出しは 8 桁で丸めている） */
function sameNumber(a: number, b: number): boolean {
  if (a === b) return true;
  return Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b));
}

export function compareCalcColumns(trial: Pick<CalcTrial, "exports" | "tables">, checks: CalcColumnCheck[]): { matched: CalcColumnCheck[]; mismatches: CalcColumnMismatch[] } {
  const matched: CalcColumnCheck[] = [];
  const mismatches: CalcColumnMismatch[] = [];
  for (const c of checks) {
    const column = ownGet(ownGet(trial.tables, c.table), c.column)!;
    const values = ownGet(trial.exports, c.variable)!;
    if (!column) {
      mismatches.push({ ...c, rows: [], reason: "no such column" });
      continue;
    }
    if (!values) {
      mismatches.push({ ...c, rows: [], reason: "the variable has no values that can go in a table (not assigned, or not numbers)" });
      continue;
    }
    if (values.length !== column.values.length) {
      mismatches.push({ ...c, rows: [], reason: `the variable has ${values.length} values but the column has ${column.values.length} rows` });
      continue;
    }
    const rows: CalcColumnMismatch["rows"] = [];
    let compared = 0;
    column.values.forEach((want, i) => {
      // 表が空（Excel でも空・エラー）の行は比べない
      if (want === null || want === undefined || Number.isNaN(want)) return;
      compared++;
      const got = values[i] === "" ? null : parseNumeric(values[i]);
      if (got === null || !sameNumber(want, got)) rows.push({ row: i + 1, table: want, calc: got });
    });
    // 比べられた行が 1 つも無い列は「合った」にしない（どんな値でも通ってしまう）
    if (compared === 0) mismatches.push({ ...c, rows: [], reason: "the column has no values to compare with" });
    else if (rows.length === 0) matched.push(c);
    else mismatches.push({ ...c, rows });
  }
  return { matched, mismatches };
}

/** AI に返す、合わなかった列の説明 */
export function describeMismatches(mismatches: CalcColumnMismatch[]): string {
  const fmt = (n: number | null) => (n === null ? "(none)" : String(Number(n.toPrecision(8))));
  return mismatches
    .slice(0, 20)
    .map((m) => {
      const head = `  ${m.variable} → ${JSON.stringify(textForAi(m.table, 80))} / ${JSON.stringify(textForAi(m.column, 80))}`;
      if (m.reason) return `${head}: ${m.reason}`;
      const rows = m.rows.slice(0, 5).map((r) => `row ${r.row}: table ${fmt(r.table)}, calc ${fmt(r.calc)}`).join("; ");
      return `${head}: ${m.rows.length} row(s) differ — ${rows}${m.rows.length > 5 ? "; …" : ""}`;
    })
    .join("\n");
}
