// 装置から届いた実行を、シリーズのノートに組み立てる純関数（React・ストレージ非依存）。
//
// 1 シリーズ（装置 × series の名前）= 1 ノート。
//   - 先頭の「実行の一覧」の表: 1 実行 = 1 行（実行・状態・開始・終了・パラメーター…・メモ）
//   - 結果の表を送ってきた実行は、末尾に見出し＋結果の表（大きければ素材のファイル）を足す
// 2 回目以降の取り込みは、一覧の表に行を足し、末尾に結果を足す（別ノートを増やさない）。
// 設計: docs/internal/instrument-write-design-2026-12.md

import { en } from "../../i18n/en";
import { ja } from "../../i18n/ja";
import { ko } from "../../i18n/ko";
import type { GraphiumDocument, GraphiumPage, TableMeta, TableSource } from "../../lib/document-types";
import { BASE_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";
import { joinLines } from "../../lib/linear-scan";
import { detectImportOptions } from "../data-import/detect";
import { lineUnitFor, parseDelimitedLines, splitLines, splitRecords } from "../data-import/parse";
import { buildTableSource } from "../data-import/source";
import type { InstrumentParamValue, InstrumentRun } from "./types";
import { ownGet } from "../../lib/own-table";

/** シリーズのノートを入れるフォルダ。表示言語で変えない（切り替えで同じ用途のフォルダが 2 つできる） */
export const INSTRUMENT_FOLDER = "Instrument runs";

/**
 * シリーズのノートを入れるフォルダ。装置ごとに 1 段はさむ（"Instrument runs/<装置名>"）。
 * フォルダは 2 階層までで "/" が区切りなので、装置名の "/" は "-" に置き換える。
 * 名前が空になる装置は、親のフォルダに入れる。
 */
export function instrumentFolderOf(deviceName: string): string {
  const leaf = deviceName.replace(/[\/\\]+/g, "-").replace(/\s+/g, " ").trim();
  return leaf ? `${INSTRUMENT_FOLDER}/${leaf}` : INSTRUMENT_FOLDER;
}

/** ノートの表に直接入れる行数の上限。超えたら素材のファイルとして置く（表が重くなりすぎない） */
export const RESULT_TABLE_MAX_ROWS = 500;
/** 結果の表を表にする列の上限。超えたら表にせず素材のファイルだけ残す（列が多すぎるとノートが開けなくなる） */
export const RESULT_TABLE_MAX_COLUMNS = 100;
/** 1 つの結果の表に入れるセルの上限（行 × 列）。超えたら表にせず素材のファイルだけ残す */
export const RESULT_TABLE_MAX_CELLS = 5_000;
/** 1 回の取り込みで、結果の表としてノートに入れるセルの合計の上限。超えた実行の結果は素材のファイルだけ残す */
export const IMPORT_MAX_TABLE_CELLS = 50_000;
/** 一覧の表のパラメーターの列の上限。超えた分は、その実行のメモの欄に「名前=値」で書く */
export const SUMMARY_MAX_PARAM_COLUMNS = 100;

/** 1 シリーズ（装置 × 名前）の鍵。名前は装置ごとの名前空間 */
export function seriesKey(run: Pick<InstrumentRun, "deviceId" | "series">): string {
  return `${run.deviceId}:${run.series}`;
}

export type RunGroup = {
  key: string;
  deviceId: string;
  deviceName: string;
  series: string;
  runs: InstrumentRun[];
};

/** 受け取り待ちを、装置 × シリーズで束ねる（届いた順を保つ） */
export function groupRuns(runs: InstrumentRun[]): RunGroup[] {
  const groups = new Map<string, RunGroup>();
  for (const run of runs) {
    const key = seriesKey(run);
    const g = groups.get(key);
    if (g) g.runs.push(run);
    else groups.set(key, { key, deviceId: run.deviceId, deviceName: run.deviceName, series: run.series, runs: [run] });
  }
  return [...groups.values()];
}

/** 数値として読める文字列（符号・小数・指数表記）。これだけは `+` `-` で始まっても式にならない */
const NUMERIC_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/**
 * 表のセルを、表計算ソフトへ書き出したときに式として動かない形にする。
 * `=` `+` `-` `@` タブ・改行で始まるものは頭に `'` を付ける。ただしセル全体が数値として
 * 読めるもの（負の数・指数表記の測定値）は変えない。`-2+3+cmd|...` のように数字で
 * 始まっても全体が数値でなければ無害化する。何度かけても同じ結果になる（`'` で始まれば変えない）。
 */
export function safeCell(value: string): string {
  if (NUMERIC_RE.test(value)) return value;
  if (/^[=+\-@\t\r\n]/.test(value)) return `'${value}`;
  return value;
}

/** 表計算ソフトがセルの区切りとして読みうる文字（地域でカンマ・セミコロン・タブが替わる） */
const CSV_BOUNDARY = new Set([",", ";", "\t", "\n", "\r"]);

/**
 * 素材として残す結果の CSV を、表計算ソフトで開いたときに式が動かない形にする。
 * 読み直して書き直すことはしない（見出しの前のコメント行・引用符の中の改行・空白・区切りの形を
 * そのまま残す）。元の文字列を頭から走査して、式に見えるセル（safeCell が変えるもの）の中身の
 * 頭に `'` を 1 文字差し込むだけ。引用符で囲んだセルは、開きの引用符の直後に差し込む。
 */
export function safeCsv(text: string): string {
  let out = "";
  let i = 0;
  // 先頭の BOM は表計算ソフトが読み捨てるので、その後ろを 1 つ目のセルの始まりとして見る
  if (text.charCodeAt(0) === 0xfeff) {
    out = "\ufeff";
    i = 1;
  }
  const n = text.length;
  for (;;) {
    // ここは 1 つのセルの始まり
    if (text[i] === '"') {
      // 引用符で囲んだセル: 閉じの引用符までが中身（"" は " 1 つ）
      let j = i + 1;
      let value = "";
      while (j < n) {
        if (text[j] === '"') {
          if (text[j + 1] === '"') {
            value += '"';
            j += 2;
            continue;
          }
          break;
        }
        value += text[j];
        j++;
      }
      out += '"' + (safeCell(value) !== value ? "'" : "") + text.slice(i + 1, j);
      i = j;
      // 閉じの引用符と、その後ろの区切りまでをそのまま写す（閉じの引用符は区切りではない）
      while (i < n && !CSV_BOUNDARY.has(text[i])) {
        out += text[i];
        i++;
      }
    } else {
      let j = i;
      while (j < n && !CSV_BOUNDARY.has(text[j])) j++;
      const value = text.slice(i, j);
      out += (safeCell(value) !== value ? "'" : "") + value;
      i = j;
    }
    if (i >= n) return out;
    out += text[i]; // 区切りの文字
    i++;
  }
}

function paramText(value: InstrumentParamValue): string {
  return typeof value === "string" ? value : String(value);
}

type Inline = { type: "text"; text: string; styles: Record<string, never> };
const inline = (text: string): Inline[] => (text === "" ? [] : [{ type: "text", text, styles: {} }]);

type Block = Record<string, unknown> & { id: string; type: string };
/**
 * 表のセル。組み立てたばかりの表は Inline[]、エディタを通って保存された表は
 * { type: "tableCell", content: Inline[], props } になる。読むときは両方を受ける。
 */
type TableCellObject = { type: "tableCell"; content: Inline[]; props?: Record<string, unknown> };
type Cell = Inline[] | TableCellObject;
type TableBlock = Block & {
  type: "table";
  content: { type: "tableContent"; columnWidths?: (number | null | undefined)[]; rows: { cells: Cell[] }[] };
};

function paragraph(text: string): Block {
  return { id: crypto.randomUUID(), type: "paragraph", props: {}, content: inline(text), children: [] };
}

function heading(text: string): Block {
  return { id: crypto.randomUUID(), type: "heading", props: { level: 3 }, content: inline(text), children: [] };
}

function tableBlock(rows: string[][], id: string = crypto.randomUUID()): TableBlock {
  return {
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: rows.map((r) => ({ cells: r.map((c) => inline(safeCell(c))) })) },
    children: [],
  };
}

