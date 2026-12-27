// 計算ブロックの「表」の見せ方に渡すデータを、式から組み立てる（描画はしない）
//
// 式を並べただけでは、途中で何ができたのかが見えない。Excel のテンプレートを使う人は
// 「最終の値も途中の値も表で見える」ことを理由に選んでいた。そこで、同じ式から
//   - 列になる値  → 行のそろう表（入力・途中・結果を左から並べる）
//   - 1 つの値    → 定数
//   - 近似        → 測定点と曲線
// に分け、どの値がどれから作られたか（uses）も構文木から取り出す。式の書き方は変えない。
//
// 設計の決め事:
// - **行がそろう列だけを 1 つの表に並べる**。長さが同じでも、測った点が違う列を横に
//   並べると、同じ行の値だと読み違える。「どの表の行か」を式からたどって分ける
//   （polyval(近似, 温度) の行は、近似の元でなく温度の側の行）
// - 単位は見出しに 1 回だけ書き、セルは数だけにする
// - 行の右に書いた注釈（`k = … # 熱伝導率`）を、その値の呼び名に使う

import type { MathNode } from "mathjs";
import { AGGREGATES, evaluateSource, isBlankValue, type CalcLineResult, type CalcObservation, type CalcReferenceCheck, type EvaluateOutcome, type HeaderUnitOptions } from "./engine";
import { isPolyFit, type PolyFit } from "./fit";
import { roundForDisplay } from "./result-display";
import { trailingComment } from "./chain";
import { mergedUnits, nameWithoutUnit } from "./header-unit";
import type { TableColumnsIndex, TableRowNamesIndex } from "../../features/table-meta/types";
import { ownGet } from "../../lib/own-table";

type ItemBase = {
  id: string;
  /** 変数名。名前の無い行は式そのもの、式の中で直に読んだ列は列の名前 */
  name: string;
  /** 行の右の注釈（`# 熱伝導率`） */
  label?: string;
  /** 右辺の式。表の列をそのまま読んだだけなら無い */
  expression?: string;
  /** この値を作るのに使った値の id */
  uses: string[];
  /** 範囲外の近似などの注意 */
  warn?: string;
};

export type CalcViewColumn = ItemBase & {
  kind: "column";
  role: "input" | "intermediate" | "result";
  /** 見出しに出す名前。単位を別に出すので、名前に書かれた同じ単位は外してある。無ければ label・name */
  heading?: string;
  unit: string;
  /** 列の長さ（cells は VIEW_ROWS 行まで） */
  length: number;
  /** 行ごとの数。空欄は "" */
  cells: string[];
  /** 丸める前の数（title 用） */
  fullCells: string[];
  /** 全部の行の数（unit の単位）。使うときに作る */
  texts: () => string[];
  origin?: { table: string; column: string };
};

export type CalcViewScalar = ItemBase & {
  kind: "scalar";
  text: string;
  origin?: { table: string; column: string };
};

export type CalcViewFit = ItemBase & {
  kind: "fit";
  text: string;
  points: [number, number][];
  curve: [number, number][];
  /** polyval で読み直した x の位置 */
  readAt: number[];
  xUnit: string;
  yUnit: string;
};

export type CalcViewItem = CalcViewColumn | CalcViewScalar | CalcViewFit;

/** 行のそろった列のまとまり（画面の 1 つの表） */
export type CalcViewGroup = {
  id: string;
  /** 行の元になったノートの表の名前 */
  tables: string[];
  /** 行の名前（元の表の 1 列目）。並んでいる列のどれかと同じ中身なら付けない */
  rowLabels?: string[];
  rowCount: number;
  columns: CalcViewColumn[];
};

