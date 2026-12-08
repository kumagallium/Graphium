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

import { evaluateSource, type CalcLineResult } from "../../../blocks/calc/engine";
import { buildTableIndex, collectTableColumns, collectTableRowNames } from "../../../blocks/calc/table-scope";
import { computeTableDisplayNames } from "../../table-meta/auto-name";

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
  return raw.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
}

/** 式として受け付けるか。だめなら理由（AI 向けの英語） */
export function checkCalcSource(source: string): string | null {
  if (source.trim() === "") return "source is empty.";
  if (source.length > MAX_CALC_CHARS) return `source is too long (at most ${MAX_CALC_CHARS} characters).`;
  if (source.split("\n").length > MAX_CALC_LINES) return `source has too many lines (at most ${MAX_CALC_LINES}).`;
  return null;
}

/** 名前を整える（制御文字を除き、1 行・上限まで） */
export function cleanCalcName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_CALC_NAME);
}

/** 文書の表の表示名（計算ブロックが col("名前", …) で引く名前と同じ規則） */
export function calcTableNames(blocks: any[], captions: Record<string, string>): Map<string, string> {
  return computeTableDisplayNames(blocks, (id) => captions[id] ?? "");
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

export type CalcTrial = {
  lines: CalcLineResult[];
  /** エラーの行（1 始まりの行番号と、その行の式・理由） */
  errors: { line: number; text: string; reason: string }[];
};

/** 今の文書の表で式を一度評価する */
export async function trialEvaluateCalc(source: string, blocks: any[], captions: Record<string, string>): Promise<CalcTrial> {
  const names = calcTableNames(blocks, captions);
  const tables = buildTableIndex(collectTableColumns(blocks, names));
  const rowNames = collectTableRowNames(blocks, names);
  const { lines } = await evaluateSource(source, tables, undefined, rowNames);
  const srcLines = source.split("\n");
  const errors = lines
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.kind === "error")
    .map(({ r, i }) => ({ line: i + 1, text: (srcLines[i] ?? "").slice(0, 200), reason: (r.text ?? "error").slice(0, 300) }));
  return { lines, errors };
}

/** AI に返す評価の要約（行ごとの結果を短く。長い配列は先頭だけ） */
export function describeCalcTrial(source: string, trial: CalcTrial): string {
  const srcLines = source.split("\n");
  const out: string[] = [];
  trial.lines.forEach((r, i) => {
    if (r.kind !== "value" && r.kind !== "error") return;
    const expr = (srcLines[i] ?? "").trim().slice(0, 120);
    const value = (r.text ?? "").replace(/\s+/g, " ").slice(0, 160);
    const mark = r.kind === "error" ? "ERROR" : "=";
    const warn = r.warn ? ` (warning: ${r.warn.slice(0, 120)})` : "";
    out.push(`  line ${i + 1}: ${expr}  ${mark} ${value}${warn}`);
  });
  return out.slice(0, MAX_CALC_LINES).join("\n");
}

/** 案の props を検証して、ブロックに入れる props にする。通らなければ null */
export function buildCalcProps(props: Record<string, unknown>): { source: string; results: string; name?: string } | null {
  if (typeof props.source !== "string") return null;
  const source = normalizeCalcSource(props.source);
  if (checkCalcSource(source) !== null) return null;
  const name = cleanCalcName(props.name);
  return { source, results: "", ...(name ? { name } : {}) };
}

/** 案が読む表の ID（信頼しない入力なので文字列だけを残す） */
export function calcPayloadRefs(props: Record<string, unknown>): string[] {
  return Array.isArray(props.tables) ? props.tables.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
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