function cellInlines(cell: Cell | undefined): Inline[] {
  if (!cell) return [];
  if (Array.isArray(cell)) return cell;
  return Array.isArray(cell.content) ? cell.content : [];
}

function cellText(cell: Cell | undefined): string {
  return cellInlines(cell).map((c) => c.text ?? "").join("");
}

/** 既存の表のセルの形（tableCell か Inline[] か）に合わせて、新しいセルを作る */
function cellLike(sample: Cell | undefined, text: string): Cell {
  const content = inline(safeCell(text));
  if (sample && !Array.isArray(sample) && sample.type === "tableCell") {
    return { type: "tableCell", content, props: { ...(sample.props ?? {}) } };
  }
  return content;
}

/** 一覧の表の見出しの文言（呼び出し側が表示言語で渡す） */
export type SeriesLabels = {
  run: string;
  status: string;
  startedAt: string;
  endedAt: string;
  note: string;
  /** ノートの最初の説明（{device} は装置名に置き換える） */
  intro: string;
  /** 状態の表示 */
  statuses: Record<InstrumentRun["status"], string>;
  /** 題の無い実行の呼び名（{n} は通し番号） */
  untitledRun: string;
  /** 行が多くて表にしなかったときの説明（{rows} は行数） */
  tooManyRows: string;
};