export type CalcView = {
  groups: CalcViewGroup[];
  scalars: CalcViewScalar[];
  fits: CalcViewFit[];
  errors: { line: number; source: string; message: string }[];
  /** 行ごとの結果（式の横に並べる見せ方で使う） */
  lines: CalcLineResult[];
  /** 表へ書き戻す値と、基準の行の照らし合わせ（evaluateSource の結果をそのまま渡す） */
  exports: EvaluateOutcome["exports"];
  referenceMismatches: EvaluateOutcome["referenceMismatches"];
  /** 表に組み立てられなかった。計算の結果（lines・exports）は使える */
  failed?: boolean;
};

// 列を受け取っても、行の並びを結果に残さない関数。中の列は行のそろいに数えない
const ROWLESS = new Set<string>([...AGGREGATES, "polyfit", "coeffs", "r2", "cell", "linspace"]);
const CURVE_POINTS = 60;
/** 列ごとに組み立てる行の上限（画面に描く行数）。大きな表でも、入力のたびの計算を重くしない */
export const VIEW_ROWS = 200;

/** 図に打つ点を、上限まで等間隔に間引く */
function sample<T>(list: T[]): T[] {
  if (list.length <= VIEW_ROWS) return list;
  return Array.from({ length: VIEW_ROWS }, (_, i) => list[Math.round((i * (list.length - 1)) / (VIEW_ROWS - 1))]);
}

// 行の右の注釈は来歴（PROV）の生成器も使うので、依存の軽い chain.ts に置いている
export { trailingComment };

/** 数として同じか、同じ文字か（298 と 298.0 を同じとみなす） */
function sameCell(a: string, b: string): boolean {
  return a === b || (a !== "" && b !== "" && Number(a) === Number(b));
}

