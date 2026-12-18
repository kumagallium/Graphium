// mcpApp ブロックの「入力の出どころ」: 欄の値を、同じノートのどの表のどの列から入れたか（純ロジック）
//
// 「表の列から」で埋めた欄について、表のブロックの id・列の見出し・列の位置・値のハッシュを残す。
// 表の中身はブロックに写さない（入力 input に値は入っているので、ここにはハッシュだけ）。
// 図を開いたときに、表の今の値のハッシュと比べて「描いたあとで表が変わった」を見分ける。
// 共有フォルダの他人のノートからも来うるので、読むときは形を検査し、合わないものは捨てる。

import type { TableData } from "../chart/chart-data";
import { sha256Hex } from "../../features/custom-blocks/html-block";
import { collectNoteTables, columnToLines, type NoteTable } from "./table-columns";

/** 1 つの欄の出どころ */
export type InputSource = {
  /** 道具の入力の項目名 */
  field: string;
  /** 表のブロックの id */
  block: string;
  /** 列の見出し（見出しで探し、見つからなければ位置で探す） */
  column: string;
  /** 列の位置（0 から） */
  col: number;
  /** 数として読んだか（columnToLines の numeric） */
  numeric: boolean;
  /** 欄に入れた値（行を改行でつないだもの）の SHA-256 */
  sha: string;
};

const VERSION = 1;
/** 1 つのブロックに残す出どころの数の上限（壊れた・巨大な値で重くしない） */
const MAX_SOURCES = 32;
const MAX_TEXT = 200;
const SHA_RE = /^[0-9a-f]{64}$/;

/** 列の行を、欄に入れる文字列にする（setup の欄と同じつなぎ方） */
export function linesToText(lines: string[]): string {
  return lines.join("\n");
}

/** 欄に入れた値の出どころを作る */
export async function makeInputSource(args: {
  field: string;
  block: string;
  column: string;
  col: number;
  numeric: boolean;
  text: string;
}): Promise<InputSource> {
  return { field: args.field, block: args.block, column: args.column, col: args.col, numeric: args.numeric, sha: await sha256Hex(args.text) };
}

function isSource(x: unknown): x is InputSource {
  if (!x || typeof x !== "object") return false;
  const s = x as Record<string, unknown>;
  return (
    typeof s.field === "string" &&
    s.field.length > 0 &&
    s.field.length <= MAX_TEXT &&
    typeof s.block === "string" &&
    s.block.length > 0 &&
    s.block.length <= MAX_TEXT &&
    typeof s.column === "string" &&
    s.column.length <= MAX_TEXT &&
    typeof s.col === "number" &&
    Number.isInteger(s.col) &&
    s.col >= 0 &&
    typeof s.numeric === "boolean" &&
    typeof s.sha === "string" &&
    SHA_RE.test(s.sha)
  );
}

/** props.inputSources（JSON 文字列）→ 出どころの一覧。読めない・形が合わないものは捨てる */
export function parseInputSources(raw: unknown): InputSource[] {
  if (typeof raw !== "string" || raw === "" || raw.length > 64 * 1024) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || (parsed as { v?: unknown }).v !== VERSION) return [];
  const list = (parsed as { sources?: unknown }).sources;
  if (!Array.isArray(list)) return [];
  const out: InputSource[] = [];
  const seen = new Set<string>();
  for (const x of list) {
    if (out.length >= MAX_SOURCES) break;
    if (!isSource(x) || seen.has(x.field)) continue;
    seen.add(x.field);
    out.push({ field: x.field, block: x.block, column: x.column, col: x.col, numeric: x.numeric, sha: x.sha });
  }
  return out;
}

/** 出どころの一覧 → props.inputSources。空なら "" */
export function stringifyInputSources(sources: InputSource[]): string {
  const list = sources.slice(0, MAX_SOURCES);
  return list.length === 0 ? "" : JSON.stringify({ v: VERSION, sources: list });
}