function runTitle(run: InstrumentRun, n: number, labels: SeriesLabels): string {
  return run.title || labels.untitledRun.replace("{n}", String(n));
}

const FIXED_COLUMNS = ["run", "status", "startedAt", "endedAt", "note"] as const;
type FixedColumn = (typeof FIXED_COLUMNS)[number];
/** 一覧の表の列の中身（左から順） */
type Column = { fixed: FixedColumn } | { param: string };

// 列の名前は表に出る形（safeCell をかけたもの）で持つ。読み戻した見出しとそのまま比べられるように
function newParamKeys(existing: string[], runs: InstrumentRun[]): string[] {
  const keys = [...existing];
  for (const run of runs) {
    for (const k of Object.keys(run.parameters)) {
      const shown = safeCell(k);
      if (!keys.includes(shown) && keys.length < SUMMARY_MAX_PARAM_COLUMNS) keys.push(shown);
    }
  }
  return keys.slice(existing.length);
}

/** 新しい表の列（固定の 4 列 → パラメーター → メモ） */
function newColumns(runs: InstrumentRun[]): Column[] {
  return [
    { fixed: "run" },
    { fixed: "status" },
    { fixed: "startedAt" },
    { fixed: "endedAt" },
    ...newParamKeys([], runs).map((param) => ({ param })),
    { fixed: "note" },
  ];
}

function headerText(column: Column, labels: SeriesLabels): string {
  return "fixed" in column ? labels[column.fixed] : column.param;
}

/**
 * 今ある表の見出しを読んで、列の中身を決める。位置ではなく名前で対応づける（人が列を足す・
 * 消す・入れ替えるため）。固定の列は、今の表示言語のほか、ほかの言語の既定の見出しでも引き当てる
 * （言語を切り替えた人の表）。引き当てられない列は、見出しと同じ名前のパラメーターの列として扱う
 */
function columnsOfHeader(header: string[], labels: SeriesLabels, runs: InstrumentRun[]): Column[] {
  const sets = [labels, ...[ja, en, ko].map((d) => {
    const of = (k: FixedColumn) => (d as Record<string, string>)[`instrument.note.${k}`];
    return { run: of("run"), status: of("status"), startedAt: of("startedAt"), endedAt: of("endedAt"), note: of("note") };
  })];
  const cells = header.map((c) => c.trim());
  const hits = (set: Record<FixedColumn, string>) => FIXED_COLUMNS.filter((k) => cells.includes(safeCell(set[k]))).length;
  // まず、いちばん多く当たる言語（表を作ったときの言語）で引く
  const main = sets.reduce((best, set) => (hits(set) > hits(best) ? set : best));
  const claimed = new Map<number, FixedColumn>();
  const claim = (column: FixedColumn, name: string) => {
    const free = cells.map((c, i) => (c === safeCell(name) && !claimed.has(i) ? i : -1)).filter((i) => i >= 0);
    if (free.length === 0) return false;
    // 同じ名前のパラメーターがあるとき、メモは右端・ほかは左端が固定の列
    claimed.set(column === "note" ? free[free.length - 1] : free[0], column);
    return true;
  };
  const found = new Set<FixedColumn>(FIXED_COLUMNS.filter((k) => claim(k, main[k])));
  const paramNames = new Set(runs.flatMap((r) => Object.keys(r.parameters).map(safeCell)));
  for (const k of FIXED_COLUMNS) {
    if (found.has(k)) continue;
    // ほかの言語の見出し。パラメーターと同じ名前の列は、固定の列とみなさない
    for (const set of sets) if (!paramNames.has(safeCell(set[k])) && claim(k, set[k])) break;
  }
  return header.map((text, i) => {
    const fixed = claimed.get(i);
    return fixed ? { fixed } : { param: text };
  });
}