/** 注釈を除いた式 */
function withoutComment(line: string): string {
  const comment = trailingComment(line);
  if (comment === undefined) return line.replace(/#\s*$/, "").trim();
  return line.slice(0, line.lastIndexOf(comment)).replace(/#\s*$/, "").trim();
}

type Read = { table: string; column: string; cell?: string };

const inputKey = (r: Read) => JSON.stringify([r.table, r.column, r.cell ?? null]);

/** col("表","列") / table["表"]["列"] / cell("表","行","列") なら、読んでいる場所 */
function readOf(node: any): Read | null {
  const text = (n: any): string | null => (n?.isConstantNode && typeof n.value === "string" ? n.value : null);
  if (node?.isFunctionNode) {
    const fn = node.fn?.name;
    const args = node.args.map(text);
    if ((fn === "col" || fn === "column") && args[0] !== null && args[1] !== null) return { table: args[0], column: args[1] };
    if (fn === "cell" && args.every((a: string | null) => a !== null) && args.length === 3) {
      return { table: args[0], cell: args[1], column: args[2] };
    }
  }
  if (node?.isAccessorNode && node.object?.isAccessorNode && node.object.object?.name === "table") {
    const table = text(node.object.index?.dimensions?.[0]);
    const column = text(node.index?.dimensions?.[0]);
    if (table !== null && column !== null) return { table, column };
  }
  return null;
}

function childrenOf(node: any): any[] {
  const out: any[] = [];
  node.forEach?.((c: any) => out.push(c));
  return out;
}

/**
 * 計算した列の桁をそろえる。値ごとに有効数字で丸めると小数点の位置がずれ、縦に
 * 見比べにくい。いちばん大きい値が有効数字 4 桁になる小数の桁数を、列全体で使う。
 * 大きさが 3 桁以上ばらつく列は、小さい値が 0 に潰れるので値ごとに丸める
 */
export function alignCells(numbers: number[], fullCells: string[]): string[] {
  const sizes = numbers.filter((n) => Number.isFinite(n) && n !== 0).map(Math.abs);
  const max = Math.max(...sizes);
  const min = Math.min(...sizes);
  if (sizes.length === 0 || max / min >= 1e3 || max >= 1e6 || max < 1e-3) return fullCells.map(roundForDisplay);
  const digits = Math.max(0, 3 - Math.floor(Math.log10(max)));
  // 全部の値がもっと少ない桁で書けるなら、0 を並べない
  const needed = Math.max(...numbers.map((n) => (Number.isFinite(n) ? (String(Number(n.toFixed(digits))).split(".")[1] ?? "").length : 0)));
  return numbers.map((n, i) => (Number.isFinite(n) ? n.toFixed(needed) : fullCells[i]));
}


const asUnit = (v: any) => (v && typeof v === "object" && typeof v.toNumeric === "function" && typeof v.formatUnits === "function" ? v : null);

/** 列の単位の見せ方。written は式のまま、merged は同じ単位をまとめる（見出しの単位を使う行）、simplified は mathjs の整理 */
type UnitStyle = "simplified" | "written" | "merged";

/** 列の値を「1 つの単位＋数」にする。値ごとに接頭辞が変わると、縦に見比べられない */
function columnNumbers(values: unknown[], units: UnitStyle = "simplified"): { unit: string; numbers: number[] } {
  const first = asUnit(values.find((v) => asUnit(v) && !isBlankValue(v)));
  let unit = "";
  if (first) {
    // 打ち消し合った単位（V^2 S / W など）は simplify で整理される
    const simple = units !== "written" && typeof first.simplify === "function" ? first.simplify() : first;
    unit = units === "merged" ? mergedUnits(simple) : simple.formatUnits();
  }
  const numbers = values.map((v) => {
    if (isBlankValue(v)) return NaN;
    const u = asUnit(v);
    if (u) {
      try {
        return Number(unit ? u.toNumeric(unit) : u.toSI().toNumeric());
      } catch {
        return NaN;
      }
    }
    return typeof v === "number" || typeof v === "bigint" ? Number(v) : NaN;
  });
  return { unit, numbers };
}

/** 全部の行を文字にする。長い列でも待たせないよう、数は mathjs を通さない */
const textsOf = (math: CalcObservation["math"], values: unknown[], units: UnitStyle) => (): string[] =>
  columnNumbers(values, units).numbers.map((n, i) =>
    Number.isFinite(n) ? String(Number(n.toPrecision(8))) : isBlankValue(values[i]) ? "" : math.format(values[i] as any, { precision: 8 }),
  );

function formatColumn(math: CalcObservation["math"], all: unknown[], units: UnitStyle): { unit: string; cells: string[]; fullCells: string[] } {
  const values = all.slice(0, VIEW_ROWS);
  const { unit, numbers } = columnNumbers(values, units);
  const fullCells = numbers.map((n, i) => {
    if (Number.isFinite(n)) return math.format(n, { notation: "auto", precision: 8 });
    // 数でない値（文字や複素数）は、そのままの形で見せる
    return isBlankValue(values[i]) ? "" : math.format(values[i] as any, { precision: 8 });
  });
  return { unit, cells: alignCells(numbers, fullCells), fullCells };
}

function toPlainArray(value: any): unknown[] | null {
  const plain = value && typeof value.toArray === "function" ? value.toArray() : value;
  return Array.isArray(plain) && !plain.some(Array.isArray) ? plain : null;
}

type Row = {
  obs: CalcObservation;
  id: string;
  name: string;
  assigned: boolean;
  /** 右辺 */
  rhs: any;
  fitPoints?: [number, number][];
  /** polyval で読み直した x（近似の変数名 → 位置） */
  readAt: { fit: string; x: unknown[] }[];
};

function fitCurve(fit: PolyFit, points: [number, number][], extra: number[]): [number, number][] {
  const xs = [...points.map((p) => p[0]), ...extra].filter(Number.isFinite);
  if (xs.length === 0) return [];
  // 点が多いと Math.min(...xs) は引数の上限を超えて落ちる
  const lo = xs.reduce((a, b) => Math.min(a, b));
  const hi = xs.reduce((a, b) => Math.max(a, b));
  return Array.from({ length: CURVE_POINTS + 1 }, (_, i) => {
    const x = lo + ((hi - lo) * i) / CURVE_POINTS;
    const u = (x - fit.center) / fit.scale;
    return [x, fit.normCoeffs.reduceRight((acc, c) => acc * u + c, 0)];
  });
}

/** x をフィットの単位の数にする */
function numbersIn(values: unknown[], unit: string | null): number[] {
  return values.map((v) => {
    const u = asUnit(v);
    if (!u) return typeof v === "number" ? v : NaN;
    try {
      return unit ? Number(u.toNumber(unit)) : NaN;
    } catch {
      return NaN;
    }
  });
}

/**
 * 行の範囲で作った値だけに絞る。その計算が使った列（表から読んだ列・上のブロックの列）と、
 * まとまりのいちばん左の入力（どの行かが分かる列）は、見比べられるように残す
 */
export function sliceView(view: CalcView, from: number, to: number): CalcView {
  const inRange = (id: string) => {
    const m = /^line:(\d+)$/.exec(id);
    return m !== null && Number(m[1]) >= from && Number(m[1]) < to;
  };
  const own = [...view.scalars, ...view.fits, ...view.groups.flatMap((g) => g.columns)].filter((i) => inRange(i.id));
  const ownIds = new Set(own.map((i) => i.id));
  const keep = new Set(own.flatMap((i) => [i.id, ...i.uses.filter((u) => u.startsWith("read:"))]));
  const usedHere = new Set(own.flatMap((i) => i.uses));
  return {
    groups: view.groups.flatMap((g) => {
      const computed = g.columns.some((c) => ownIds.has(c.id));
      const columns = g.columns
        .filter((c, i) => keep.has(c.id) || (computed && (usedHere.has(c.id) || (i === 0 && c.role === "input"))))
        // 上のブロックで作った列は、ここでは入力にあたる
        .map((c) => (ownIds.has(c.id) || c.role === "input" ? c : { ...c, role: "input" as const }));
      if (columns.length === 0) return [];
      return [{ ...g, columns: [...columns.filter((c) => c.role === "input"), ...columns.filter((c) => c.role !== "input")] }];
    }),
    scalars: view.scalars.filter((s) => keep.has(s.id)),
    fits: view.fits.filter((f) => keep.has(f.id)),
    errors: view.errors.filter((e) => e.line - 1 >= from && e.line - 1 < to),
    lines: view.lines.slice(from, to),
    exports: view.exports,
    referenceMismatches: view.referenceMismatches,
  };
}

/** 行の範囲の計算が、それより上から借りている値（上から順） */
export function borrowedItems(view: CalcView, from: number, to: number): CalcViewItem[] {
  const lineOf = (id: string) => Number(/^line:(\d+)$/.exec(id)?.[1] ?? NaN);
  const all: CalcViewItem[] = [...view.scalars, ...view.fits, ...view.groups.flatMap((g) => g.columns)];
  const used = new Set(all.filter((i) => lineOf(i.id) >= from && lineOf(i.id) < to).flatMap((i) => i.uses));
  return all.filter((i) => used.has(i.id) && lineOf(i.id) < from).sort((a, b) => lineOf(a.id) - lineOf(b.id));
}

/** 式を評価して、表の見せ方に組み立てる */
export async function buildCalcView(
  source: string,
  tables?: TableColumnsIndex,
  rowNames?: TableRowNamesIndex,
  { unitsFirst = false, exportNames, references, headerUnits, exportColumns }: HeaderUnitOptions & {
    /** 数の後ろの名前を単位として読む（evaluateSource を参照） */
    unitsFirst?: boolean;
    exportNames?: string[];
    references?: CalcReferenceCheck[];
  } = {},
): Promise<CalcView> {
  const sourceLines = source.split("\n");
  const rows: Row[] = [];
  const outcome = await evaluateSource(source, tables, exportNames, rowNames, references, (obs) => {
    const node: any = obs.node;
    const assigned = !!node.isAssignmentNode && !!node.object?.isSymbolNode && !node.index;
    const rhs = assigned ? node.value : node;
    const row: Row = {
      obs,
      id: `line:${obs.lineIndex}`,
      name: assigned ? node.object.name : node.isFunctionAssignmentNode ? node.name : withoutComment(sourceLines[obs.lineIndex]),
      assigned: assigned || !!node.isFunctionAssignmentNode,
      rhs,
      readAt: [],
    };
    // 変数は後の行で上書きされうるので、近似の点はこの行を評価した時点で取り出す
    rhs.traverse((n: any) => {
      if (!n.isFunctionNode) return;
      try {
        if (n.fn?.name === "polyfit" && isPolyFit(obs.value)) {
          const x = numbersIn(toPlainArray(obs.evaluate(n.args[0])) ?? [], obs.value.xUnit);
          const y = numbersIn(toPlainArray(obs.evaluate(n.args[1])) ?? [], obs.value.yUnit);
          row.fitPoints = x.flatMap((v, i): [number, number][] => (Number.isFinite(v) && Number.isFinite(y[i]) ? [[v, y[i]]] : []));
        }
        if (n.fn?.name === "polyval" && n.args[0]?.isSymbolNode) {
          const at = obs.evaluate(n.args[1]);
          row.readAt.push({ fit: n.args[0].name, x: toPlainArray(at) ?? [at] });
        }
      } catch {
        /* 見せ方の材料が取れないだけ。計算の結果はそのまま出す */
      }
    });
    rows.push(row);
  }, unitsFirst, { headerUnits, exportColumns });

  const base = { lines: outcome.lines, exports: outcome.exports, referenceMismatches: outcome.referenceMismatches };
  try {
    return { ...base, ...assemble(sourceLines, rows, outcome.lines, tables, rowNames) };
  } catch {
    // 見せ方の組み立てでつまずいても、計算の結果（保存と書き戻し）は止めない
    return { ...base, groups: [], scalars: [], fits: [], errors: [], failed: true };
  }
}

/** 同じ列でも、見出しの単位を使う読み方と使わない読み方は別の値 */
const readKey = (read: Read, headerUnits: boolean) => inputKey(read) + (headerUnits ? "#units" : "");

function assemble(
  sourceLines: string[],
  rows: Row[],
  lines: CalcLineResult[],
  tables?: TableColumnsIndex,
  rowNames?: TableRowNamesIndex,
): Pick<CalcView, "groups" | "scalars" | "fits" | "errors"> {
  // 表の列をそのまま読む行（T = col("ZEM","温度")、単位を付けただけの行も含む）。
  // 列の名前でなく変数名で見せ、同じ列を 2 回並べない
  const reads = new Map<string, string>();
  const originOf = new Map<string, Read>();
  for (const row of rows) {
    const found: Read[] = [];
    let others = false;
    const walk = (n: any) => {
      const read = readOf(n);
      if (read) return void found.push(read);
      if (n.isSymbolNode && rows.some((r) => r.assigned && r.name === n.name && r.obs.lineIndex < row.obs.lineIndex)) others = true;
      childrenOf(n).forEach(walk);
    };
    walk(row.rhs);
    if (others || found.length !== 1 || !row.assigned || found[0].cell !== undefined) continue;
    const raw = ownGet(ownGet(tables, found[0].table), found[0].column);
    const values = toPlainArray(row.obs.value);
    if (!raw || !values || values.length !== raw.values.length) continue;
    const same = (upTo: number) =>
      columnNumbers(values.slice(0, upTo), row.obs.headerUnits ? "written" : "simplified").numbers.every((n, i) => {
        const r = raw.values[i];
        return r === null ? Number.isNaN(n) : Math.abs(n - r) <= 1e-9 * Math.max(1, Math.abs(r));
      });
    // 先頭だけで違いが分かることが多いので、全部の行を見るのは先頭が同じときだけ
    if (!same(VIEW_ROWS) || !same(values.length)) continue;
    originOf.set(row.id, found[0]);
    const key = readKey(found[0], row.obs.headerUnits);
    if (!reads.has(key)) reads.set(key, row.id);
  }

  const items = new Map<string, CalcViewItem>();
  const basisOf = new Map<string, string>();
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    const p = parent.get(k);
    if (p === undefined || p === k) return k;
    return find(p);
  };
  const merge = (keys: string[]) => {
    for (const k of keys.slice(1)) if (find(k) !== find(keys[0])) parent.set(find(k), find(keys[0]));
  };
  /** その時点で、変数名が指している値 */
  const current = new Map<string, string>();

  const ensureRead = (read: Read, { math, headerUnits }: CalcObservation, evaluate: () => unknown): string => {
    const key = readKey(read, headerUnits);
    const known = reads.get(key);
    if (known && items.has(known)) return known;
    const id = `read:${key}`;
    if (items.has(id)) return id;
    const origin = { table: read.table, column: read.column };
    const value = evaluate();
    const values = toPlainArray(value);
    if (values) {
      const { unit, fullCells } = formatColumn(math, values, headerUnits ? "written" : "simplified");
      const heading = headerUnits ? { heading: nameWithoutUnit(math, read.column, unit) } : {};
      // 入力は記録した値のまま見せる（丸めない）
      items.set(id, { kind: "column", id, name: read.column, ...heading, role: "input", unit, length: values.length, cells: fullCells, fullCells, texts: textsOf(math, values, headerUnits ? "written" : "simplified"), origin, uses: [] });
      basisOf.set(id, `table:${read.table}`);
    } else {
      const text = roundForDisplay(math.format(value as any, { precision: 8 }));
      items.set(id, { kind: "scalar", id, name: read.cell ?? read.column, text, origin, uses: [] });
    }
    return id;
  };

  for (const row of rows) {
    const { obs } = row;
    const uses = new Set<string>();
    const params = new Set<string>((obs.node as any).isFunctionAssignmentNode ? (obs.node as any).params : []);
    /** 使っている値を集めながら、結果の行がどの表の行とそろうかを返す */
    const visit = (n: any): string[] => {
      const read = readOf(n);
      if (read) {
        const id = ensureRead(read, obs, () => obs.evaluate(n as MathNode));
        uses.add(id);
        const basis = basisOf.get(id);
        return basis ? [basis] : [];
      }
      if (n.isSymbolNode) {
        const id = params.has(n.name) ? undefined : current.get(n.name);
        if (!id) return [];
        uses.add(id);
        const basis = basisOf.get(id);
        return basis ? [basis] : [];
      }
      if (n.isFunctionNode) {
        const name = n.fn?.name;
        const fnBases: string[][] = n.args.map(visit);
        const own = current.get(name);
        if (own) uses.add(own);
        // 近似の x と y は同じ行の組
        if (name === "polyfit") merge([...(fnBases[0] ?? []), ...(fnBases[1] ?? [])]);
        if (name === "polyval") return fnBases[1] ?? [];
        return ROWLESS.has(name) ? [] : fnBases.flat();
      }
      const bases = childrenOf(n).flatMap(visit);
      return n.isAccessorNode ? [] : bases;
    };
    const origin = originOf.get(row.id);
    const bases = origin ? [`table:${origin.table}`] : visit((obs.node as any).isFunctionAssignmentNode ? (obs.node as any).expr : row.rhs);

    const line = withoutComment(sourceLines[obs.lineIndex]);
    const base: ItemBase = {
      id: row.id,
      name: row.name,
      label: trailingComment(sourceLines[obs.lineIndex]),
      expression: origin || !row.assigned ? undefined : line.slice(line.indexOf("=") + 1).trim(),
      uses: [...uses],
      warn: obs.result.warn,
    };
    const values = toPlainArray(obs.value);
    if (isPolyFit(obs.value)) {
      const points = row.fitPoints ?? [];
      const fit = obs.value;
      // 同じ名前が後で付け直されたら、そこまでの読み直しだけを数える
      const next = rows.find((r) => r.obs.lineIndex > obs.lineIndex && r.assigned && r.name === row.name);
      const readAt = rows
        .filter((r) => r.obs.lineIndex > obs.lineIndex && (!next || r.obs.lineIndex <= next.obs.lineIndex))
        .flatMap((r) => r.readAt.filter((a) => a.fit === row.name))
        .flatMap((a) => numbersIn(a.x, fit.xUnit))
        .filter(Number.isFinite);
      items.set(row.id, {
        ...base,
        kind: "fit",
        text: obs.result.text ?? "",
        points: sample(points),
        curve: fitCurve(fit, points, readAt),
        readAt: sample(readAt),
        xUnit: fit.xUnit ?? "",
        yUnit: fit.yUnit ?? "",
      });
    } else if (values) {
      // mathjs の simplify は、最後に出てきた単位へ寄せる（`to kg/m^3` を書くと、g の列まで kg になる）。
      // 単位が 1 つだけの値は、整理するものが無いので式のまま見せる
      const first = asUnit(values.find((v) => asUnit(v) && !isBlankValue(v)));
      const style: UnitStyle = !obs.headerUnits ? "simplified" : origin !== undefined || (first?.units?.length ?? 0) <= 1 ? "written" : "merged";
      const { unit, cells, fullCells } = formatColumn(obs.math, values, style);
      const heading = obs.headerUnits ? nameWithoutUnit(obs.math, base.label ?? base.name, unit) : undefined;
      const keys = bases.length > 0 ? [...new Set(bases)] : [row.id];
      merge(keys);
      basisOf.set(row.id, keys[0]);
      items.set(row.id, { ...base, ...(heading !== undefined ? { heading } : {}), kind: "column", role: origin ? "input" : "intermediate", unit, length: values.length, cells: origin ? fullCells : cells, fullCells, texts: textsOf(obs.math, values, style), origin });
    } else {
      items.set(row.id, { ...base, kind: "scalar", text: roundForDisplay(obs.result.text ?? "") });
    }
    if (row.assigned) current.set(row.name, row.id);
  }

  const used = new Set([...items.values()].flatMap((i) => i.uses));
  const groups = new Map<string, CalcViewGroup>();
  for (const item of items.values()) {
    if (item.kind !== "column") continue;
    if (item.role !== "input" && !used.has(item.id)) item.role = "result";
    const key = find(basisOf.get(item.id)!);
    const group = groups.get(key) ?? { id: key, tables: [], rowCount: 0, columns: [] };
    if (item.origin && !group.tables.includes(item.origin.table)) group.tables.push(item.origin.table);
    group.rowCount = Math.max(group.rowCount, item.length);
    group.columns.push(item);
    groups.set(key, group);
  }
  // 入力を左に寄せる。途中と結果は式の順のまま
  for (const g of groups.values()) {
    const names = g.tables.length === 1 ? ownGet(rowNames, g.tables[0]) : undefined;
    if (names && names.some((n) => n !== "") && names.length >= g.rowCount && !g.columns.some((c) => c.cells.every((v, i) => sameCell(v, names[i])))) {
      g.rowLabels = names.slice(0, VIEW_ROWS);
    }
    g.columns = [...g.columns.filter((c) => c.role === "input"), ...g.columns.filter((c) => c.role !== "input")];
  }
  const all = [...items.values()];
  return {
    groups: [...groups.values()],
    scalars: all.filter((i): i is CalcViewScalar => i.kind === "scalar"),
    fits: all.filter((i): i is CalcViewFit => i.kind === "fit"),
    errors: lines.flatMap((l, i) =>
      l.kind === "error" ? [{ line: i + 1, source: sourceLines[i].trim(), message: l.text ?? "" }] : [],
    ),
  };
}