/** 列を見出しで探し、無ければ位置で探す（見出しが同じ列が複数あるときは、記録した位置に近いもの） */
export function findColumn(data: TableData, source: Pick<InputSource, "column" | "col">): number {
  if (source.column !== "") {
    const hits: number[] = [];
    data.headers.forEach((h, i) => {
      if (h === source.column) hits.push(i);
    });
    if (hits.length > 0) return hits.reduce((best, i) => (Math.abs(i - source.col) < Math.abs(best - source.col) ? i : best), hits[0]);
    return -1;
  }
  return source.col < data.headers.length ? source.col : -1;
}

/** 1 つの欄の、表との照合の結果 */
export type InputSourceStatus =
  | { field: string; state: "same"; table: NoteTable }
  /** 描いたあとで表の値が変わった。text は表の今の値（欄に入れる形） */
  | { field: string; state: "changed"; table: NoteTable; text: string }
  /** 表か列がノートに無い */
  | { field: string; state: "missing" }
  /** 表を読めなかった（データ表の素材が読めないなど） */
  | { field: string; state: "unreadable"; table: NoteTable }
  /** ブロックの入力の値が、記録したハッシュと合わない（記録を信用しない。出どころとして出さない） */
  | { field: string; state: "inputMismatch" };

/** 入力の値（配列）を、欄に入れた形の文字列にする。配列でなければ null */
export function inputValueText(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  return linesToText(value.map((x) => (typeof x === "string" ? x : String(x))));
}

/**
 * 出どころを、ノートの今の表と照らす。データ表で素材がまだ読めていないものは読み込む。
 * input（ブロックに残した入力）を渡すと、その欄の値が記録したハッシュと合うかも確かめる
 * （他人のノートで、表の列のハッシュと別の値を組み合わせて「同じ」と見せられないように）。
 * 同じ表・列・読み方は 1 回だけ読んでハッシュにする
 */
export async function checkInputSources(
  doc: any[] | null | undefined,
  sources: InputSource[],
  input?: Record<string, unknown> | null,
): Promise<InputSourceStatus[]> {
  if (sources.length === 0) return [];
  const tables = collectNoteTables(doc, new Set(sources.map((s) => s.block)));
  const loaded = new Map<string, Promise<TableData | null>>();
  const dataOf = (table: NoteTable): Promise<TableData | null> => {
    if (table.data) return Promise.resolve(table.data);
    if (!table.load) return Promise.resolve(null);
    let p = loaded.get(table.id);
    if (!p) {
      p = table.load().catch(() => null);
      loaded.set(table.id, p);
    }
    return p;
  };
  const columnHashes = new Map<string, Promise<{ text: string; sha: string }>>();
  const columnHash = (data: TableData, tableId: string, col: number, numeric: boolean) => {
    const key = `${tableId}\u0000${col}\u0000${numeric}`;
    let p = columnHashes.get(key);
    if (!p) {
      const text = linesToText(columnToLines(data, col, numeric));
      p = sha256Hex(text).then((sha) => ({ text, sha }));
      columnHashes.set(key, p);
    }
    return p;
  };
  return Promise.all(
    sources.map(async (s): Promise<InputSourceStatus> => {
      if (input) {
        const own = Object.prototype.hasOwnProperty.call(input, s.field) ? inputValueText(input[s.field]) : null;
        if (own === null || (await sha256Hex(own)) !== s.sha) return { field: s.field, state: "inputMismatch" };
      }
      const table = tables.find((x) => x.id === s.block);
      if (!table) return { field: s.field, state: "missing" };
      const data = await dataOf(table);
      if (!data) return { field: s.field, state: "unreadable", table };
      const col = findColumn(data, s);
      if (col < 0) return { field: s.field, state: "missing" };
      const { text, sha } = await columnHash(data, table.id, col, s.numeric);
      return sha === s.sha ? { field: s.field, state: "same", table } : { field: s.field, state: "changed", table, text };
    }),
  );
}