function summaryRow(run: InstrumentRun, n: number, columns: Column[], labels: SeriesLabels): string[] {
  // 自分の持つパラメーターだけ見る（in はプロトタイプの toString なども拾ってしまう）
  const own = Object.keys(run.parameters);
  const byShown = new Map(own.map((k) => [safeCell(k), k]));
  const shownColumns = new Set(columns.flatMap((c) => ("param" in c ? [c.param] : [])));
  // 列に入りきらなかったパラメーターは、メモの欄に「名前=値」で残す（黙って落とさない）
  const overflow = own.filter((k) => !shownColumns.has(safeCell(k))).map((k) => `${k}=${paramText(ownGet(run.parameters, k)!)}`);
  const fixed: Record<FixedColumn, () => string> = {
    run: () => runTitle(run, n, labels),
    status: () => ownGet(labels.statuses, run.status)!,
    startedAt: () => run.startedAt ?? "",
    endedAt: () => run.endedAt ?? "",
    note: () => [joinLines(run.note ?? ""), overflow.join("; ")].filter(Boolean).join(" | "),
  };
  return columns.map((column) => {
    if ("fixed" in column) return fixed[column.fixed]();
    const key = byShown.get(column.param);
    return key !== undefined ? paramText(ownGet(run.parameters, key)!) : "";
  });
}

function summaryRows(columns: Column[], runs: InstrumentRun[], labels: SeriesLabels): string[][] {
  return [columns.map((c) => headerText(c, labels)), ...runs.map((r, i) => summaryRow(r, i + 1, columns, labels))];
}

/** 結果の表の素材（呼び出し側が CSV を素材に登録して渡す） */
export type ResultAsset = { fileId: string; fileName: string; url: string };

/** 1 実行の結果の部分（見出し＋表か素材のファイル）。結果が無ければ空 */
function resultBlocks(
  run: InstrumentRun,
  n: number,
  labels: SeriesLabels,
  asset: ResultAsset | undefined,
  now: string,
  /** この取り込みで、まだ表にできるセルの数（表にした分を減らす） */
  budget: { cells: number },
): { blocks: Block[]; tableMeta: Record<string, TableMeta> } {
  const blocks: Block[] = [];
  const tableMeta: Record<string, TableMeta> = {};
  if (!run.table) return { blocks, tableMeta };
  blocks.push(heading(runTitle(run, n, labels)));
  const lineUnit = lineUnitFor(run.table);
  const lines = lineUnit ? splitRecords(run.table) : splitLines(run.table);
  const options = { ...detectImportOptions(lines), ...(lineUnit ? { lineUnit } : {}) };
  const parsed = parseDelimitedLines(lines, options);
  // ノートが大きくなりすぎて開けなくならないよう、表にする大きさを行・列・セル数・取り込みの合計で抑える
  const cells = parsed.headers.length * (parsed.rows.length + 1);
  if (
    parsed.headers.length > 0 &&
    parsed.headers.length <= RESULT_TABLE_MAX_COLUMNS &&
    parsed.rows.length <= RESULT_TABLE_MAX_ROWS &&
    cells <= RESULT_TABLE_MAX_CELLS &&
    cells <= budget.cells
  ) {
    budget.cells -= cells;
    const table = tableBlock([parsed.headers, ...parsed.rows]);
    blocks.push(table);
    const fileName = asset?.fileName ?? `${run.id}.csv`;
    const source: TableSource = buildTableSource({
      fileName,
      ...(asset ? { fileId: asset.fileId } : {}),
      options,
      parsed,
      importedAt: now,
    });
    tableMeta[table.id] = { caption: runTitle(run, n, labels), source };
  } else {
    blocks.push(
      paragraph(
        labels.tooManyRows
          .replace("{rows}", () => String(parsed.rows.length))
          .replace("{cols}", () => String(parsed.headers.length)),
      ),
    );
  }
  // 元の結果はいつも素材として残す（表にしたものと同じ中身を、あとで読み直せるように）
  if (asset) {
    // 既定の欄までそろえて作る。欠けていると、ノートを開いたときにエディタが補い、
    // その差が「人の編集」として来歴に残ってしまう
    blocks.push({
      id: crypto.randomUUID(),
      type: "file",
      props: { backgroundColor: "default", name: asset.fileName, url: asset.url, caption: "" },
      children: [],
    });
  }
  return { blocks, tableMeta };
}

export type BuildArgs = {
  group: Pick<RunGroup, "deviceName" | "series">;
  runs: InstrumentRun[];
  labels: SeriesLabels;
  /** 実行 id → 結果の表の素材 */
  assets?: Record<string, ResultAsset>;
  now?: string;
};

/** 新しいシリーズのノートを組み立てる（保存・来歴の記録はしない）。一覧の表の id も返す */
export function buildSeriesNote(args: BuildArgs): { doc: GraphiumDocument; tableBlockId: string } {
  const now = args.now ?? new Date().toISOString();
  const budget = { cells: IMPORT_MAX_TABLE_CELLS };
  const { group, runs, labels } = args;
  const summary = tableBlock(summaryRows(newColumns(runs), runs, labels));
  const blocks: Block[] = [paragraph(labels.intro.replace("{device}", () => group.deviceName)), summary];
  const tableMeta: Record<string, TableMeta> = { [summary.id]: { caption: group.series } };
  runs.forEach((run, i) => {
    const r = resultBlocks(run, i + 1, labels, ownGet(args.assets, run.id), now, budget);
    blocks.push(...r.blocks);
    Object.assign(tableMeta, r.tableMeta);
  });
  const page: GraphiumPage = {
    id: crypto.randomUUID(),
    title: group.series,
    blocks: blocks as GraphiumPage["blocks"],
    labels: {},
    provLinks: [],
    knowledgeLinks: [],
    tableMeta,
  } as GraphiumPage;
  const doc = stampDocumentVersion({
    version: BASE_DOCUMENT_VERSION,
    title: group.series,
    pages: [page],
    createdAt: now,
    modifiedAt: now,
    source: "human",
    noteContexts: [instrumentFolderOf(group.deviceName)],
  } as GraphiumDocument);
  return { doc, tableBlockId: summary.id };
}

/**
 * 既存のシリーズのノートに実行を足した文書を返す（元の文書は変えない）。
 * 一覧の表（tableBlockId）が残っていれば行を足し、新しいパラメーターがあれば列を足す。
 * 一覧の表が消されている・見出しが 1 つも読めなければ、末尾に新しい一覧の表を作る。ページが無ければ null。
 */
export function appendRunsToSeriesNote(
  doc: GraphiumDocument,
  tableBlockId: string,
  args: Omit<BuildArgs, "group"> & { group: Pick<RunGroup, "series"> },
): { doc: GraphiumDocument; tableBlockId: string } | null {
  const now = args.now ?? new Date().toISOString();
  const budget = { cells: IMPORT_MAX_TABLE_CELLS };
  const page = doc.pages[0];
  if (!page) return null;
  const { runs, labels } = args;
  const blocks = [...((page.blocks ?? []) as unknown as Block[])];
  const tableMeta: Record<string, TableMeta> = { ...(page.tableMeta ?? {}) };
  const idx = blocks.findIndex((b) => b.id === tableBlockId && b.type === "table");
  let summaryId = tableBlockId;
  // 通し番号は一覧の表の行数から続ける
  let startN = 1;
  const table = idx >= 0 ? (blocks[idx] as TableBlock) : null;
  const header = (table?.content.rows[0]?.cells ?? []).map((c) => cellText(c));
  const current = columnsOfHeader(header, labels, runs);
  // 見出しとして 1 つも読めない（見出しの行を消した等）表は、触らずに残す
  const paramNames = new Set(runs.flatMap((r) => Object.keys(r.parameters).map(safeCell)));
  if (table && current.some((c) => "fixed" in c || paramNames.has(c.param))) {
    const noteAt = current.findIndex((c) => "fixed" in c && c.fixed === "note");
    const params = current.flatMap((c) => ("param" in c ? [c.param] : []));
    // 新しいパラメーターの列は、メモの列の手前（無ければ末尾）に足す。
    // メモの列は、無ければ末尾に作る（入りきらないパラメーターや装置のメモを落とさない）
    const added: Column[] = newParamKeys(params, runs).map((param) => ({ param }));
    const insertColumnAt = noteAt >= 0 ? noteAt : current.length;
    const columns = [...current];
    columns.splice(insertColumnAt, 0, ...added);
    if (noteAt < 0) {
      added.push({ fixed: "note" });
      columns.push({ fixed: "note" });
    }
    const oldRows = table.content.rows;
    startN = oldRows.length;
    // 新しいセルは、既存の表の見本のセルと同じ形で作る（保存後は tableCell の形）
    const sample = oldRows[1]?.cells[0] ?? oldRows[0]?.cells[0];
    const widened = oldRows.map((row, r) => {
      if (added.length === 0) return row;
      const cells = [...row.cells];
      const fill = added.map((c) => cellLike(row.cells[0] ?? sample, r === 0 ? headerText(c, labels) : ""));
      cells.splice(insertColumnAt, 0, ...fill);
      return { ...row, cells };
    });
    const newRows = runs.map((run, i) => ({
      cells: summaryRow(run, startN + i, columns, labels).map((c) => cellLike(sample, c)),
    }));
    // 列の幅の配列も列の数にそろえる（ずれると表が描けない）
    let columnWidths = table.content.columnWidths;
    if (Array.isArray(columnWidths) && added.length > 0) {
      columnWidths = [...columnWidths];
      columnWidths.splice(insertColumnAt, 0, ...Array.from({ length: added.length }, () => null));
    }
    blocks[idx] = {
      ...table,
      content: { ...table.content, ...(columnWidths ? { columnWidths } : {}), rows: [...widened, ...newRows] },
    };
  } else {
    const summary = tableBlock(summaryRows(newColumns(runs), runs, labels));
    summaryId = summary.id;
    blocks.push(summary);
    tableMeta[summary.id] = { caption: args.group.series };
  }
  // 末尾が空の段落なら、その手前に入れる（書きかけの行の後ろに回さない）
  const last = blocks[blocks.length - 1] as { type?: string; content?: unknown; children?: unknown } | undefined;
  const trailingEmpty =
    last?.type === "paragraph" &&
    (!Array.isArray(last.content) || last.content.length === 0) &&
    (!Array.isArray(last.children) || last.children.length === 0);
  const insertAt = trailingEmpty ? blocks.length - 1 : blocks.length;
  const extra: Block[] = [];
  runs.forEach((run, i) => {
    const r = resultBlocks(run, startN + i, labels, ownGet(args.assets, run.id), now, budget);
    extra.push(...r.blocks);
    Object.assign(tableMeta, r.tableMeta);
  });
  blocks.splice(insertAt, 0, ...extra);
  return {
    doc: {
      ...doc,
      modifiedAt: now,
      pages: [{ ...page, blocks: blocks as unknown as GraphiumPage["blocks"], tableMeta }, ...doc.pages.slice(1)],
    },
    tableBlockId: summaryId,
  };
}

/** 結果の表を素材にするときのファイル名（パスの区切りや危ない文字を落とす） */
export function resultFileName(run: Pick<InstrumentRun, "series" | "title" | "id">): string {
  const base = `${run.series}-${run.title || run.id.slice(0, 8)}`
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120);
  return `${base || run.id}.csv`;
}
