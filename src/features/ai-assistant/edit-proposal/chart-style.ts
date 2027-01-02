// チャットの「チャートの見た目の提案」（propose_chart_style）の中身（純粋な関数。エディタにもファイルにも触らない）
//
// - describeChartForAi: read_for_edit でチャートのブロックを AI に見せる要約（設定・系列ごとの参照先と列名。値は出さない）
// - buildChartStyleChange: AI の入力（図の型の JSON・系列の列）を検証し、反映後の設定を作る
// - applyChartChange: 提案を今のブロックに当てる（古ければ当てない）
// - summarizeChartChange: カードに出す「変わる点」
//
// 守ること
// - AI の出力は信頼しない入力。図の型は parseChartType に通し、許可リストにない項目は黙って捨てずに AI へ返す
// - 変えられるのは見た目と、系列が今参照している表の中での列の選び直しだけ。系列の追加・削除・参照先の変更はしない
// - 列の自動割り当て（applyChartType の slots）は使わない。slots は常に空にし、系列の列は series で明示されたものだけ変える
// - 表の値は AI に送らない（列名だけ）

import {
  CHART_MARKS_MAX,
  DEFAULT_CHART_CONFIG,
  parseChartMarks,
  NEW_SOURCE_MAX_SERIES,
  assetFileIdFromKey,
  assetSourceLabel,
  parseChartBlockConfig,
  serializeChartBlockConfig,
  stripControlChars,
  type AxisDetail,
  type ChartBlockConfig,
  type ChartMark,
  type ChartSeriesConfig,
} from "../../../blocks/chart/chart-config";
import { sanitizeOfferedAnnotations, type ChartAnnotation, type ChartCoord } from "../../../blocks/chart/chart-annotations";
import { readTableData, withUniqueHeaders } from "../../../blocks/chart/chart-data";
import {
  CHART_TYPE_FORMAT,
  CHART_TYPE_FORMAT_VERSION,
  CHART_TYPE_SERIES_STYLE_KEYS,
  applyChartType,
  chartTypeFromConfig,
  parseChartType,
  type ChartFigureType,
} from "../../../blocks/chart/chart-type";
import { peekDataTableFromBlock, peekDelimitedAsset } from "../../../blocks/data-table/data";
import { dataTableDisplayNameOf } from "../../../blocks/data-table/source";
import { computeTableDisplayNames } from "../../table-meta/auto-name";
import { stripInvisible } from "./calc-proposal";
import { isMediaExcludedFromAi } from "../../source-trust/ai-gate";
import { ownGet, ownTable } from "../../../lib/own-table";

export const CHART_BLOCK_TYPE = "chart";

/** AI に見せる列名の上限（長い表で読み切れなくならないように） */
const MAX_COLUMNS = 40;
/** AI に見せる名前 1 つの長さの上限 */
const MAX_NAME_CHARS = 60;

type TableInfo = { name: string; columns: string[] };

/** 利用者のデータ由来の文字列を、プロンプトに埋めても崩れない 1 行にする */
function safeText(s: string): string {
  const clean = stripControlChars(s).replace(/\s+/g, " ").trim();
  return clean.length > MAX_NAME_CHARS ? `${clean.slice(0, MAX_NAME_CHARS)}…` : clean;
}

/** AI に見せる今の注釈の JSON の上限（文字数）。他人のノートの注釈で、プロンプトを膨らませない */
const ANNOTATIONS_AI_BUDGET = 8000;

/**
 * 今の注釈を、上限までの先頭から AI に見せる。入りきらないときは省略の数を返す。
 * 置き換えの提案は「見せた分だけを送り直す」ことになり、省略した注釈が黙って消える。
 * それを避けるため、省略が起きるチャートでは注釈の置き換えの提案そのものを断る（buildChartStyleChange）
 */
function annotationsForAi(list: readonly ChartAnnotation[]): { items: ChartAnnotation[]; omitted: number } {
  const items: ChartAnnotation[] = [];
  let used = 2;
  for (const a of list) {
    const len = JSON.stringify(a).length + 1;
    if (used + len > ANNOTATIONS_AI_BUDGET) break;
    items.push(a);
    used += len;
  }
  return { items, omitted: list.length - items.length };
}

/** ブロックの設定を読む。旧形式（props.sourceBlockId ＋ xColumn / yColumns）は view.tsx と同じ移行で系列にする */
function readChartConfig(block: any): ChartBlockConfig {
  const c = block?.props?.config;
  return parseChartBlockConfig(typeof c === "string" ? c : "", String(block?.props?.sourceBlockId ?? ""));
}

/** 移行・正規化した後の設定の文字列（提案の before・古さの比較に使う。旧形式でも系列を持つ形になる） */
function rawConfigOf(block: any): string {
  return serializeChartBlockConfig(readChartConfig(block));
}

/** 木の中のブロックを ID で探す */
function findBlock(blocks: any[], id: string): any | null {
  for (const b of blocks ?? []) {
    if (b?.id === id) return b;
    if (Array.isArray(b?.children)) {
      const hit = findBlock(b.children, id);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * 系列の参照先（キー → 名前と列名）を、文書のブロックから解く。
 * ノート内の表・データ表・素材。読めないもの（読み込み前の素材など）は列が空になる。
 * AI に見せるときは hideMedia を渡し、「参照しない」の素材の列名も空にする
 */
function resolveTables(blocks: any[], config: ChartBlockConfig, hideMedia?: (fileId: string) => boolean): Map<string, TableInfo> {
  const out = new Map<string, TableInfo>();
  const names = computeTableDisplayNames(blocks, () => "");
  for (const s of config.series) {
    const key = s.sourceBlockId;
    if (out.has(key)) continue;
    const fileId = assetFileIdFromKey(key);
    if (fileId !== null) {
      const source = config.assetSources.find((a) => a.fileId === fileId);
      let headers: string[] = [];
      try {
        headers = source && !hideMedia?.(fileId) ? (peekDelimitedAsset(fileId, source.options)?.headers ?? []) : [];
      } catch {
        headers = [];
      }
      out.set(key, { name: source ? assetSourceLabel(source) : key, columns: headers.filter((h) => h.trim() !== "") });
      continue;
    }
    const block = findBlock(blocks, key);
    out.set(key, (block && tableInfoOf(block, names)) || { name: "", columns: [] });
  }
  return out;
}

/** ブロックがチャートの参照先にできる表（ノート内の表・データ表）なら、名前と列名を返す。違えば null */
function tableInfoOf(block: any, names: Map<string, string>): TableInfo | null {
  if (!block || typeof block.id !== "string" || block.type === CHART_BLOCK_TYPE) return null;
  let headers: string[] | undefined;
  try {
    const table = readTableData(block) ?? peekDataTableFromBlock(block);
    // 列の名前は、グラフが読むときと同じ形（同じ見出しは番号つき）
    headers = table ? withUniqueHeaders(table).headers : undefined;
  } catch {
    headers = undefined;
  }
  if (!headers) return null;
  const name = names.get(block.id) || dataTableDisplayNameOf(block) || "";
  return { name, columns: headers.filter((h) => h.trim() !== "") };
}

/** 文書の中の、チャートの参照先にできる表の一覧（ブロック ID → 名前と列名） */
function plottableTables(blocks: any[], captions: Record<string, string> = {}): Map<string, TableInfo> {
  // 名前は計算ブロックが col("名前", …) で引く名前と同じ規則（キャプションが先）
  const names = computeTableDisplayNames(blocks, (id) => ownGet(captions, id) ?? "");
  const out = new Map<string, TableInfo>();
  const walk = (list: any[]) => {
    for (const b of list ?? []) {
      const info = tableInfoOf(b, names);
      if (info && info.columns.length > 0) out.set(b.id, info);
      if (Array.isArray(b?.children)) walk(b.children);
    }
  };
  walk(blocks);
  return out;
}

/**
 * read_for_edit に出す、表の「チャートにできる」の要約（ブロック ID → 1 行）。
 * 列名だけを出す（値は出さない）
 */
export function describeTablesForAi(blocks: any[], captions: Record<string, string> = {}): Map<string, string> {
  const out = new Map<string, string>();
  // 文書を 1 回だけ走査する（ブロックごとに呼ぶと、ブロック数 × 文書全体になる）
  for (const [id, info] of plottableTables(blocks, captions)) {
    out.set(
      id,
      `table ${info.name ? q(info.name) : "(unnamed)"}, columns: [${columnList(info.columns)}] — to draw a chart from it, use propose_new_chart; ` +
        "to calculate from it, use propose_calc; to build new tables from it with Python, use propose_python",
    );
  }
  return out;
}

/** AI に見せる列名の並び（上限まで。超えた分は数だけ） */
function columnList(columns: string[]): string {
  const cols = columns.slice(0, MAX_COLUMNS).map(q).join(", ");
  return columns.length > MAX_COLUMNS ? `${cols}, … (+${columns.length - MAX_COLUMNS})` : cols;
}

/**
 * AI が渡した列名を、表の実際の列名に直す。そのまま一致すればそれ。
 * AI には整えた名前（空白を詰め・制御文字を除き・長ければ切ったもの）を見せているので、
 * 整えた名前がちょうど 1 つの列と一致すればその列にする。無ければ null
 */
function resolveColumn(columns: string[], given: string): string | null {
  if (columns.includes(given)) return given;
  const shown = safeText(given);
  const hits = columns.filter((c) => safeText(c) === shown);
  return hits.length === 1 ? hits[0] : null;
}

const q = (s: string) => JSON.stringify(safeText(s));

/** 系列 1 本ぶんの「どの表の・どの列か」 */
function describeSeries(s: ChartSeriesConfig, i: number): string {
  const parts = [
    `x=${q(s.xColumn)}`,
    `y=${q(s.yColumn)}`,
    `error=${s.errorColumn !== undefined ? q(s.errorColumn) : "none"}`,
    `group=${s.groupColumn !== undefined ? q(s.groupColumn) : "none"}`,
  ];
  return `series ${i + 1}: ${parts.join(", ")}`;
}

/**
 * read_for_edit に出すチャートの要約（複数行。2 行目以降は字下げして返す）。
 * 設定は図の型の形（config / seriesStyle）で、系列の参照先ごとに表の名前と列名を添える。データの値は出さない
 */
export function describeChartForAi(block: any, blocks: any[]): string {
  const config = readChartConfig(block);
  const type = chartTypeFromConfig(config, { id: "current", version: "1", name: "current" });
  const lines: string[] = [];
  if (type) {
    const style = { config: type.config, seriesStyle: type.seriesStyle, ...(type.perSeries ? { perSeries: type.perSeries } : {}) };
    // 目印の文字などは利用者・他人のノート由来。見えない文字を除いて AI に渡す
    lines.push(stripInvisible(`style: ${JSON.stringify(style)}`));
  }
  // 注釈は図の型の外（データ座標なので型には入れない）。提案では「全部の置き換え」なので、今のものを見せる
  if (config.annotations && config.annotations.length > 0) {
    const shown = annotationsForAi(config.annotations);
    lines.push(
      `annotations (propose_chart_style replaces all of them: send the full list, including the ones to keep): ${stripInvisible(JSON.stringify(shown.items))}` +
        (shown.omitted > 0 ? ` — ${shown.omitted} more annotations are not shown here, so annotations cannot be replaced by a suggestion` : "")
    );
  }
  config.series.forEach((s, i) => lines.push(describeSeries(s, i)));
  const tables = resolveTables(blocks, config, isMediaExcludedFromAi);
  const done = new Set<string>();
  for (const s of config.series) {
    if (done.has(s.sourceBlockId)) continue;
    done.add(s.sourceBlockId);
    const info = tables.get(s.sourceBlockId);
    const idx = config.series.flatMap((x, i) => (x.sourceBlockId === s.sourceBlockId ? [i + 1] : []));
    if (!info) continue;
    const cols = info.columns.slice(0, MAX_COLUMNS).map(q).join(", ");
    const more = info.columns.length > MAX_COLUMNS ? `, … (+${info.columns.length - MAX_COLUMNS})` : "";
    lines.push(`table for series ${idx.join(", ")}: ${info.name ? q(info.name) : "(unnamed)"}, columns: [${cols}${more}]`);
  }
  // 弱いモデルは本文の書き換えの道具でチャートを直そうとする（実モデルで確認）。ここで道具を名指しする
  lines.push("to change this chart, use propose_chart_style (propose_edit cannot change a chart)");
  return lines.join("\n");
}

// ── 提案を作る ─────────────────────────────────────────

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 図の型の入力のうち、メタ情報（道具の中で補う・使わない）のキー */
const META_KEYS = new Set(["format", "formatVersion", "id", "version", "name", "description", "slots"]);

/** 入力にあって、読んだ後の型に残らなかったキー（許可リストにない・値が不正）を集める */
function droppedKeys(input: unknown, parsed: unknown, path: string, out: string[]): void {
  if (!isPlainObject(input)) return;
  const kept = isPlainObject(parsed) ? parsed : {};
  for (const key of Object.keys(input)) {
    if (path === "" && META_KEYS.has(key)) continue;
    // キー名は AI の入力。エラー文として AI に返すので、改行・制御文字を除いて短くする
    const at = path ? `${path}.${safeText(key)}` : safeText(key);
    if (!Object.prototype.hasOwnProperty.call(kept, key)) {
      out.push(at);
    } else if (isPlainObject(input[key])) {
      droppedKeys(input[key], ownGet(kept, key), at, out);
    }
  }
}

/**
 * AI が渡した図の型を読む（信頼しない入力）。文字列の JSON も受ける。id・name・version などは補い、slots は常に空にする。
 * 許可リストにない項目は黙って捨てずにエラーで返す。perSeries は系列の数まで
 */
function readFigureInput(
  input: unknown,
  seriesCount: number
): { ok: true; type: ChartFigureType } | { ok: false; error: string } {
  let figure: unknown = input;
  if (typeof figure === "string") {
    try {
      figure = JSON.parse(figure);
    } catch {
      return { ok: false, error: "figureType is not valid JSON." };
    }
  }
  if (figure === undefined || figure === null) figure = {};
  if (!isPlainObject(figure)) return { ok: false, error: "figureType must be an object." };
  const rawPerSeries = figure.perSeries;
  if (rawPerSeries !== undefined && (!Array.isArray(rawPerSeries) || rawPerSeries.length > seriesCount)) {
    return { ok: false, error: `perSeries must be an array with at most one item per existing series (${seriesCount}).` };
  }
  const raw = {
    ...figure,
    format: CHART_TYPE_FORMAT,
    formatVersion: CHART_TYPE_FORMAT_VERSION,
    id: "chat-suggestion",
    version: "1",
    name: "Chat suggestion",
    slots: [],
  };
  const type = parseChartType(raw);
  if (!type) return { ok: false, error: "figureType could not be read as a chart figure type. Check its shape and the lengths of its strings." };
  const dropped: string[] = [];
  droppedKeys(figure, type, "", dropped);
  // perSeries は要素ごとに見る（読んだ後は末尾の空が落ちるので、添え字で突き合わせる）
  if (Array.isArray(rawPerSeries)) {
    const kept = (type.perSeries ?? []) as unknown[];
    rawPerSeries.forEach((item, i) => {
      if (!isPlainObject(item)) dropped.push(`perSeries[${i}]`);
      else droppedKeys(item, kept[i] ?? {}, `perSeries[${i}]`, dropped);
    });
    const at = dropped.indexOf("perSeries");
    if (at >= 0) dropped.splice(at, 1);
  }
  // 目印は配列なので、要素ごとに見る（読めない要素・許可外のキーは黙って落とさずに返す）
  const rawConfig = isPlainObject(figure.config) ? figure.config : {};
  const rawMarks = rawConfig.marks;
  if (Array.isArray(rawMarks)) {
    if (rawMarks.length > CHART_MARKS_MAX) dropped.push(`config.marks (at most ${CHART_MARKS_MAX} items)`);
    const keptCount = type.config.marks?.length ?? 0;
    rawMarks.slice(0, CHART_MARKS_MAX).forEach((item, i) => {
      const extra = isPlainObject(item) ? Object.keys(item).filter((k) => !MARK_KEYS.has(k)) : [];
      if (extra.length > 0) dropped.push(...extra.map((k) => `config.marks[${i}].${safeText(k)}`));
    });
    if (keptCount < Math.min(rawMarks.length, CHART_MARKS_MAX)) {
      dropped.push("config.marks (each item needs kind x-line, y-line, x-band or y-band, a value, and `to` for a band)");
    } else {
      // 読めた要素でも、書いた項目の値が捨てられていれば返す（panelIndex の範囲外・axis が right 以外など）
      rawMarks.slice(0, CHART_MARKS_MAX).forEach((item, i) => {
        if (!isPlainObject(item)) return;
        const kept = parseChartMarks([item])[0] as Record<string, unknown> | undefined;
        for (const k of ["to", "label", "axis", "panelIndex", "color", "weight", "dash"]) {
          if (!Object.prototype.hasOwnProperty.call(item, k) || item[k] === undefined) continue;
          // 空の文字（文字なし）と、線に付けた帯の終わりは意味を持たないだけなので通す
          if (k === "label" && item[k] === "") continue;
          if (kept && !Object.prototype.hasOwnProperty.call(kept, k) && !(k === "to" && String(item.kind).endsWith("-line"))) {
            dropped.push(`config.marks[${i}].${k}`);
          }
        }
      });
    }
  }
  if (dropped.length > 0) {
    return {
      ok: false,
      error:
        `these figureType items are not supported or have a wrong value: ${dropped.join(", ")}. ` +
        "Use only the items shown in the chart's current style, with values of the same kind. " +
        "If the request cannot be expressed that way, tell the user it is not possible in Graphium right now.",
    };
  }

  return { ok: true, type };
}

const SERIES_KEYS = new Set(["index", "xColumn", "yColumn", "errorColumn", "groupColumn"]);
/** 系列の列のうち、空にして外せるもの（誤差の列・箱ひげ図のグループの列） */
const OPTIONAL_COLUMN_KEYS = ["errorColumn", "groupColumn"] as const;
type OptionalColumnKey = (typeof OPTIONAL_COLUMN_KEYS)[number];
const isOptionalColumnKey = (k: string): k is OptionalColumnKey => (OPTIONAL_COLUMN_KEYS as readonly string[]).includes(k);
type ColumnEdit = { xColumn?: string; yColumn?: string; errorColumn?: string | null; groupColumn?: string | null };
/** 目印の要素で書ける項目 */
const MARK_KEYS = new Set(["kind", "value", "to", "label", "axis", "panelIndex", "color", "weight", "dash"]);

/** notes = 注釈の消毒で落ちたもの（提案は作るが、AI に伝える） */
export type ChartStyleResult = { ok: true; before: string; after: string; notes?: string[] } | { ok: false; error: string };

/**
 * 提案の注釈を読む。注釈は図の型（見た目の型）には入れない（データ座標で、型は別のチャートへ当てられるため）ので、
 * 入力の `annotations` で受ける。弱いモデルが figureType.config.annotations に書いたときも拾う
 */
function takeAnnotationsInput(
  annotations: unknown,
  figureType: unknown
): { figureType: unknown; annotations: unknown } {
  if (annotations !== undefined && annotations !== null) return { figureType, annotations };
  let figure = figureType;
  if (typeof figure === "string") {
    try {
      figure = JSON.parse(figure);
    } catch {
      return { figureType, annotations: undefined };
    }
  }
  if (isPlainObject(figure) && isPlainObject(figure.config) && figure.config.annotations !== undefined) {
    const { annotations: moved, ...config } = figure.config;
    return { figureType: { ...figure, config }, annotations: moved };
  }
  return { figureType, annotations: undefined };
}

/**
 * AI の入力から、反映後のチャートの設定を作る。
 * block は read_for_edit で読んだチャートのブロック（今のもの）、blocks は文書全体（表の列名を引く）
 */
export function buildChartStyleChange(opts: {
  block: any;
  blocks: any[];
  figureType: unknown;
  series: unknown;
  /** 注釈（データ座標の文字・矢印・四角・円）。省略は「今のまま」。目印（marks）と同じく、渡せば今の注釈の全部の置き換え（[] で全部消す） */
  annotations?: unknown;
}): ChartStyleResult {
  const current = readChartConfig(opts.block);
  const before = serializeChartBlockConfig(current);

  const taken = takeAnnotationsInput(opts.annotations, opts.figureType);
  const read = readFigureInput(taken.figureType, current.series.length);
  if (!read.ok) return read;
  let offered: { annotations: ChartAnnotation[]; notes: string[] } | null = null;
  if (taken.annotations !== undefined && taken.annotations !== null) {
    const r = sanitizeOfferedAnnotations(taken.annotations);
    if (!r.ok) return r;
    // 今の注釈が AI に見せきれない量なら、置き換えは断る（見せなかった注釈が黙って消えるのを防ぐ）
    if (annotationsForAi(current.annotations ?? []).omitted > 0) {
      return { ok: false, error: "this chart has too many annotations to replace them in a suggestion. Tell the user to edit them in the chart." };
    }
    offered = r;
  }
  const type = read.type;
  // 系列の列: 今参照している表の列名にあるものだけ。系列の追加・削除・参照先の変更はできない
  const columnEdits = new Map<number, ColumnEdit>();
  if (opts.series !== undefined && opts.series !== null) {
    if (!Array.isArray(opts.series)) return { ok: false, error: "series must be an array." };
    const tables = resolveTables(opts.blocks, current, isMediaExcludedFromAi);
    for (const [n, item] of opts.series.entries()) {
      if (!isPlainObject(item)) return { ok: false, error: `series #${n + 1} must be an object.` };
      const extra = Object.keys(item).filter((k) => !SERIES_KEYS.has(k));
      if (extra.length > 0) {
        return {
          ok: false,
          error:
            `series #${n + 1} has unsupported keys: ${extra.join(", ")}. Only index, xColumn, yColumn, errorColumn and groupColumn are allowed; ` +
            "adding or removing series and changing which table a series reads are not possible.",
        };
      }
      const index = item.index;
      if (typeof index !== "number" || !Number.isInteger(index) || index < 1 || index > current.series.length) {
        return { ok: false, error: `series #${n + 1}: index must be a number from 1 to ${current.series.length} (existing series only; adding series is not possible).` };
      }
      if (columnEdits.has(index - 1)) return { ok: false, error: `series ${index} appears more than once.` };
      const columns = tables.get(current.series[index - 1].sourceBlockId)?.columns ?? [];
      const edit: ColumnEdit = {};
      for (const key of ["xColumn", "yColumn", ...OPTIONAL_COLUMN_KEYS] as const) {
        const v = item[key];
        if (v === undefined) continue;
        if (isOptionalColumnKey(key) && (v === null || v === "")) {
          edit[key] = null;
          continue;
        }
        if (typeof v !== "string" || v === "") return { ok: false, error: `series ${index}: ${key} must be a column name.` };
        const column = resolveColumn(columns, v);
        if (column === null) {
          return {
            ok: false,
            error: `series ${index}: ${key} ${q(v)} is not a column of the table this series reads (columns: ${columnList(columns) || "none known"}). Columns of other tables cannot be used.`,
          };
        }
        edit[key] = column;
      }
      columnEdits.set(index - 1, edit);
    }
  }

  // 図の型を当てる。列の手がかり（columnsBySource）は渡さず、自動の割り当てを止める
  const applied = applyChartType(current, type, new Map(), "en");
  const { figureType: _stamp, ...rest } = applied;
  const base: ChartBlockConfig = { ...rest, ...(current.figureType ? { figureType: current.figureType } : {}) };
  // 注釈は目印と同じく置き換え（足すだけにしない）: 足すだけだと、AI が消したい・直したい注釈に手が届かない。
  // 置き換えで今の注釈を消してしまう事故は、read_for_edit に今の注釈を出して「全部を送る」よう道具の説明で伝えて防ぎ、
  // カードの差分（追加・削除）で利用者が確かめる
  if (offered) {
    if (offered.annotations.length > 0) base.annotations = offered.annotations;
    else delete base.annotations;
  }
  const series = base.series.map((s, i): ChartSeriesConfig => {
    const edit = columnEdits.get(i);
    if (!edit) return s;
    const { errorColumn: _e, groupColumn: _g, ...withoutOptional } = s;
    const next: ChartSeriesConfig = { ...withoutOptional, ...(edit.xColumn !== undefined ? { xColumn: edit.xColumn } : {}), ...(edit.yColumn !== undefined ? { yColumn: edit.yColumn } : {}) };
    // 空で外す（null）・変える・今のまま、を列ごとに
    for (const key of OPTIONAL_COLUMN_KEYS) {
      if (edit[key] === null) continue;
      const v = edit[key] ?? s[key];
      if (v !== undefined) next[key] = v;
    }
    return next;
  });
  const after = serializeChartBlockConfig(parseChartBlockConfig(JSON.stringify({ ...base, series })));
  const notes = offered?.notes ?? [];
  if (after === serializeChartBlockConfig(current)) {
    return {
      ok: false,
      error: `this would not change the chart; it already looks like that.${notes.length > 0 ? ` (${notes.join("; ")})` : ""}`,
    };
  }
  return { ok: true, before, after, ...(notes.length > 0 ? { notes } : {}) };
}

// ── 新しいチャートを足す提案 ─────────────────────────────

const NEW_SERIES_KEYS = new Set(["sourceBlockId", "xColumn", "yColumn", "errorColumn", "groupColumn"]);

export type NewChartResult = { ok: true; config: string; notes?: string[] } | { ok: false; error: string };

/**
 * AI の入力から、新しいチャートの設定を作る。
 * series は「文書の中の表（ブロック ID）と、その表の列」。図の型は見た目だけ（列の自動割り当ては使わない）。
 * 作れるのは、ノートの中の表・データ表を参照するチャートだけ（素材を直接読む系列・名前・色・キャプションは作らない）
 */
export function buildNewChart(opts: { blocks: any[]; series: unknown; figureType: unknown; annotations?: unknown }): NewChartResult {
  if (!Array.isArray(opts.series) || opts.series.length === 0) return { ok: false, error: "series is required (at least one)." };
  if (opts.series.length > NEW_SOURCE_MAX_SERIES) return { ok: false, error: `at most ${NEW_SOURCE_MAX_SERIES} series.` };
  const tables = plottableTables(opts.blocks);
  const series: ChartSeriesConfig[] = [];
  for (const [n, item] of opts.series.entries()) {
    if (!isPlainObject(item)) return { ok: false, error: `series #${n + 1} must be an object.` };
    const extra = Object.keys(item).filter((k) => !NEW_SERIES_KEYS.has(k));
    if (extra.length > 0) return { ok: false, error: `series #${n + 1} has unsupported keys: ${extra.map(safeText).join(", ")}.` };
    const info = typeof item.sourceBlockId === "string" ? tables.get(item.sourceBlockId) : undefined;
    if (!info) return { ok: false, error: `series #${n + 1}: table is not a table in this note that a chart can read.` };
    const next: ChartSeriesConfig = { sourceBlockId: item.sourceBlockId as string, xColumn: "", yColumn: "" };
    for (const key of ["xColumn", "yColumn", ...OPTIONAL_COLUMN_KEYS] as const) {
      const v = item[key];
      if (isOptionalColumnKey(key) && (v === undefined || v === null || v === "")) continue;
      if (typeof v !== "string" || v === "") return { ok: false, error: `series #${n + 1}: ${key} must be a column name.` };
      const column = resolveColumn(info.columns, v);
      if (column === null) {
        return {
          ok: false,
          error: `series #${n + 1}: ${key} ${q(v)} is not a column of that table (columns: ${columnList(info.columns)}).`,
        };
      }
      next[key] = column;
    }
    series.push(next);
  }
  const taken = takeAnnotationsInput(opts.annotations, opts.figureType);
  const read = readFigureInput(taken.figureType, series.length);
  if (!read.ok) return read;
  let offered: { annotations: ChartAnnotation[]; notes: string[] } | null = null;
  if (taken.annotations !== undefined && taken.annotations !== null) {
    const r = sanitizeOfferedAnnotations(taken.annotations);
    if (!r.ok) return r;
    offered = r;
  }
  const base = parseChartBlockConfig(JSON.stringify({ ...DEFAULT_CHART_CONFIG, series }));
  const { figureType: _stamp, ...applied } = applyChartType(base, read.type, new Map(), "en");
  // 注釈は系列を組み直したあとに足す（新しいチャートには今の注釈が無いので、置き換えと足すは同じ）
  const withAnnotations = offered && offered.annotations.length > 0 ? { ...applied, annotations: offered.annotations } : applied;
  const config = serializeChartBlockConfig(parseChartBlockConfig(JSON.stringify(withAnnotations)));
  // 作った設定が、反映時の検証（validateNewChart）を通る形か確かめる
  if (validateNewChart(config, opts.blocks) === null) return { ok: false, error: "the chart could not be built from these items." };
  const notes = offered?.notes ?? [];
  return { ok: true, config, ...(notes.length > 0 ? { notes } : {}) };
}

/** 既定の設定に、系列の参照先と X・Y の列だけを入れた土台（新しいチャートの「何も変えていない形」） */
function newChartBase(after: ChartBlockConfig): ChartBlockConfig {
  const series = after.series.map((s) => ({ sourceBlockId: s.sourceBlockId, xColumn: s.xColumn, yColumn: s.yColumn }));
  return parseChartBlockConfig(JSON.stringify({ ...DEFAULT_CHART_CONFIG, series }));
}

/**
 * 新しいチャートの設定（保存された案。信頼しない）を、反映の前に検証する。通れば正規化した設定の文字列、だめなら null。
 * - 系列は 1〜上限。参照先はどれも、今の文書にある表・データ表（素材を直接読む系列は不可）
 * - 列は、その表に今ある列だけ
 * - それ以外は、既定の設定に「図の型の許可リスト・系列の見た目の許可キー」だけを重ねた形と一致すること
 *   （名前・色・キャプション・図の型の記録・素材などが紛れていれば通さない）
 */
export function validateNewChart(configRaw: string, blocks: any[]): string | null {
  let after: ChartBlockConfig;
  try {
    after = parseChartBlockConfig(configRaw);
  } catch {
    return null;
  }
  if (after.series.length === 0 || after.series.length > NEW_SOURCE_MAX_SERIES) return null;
  const tables = plottableTables(blocks);
  for (const s of after.series) {
    const info = tables.get(s.sourceBlockId);
    if (!info || assetFileIdFromKey(s.sourceBlockId) !== null) return null;
    for (const k of ["xColumn", "yColumn", ...OPTIONAL_COLUMN_KEYS] as const) {
      const v = s[k];
      if (isOptionalColumnKey(k) && v === undefined) continue;
      if (typeof v !== "string" || !info.columns.includes(v)) return null;
    }
  }
  const candidate = serializeChartBlockConfig(projectAllowed(newChartBase(after), after));
  return candidate === serializeChartBlockConfig(after) ? candidate : null;
}

/** 新しいチャートが参照する表のブロック ID（置く場所の検証に使う） */
export function newChartSourceIds(configRaw: string): string[] {
  try {
    return [...new Set(parseChartBlockConfig(configRaw).series.map((s) => s.sourceBlockId))];
  } catch {
    return [];
  }
}

/** 新しいチャートのカードの中身: 系列ごとの列と、既定から変わる見た目 */
export type NewChartSummary = {
  series: Array<{ label: string; sourceBlockId: string; x: string; y: string; error?: string; group?: string }>;
  settings: ChartChangeLine[];
};

export function summarizeNewChart(configRaw: string, t: T): NewChartSummary {
  const after = parseChartBlockConfig(configRaw);
  const before = serializeChartBlockConfig(newChartBase(after));
  return {
    series: after.series.map((s, i) => ({
      label: t("editProposal.chartSeries", { n: String(i + 1) }),
      sourceBlockId: s.sourceBlockId,
      x: s.xColumn,
      y: s.yColumn,
      ...(s.errorColumn !== undefined ? { error: s.errorColumn } : {}),
      ...(s.groupColumn !== undefined ? { group: s.groupColumn } : {}),
    })),
    // 誤差の列は series の行に出すので、ここでは見た目の行だけを残す
    settings: summarizeChartChange(before, configRaw, t).filter((l) => !l.column),
  };
}

/** 読んだ時点と今のチャートの設定が同じか（読んだ後に変わっていたら、読み直させる） */
export function sameChartConfig(a: string, b: string): boolean {
  return serializeChartBlockConfig(parseChartBlockConfig(a)) === serializeChartBlockConfig(parseChartBlockConfig(b));
}

/** 系列に写してよい見た目の項目（図の型の seriesStyle の許可キーと、perSeries だけが書ける Y 軸の左右） */
const SERIES_STYLE_KEYS = [...CHART_TYPE_SERIES_STYLE_KEYS, "axis"] as const;

/**
 * 今の設定を土台に、after から「図の型の許可リストの設定」「系列の見た目の許可キー」「系列の列」だけを写した候補を作る。
 * label・color・axis・scale・caption・widthRatio・panelAxes・参照先などは今のまま。
 * panelIndex は枠の分割を当てたときの振り分け（applyChartType の規則）だけ許す。
 * 反映の検証（候補が after と一致するか）とカードの要約の両方がこれを使う（構築時と同じ保証）
 */
function projectAllowed(current: ChartBlockConfig, after: ChartBlockConfig): ChartBlockConfig {
  const type = chartTypeFromConfig(after, { id: "chat-suggestion", version: "1", name: "Chat suggestion" });
  // 枠の分割は既定のとき型に含まれないので、after の値を明示して重ねる（1 × 1 に戻す提案も通すため）
  const overlaid = type
    ? applyChartType(
        current,
        // 目印も既定（無し）のとき型に含まれないので、after の値を明示する（全部消す提案も通すため）
        { ...type, slots: [], seriesStyle: {}, config: { ...type.config, panels: after.panels, marks: after.marks ?? [] } },
        new Map(),
        "en"
      )
    : current;
  const { figureType: _stamp, ...rest } = overlaid;
  const series = current.series.map((s, i): ChartSeriesConfig => {
    const a = after.series[i];
    if (!a) return s;
    const next: Record<string, unknown> = { ...s };
    for (const k of SERIES_STYLE_KEYS) {
      if (a[k] !== undefined) next[k] = a[k];
      else delete next[k];
    }
    // 枠の振り分け（panelIndex）は、同じ規則で作った overlaid の値だけを許す
    const o = overlaid.series[i];
    if (o?.panelIndex !== undefined) next.panelIndex = o.panelIndex;
    else delete next.panelIndex;
    next.xColumn = a.xColumn;
    next.yColumn = a.yColumn;
    for (const k of OPTIONAL_COLUMN_KEYS) {
      if (a[k] !== undefined) next[k] = a[k];
      else delete next[k];
    }
    return next as ChartSeriesConfig;
  });
  const base: ChartBlockConfig = { ...rest, ...(current.figureType ? { figureType: current.figureType } : {}) };
  // 注釈: after の値（読み込みの関所を通った形）をそのまま許す。無ければ消す提案（目印と同じ置き換え）
  if (after.annotations && after.annotations.length > 0) base.annotations = after.annotations;
  else delete base.annotations;
  return parseChartBlockConfig(JSON.stringify({ ...base, series }));
}

export { rawConfigOf as chartRawConfig, findBlock as findBlockById };

// ── 当てる ────────────────────────────────────────────

export type ChartApplyResult = { ok: true } | { ok: false; reason: "stale" | "not_rewritable" };

/**
 * チャートのブロック（コピー済みの木の中のもの）に提案を当てる。props.config だけを置き換える。
 * 今の設定が before と違えば stale。after が系列の数・参照先・素材を変えていれば当てない（保存された案も信頼しない）
 */
export function applyChartChange(target: any, change: { before: string; after?: string }, blocks: any[]): ChartApplyResult {
  if (target?.type !== CHART_BLOCK_TYPE || typeof change.after !== "string") return { ok: false, reason: "not_rewritable" };
  const legacyId = String(target.props?.sourceBlockId ?? "");
  const current = readChartConfig(target);
  const before = serializeChartBlockConfig(parseChartBlockConfig(change.before, legacyId));
  if (serializeChartBlockConfig(current) !== before) return { ok: false, reason: "stale" };
  const after = parseChartBlockConfig(change.after, legacyId);
  // 保存・取り込んだ案も信頼しない: 許可された項目だけを写した候補が after と一致しなければ当てない
  const candidate = projectAllowed(current, after);
  if (serializeChartBlockConfig(candidate) !== serializeChartBlockConfig(after)) return { ok: false, reason: "not_rewritable" };
  // 変わる列は、反映時点でその系列の参照先の表に実在するものだけ
  const tables = resolveTables(blocks, current);
  for (const [i, s] of candidate.series.entries()) {
    const cur = current.series[i];
    const cols = tables.get(s.sourceBlockId)?.columns ?? [];
    for (const k of ["xColumn", "yColumn", ...OPTIONAL_COLUMN_KEYS] as const) {
      const v = s[k];
      if (v !== undefined && v !== cur[k] && !cols.includes(v)) return { ok: false, reason: "not_rewritable" };
    }
  }
  target.props = { ...(target.props ?? {}), config: serializeChartBlockConfig(candidate) };
  return { ok: true };
}

// ── カードの「変わる点」 ────────────────────────────────

/** 1 行の変わる点。column = 列の割り当ての変更（カードで目立たせる） */
export type ChartChangeLine =
  | { kind: "change"; label: string; from: string; to: string; column: boolean }
  | { kind: "note"; text: string; column: false };

type T = (key: string, params?: Record<string, string>) => string;

const CHART_TYPE_KEYS: Record<string, string> = {
  line: "chart.typeLine",
  bar: "chart.typeBar",
  scatter: "chart.typeScatter",
  histogram: "chart.typeHistogram",
  box: "chart.typeBox",
};
const LEGEND_POS_KEYS: Record<string, string> = {
  "top-left": "chart.posTopLeft",
  "top-right": "chart.posTopRight",
  bottom: "chart.posBottom",
  "inside-top-left": "chart.posInsideTopLeft",
  "inside-top-right": "chart.posInsideTopRight",
  "inside-bottom-left": "chart.posInsideBottomLeft",
  "inside-bottom-right": "chart.posInsideBottomRight",
};
const ASPECT_KEYS: Record<string, string> = {
  standard: "chart.aspectStandard",
  golden: "chart.aspectGolden",
  wide: "chart.aspectWide",
  panorama: "chart.aspectPanorama",
  ultrawide: "chart.aspectUltrawide",
  spectrum: "chart.aspectSpectrum",
  square: "chart.aspectSquare",
};
const KIND_KEYS: Record<string, string> = {
  auto: "chart.kindAuto",
  time: "chart.kindTime",
  value: "chart.kindValue",
  category: "chart.kindCategory",
};
const MARK_KIND_KEYS: Record<ChartMark["kind"], string> = ownTable({
  "x-line": "chart.markXLine",
  "y-line": "chart.markYLine",
  "x-band": "chart.markXBand",
  "y-band": "chart.markYBand",
});
const LINE_TYPE_KEYS: Record<string, string> = { solid: "chart.lineSolid", dashed: "chart.lineDashed", dotted: "chart.lineDotted" };
const LEVEL_KEYS: Record<string, string> = { thin: "chart.widthThin", medium: "chart.sizeMedium", thick: "chart.widthThick" };
const SIZE_KEYS: Record<string, string> = { small: "chart.sizeSmall", medium: "chart.sizeMedium", large: "chart.sizeLarge" };
const BAR_WIDTH_KEYS: Record<string, string> = {
  auto: "chart.barWidthAuto",
  line: "chart.barLine",
  narrow: "chart.barNarrow",
  medium: "chart.sizeMedium",
  wide: "chart.barWide",
};
const CONNECT_KEYS: Record<string, string> = { x: "chart.connectX", data: "chart.connectData" };
const ORIENT_KEYS: Record<string, string> = { horizontal: "chart.orientHorizontal", vertical: "chart.orientVertical" };
const PANEL_POS_KEYS: Record<string, string> = {
  "top-left": "chart.panelPosTopLeft",
  "top-right": "chart.panelPosTopRight",
  "bottom-left": "chart.panelPosBottomLeft",
  "bottom-right": "chart.panelPosBottomRight",
};
const SYMBOL_KEYS: Record<string, string> = {
  circle: "chart.symbolCircle",
  emptyCircle: "chart.symbolEmptyCircle",
  rect: "chart.symbolRect",
  emptyRect: "chart.symbolEmptyRect",
  triangle: "chart.symbolTriangle",
  emptyTriangle: "chart.symbolEmptyTriangle",
  diamond: "chart.symbolDiamond",
  emptyDiamond: "chart.symbolEmptyDiamond",
};

/** 注釈 1 件の短い呼び名（文字はその文字、図形は種類）。差分の行に出す */
function annotationBrief(a: ChartAnnotation, t: T): string {
  if (a.kind === "text") {
    // 見えない文字を除いてから見せる（カードの見た目と中身をずらさせない）
    const one = stripInvisible(a.text).replace(/\s+/g, " ").trim();
    return one.length > 20 ? `${one.slice(0, 20)}…` : one;
  }
  // 図形は、データを覆う提案（白・黒の塗りつぶしなど）に気づけるよう、種類・色・塗り・横の範囲まで出す
  const coord = (c: ChartCoord): string => (typeof c === "number" ? String(Number(c.toPrecision(4))) : stripInvisible(c.cat).slice(0, 15));
  const kind = t(a.kind === "arrow" ? "editProposal.chartAnnArrow" : a.kind === "rect" ? "editProposal.chartAnnRect" : "editProposal.chartAnnEllipse");
  const fill = a.kind !== "arrow" && a.fill ? ` ${t(a.fill === "solid" ? "editProposal.chartAnnSolid" : "editProposal.chartAnnTint")}` : "";
  return `${kind} ${a.color}${fill} x ${coord(a.from.x)}〜${coord(a.to.x)}`;
}

/**
 * 注釈の変化を 1 行にする（例「注釈: 3 件 → 5 件（追加: (111), MgO）」）。
 * 中身（id を除く）で突き合わせる。直した注釈は「削除」と「追加」の両方に出る。文字は AI・利用者由来なので
 * 翻訳テンプレートには差し込まず、値の側に並べる
 */
function annotationLines(
  before: readonly ChartAnnotation[],
  after: readonly ChartAnnotation[],
  t: T,
  push: (label: string, from: string, to: string) => void
): void {
  const key = (a: ChartAnnotation) => JSON.stringify({ ...a, id: undefined });
  if (JSON.stringify(before.map(key)) === JSON.stringify(after.map(key))) return;
  const diff = (xs: readonly ChartAnnotation[], ys: readonly ChartAnnotation[]) => {
    const pool = new Map<string, number>();
    for (const y of ys) pool.set(key(y), (pool.get(key(y)) ?? 0) + 1);
    return xs.filter((x) => {
      const n = pool.get(key(x)) ?? 0;
      if (n > 0) pool.set(key(x), n - 1);
      return n === 0;
    });
  };
  const SHOWN = 5;
  const list = (xs: ChartAnnotation[]) => {
    const names = xs.slice(0, SHOWN).map((a) => annotationBrief(a, t));
    return xs.length > SHOWN ? [...names, `…+${xs.length - SHOWN}`].join(t("editProposal.chartAnnSep")) : names.join(t("editProposal.chartAnnSep"));
  };
  const parts: string[] = [];
  const added = diff(after, before);
  const removed = diff(before, after);
  if (added.length > 0) parts.push(`${t("editProposal.chartAnnAdded")}: ${list(added)}`);
  if (removed.length > 0) parts.push(`${t("editProposal.chartAnnRemoved")}: ${list(removed)}`);
  const count = (n: number) => t("editProposal.chartAnnCount", { n: String(n) });
  push(
    t("editProposal.chartAnnotations"),
    count(before.length),
    `${count(after.length)}${parts.length > 0 ? ` (${parts.join("; ")})` : ""}`
  );
}

/** 変わる点の行を作る（値は文字列として返す。描く側は必ずテキストとして描く） */
export function summarizeChartChange(beforeRaw: string, afterRaw: string, t: T): ChartChangeLine[] {
  const before = parseChartBlockConfig(beforeRaw);
  // 反映と同じ候補との差を出す（許可された項目以外の変更は、反映が断るので要約にも出さない）
  const after = projectAllowed(before, parseChartBlockConfig(afterRaw));
  const lines: ChartChangeLine[] = [];
  const auto = t("chart.autoPlaceholder");
  const on = (v: boolean | undefined) => t(v ? "editProposal.chartOn" : "editProposal.chartOff");
  const mapped = (keys: Record<string, string>, fallback?: string) => (v: string | undefined) => {
    const k = ownGet(keys, v ?? fallback ?? "")!;
    return k ? t(k) : (v ?? auto);
  };
  const of = (a: string, b: string) => t("editProposal.chartOf", { a, b });
  // 自由に書ける文字（軸名・範囲）: 空は「自動」。値が「自動」の表示と同じ文字なら引用符で区別する
  //（同じ表示だと変更が要約から消えたまま当たる）
  const free = (v: string | undefined) => (!v ? auto : v === auto ? `"${v}"` : v);
  const push = (label: string, from: string, to: string, column = false) => {
    // 値（利用者・AI 由来の文字）は翻訳テンプレートに差し込まず、描く側が別のテキストとして並べる
    if (from !== to) lines.push({ kind: "change", label, from, to, column });
  };

  push(t("chart.sectionType"), mapped(CHART_TYPE_KEYS)(before.chartType), mapped(CHART_TYPE_KEYS)(after.chartType));

  const axes = [
    { name: t("chart.xAxis"), nameKey: "xAxisName", min: "xMin", max: "xMax", detail: "xAxisDetail" },
    { name: t("chart.yAxis"), nameKey: "yAxisName", min: "yMin", max: "yMax", detail: "yAxisDetail" },
    { name: t("chart.yAxisRight"), nameKey: "yRightAxisName", min: "yRightMin", max: "yRightMax", detail: "yRightAxisDetail" },
  ] as const;
  for (const ax of axes) {
    const b = before as unknown as Record<string, string>;
    const a = after as unknown as Record<string, string>;
    push(of(ax.name, t("chart.axisName")), free(b[ax.nameKey]), free(a[ax.nameKey]));
    const range = (c: Record<string, string>) => `${free(c[ax.min])}〜${free(c[ax.max])}`;
    push(of(ax.name, t("chart.minMax")), range(b), range(a));
    const bd: AxisDetail = (before as any)[ax.detail];
    const ad: AxisDetail = (after as any)[ax.detail];
    const flag = (key: "show" | "showLine" | "showTicks" | "showLabels" | "showGrid" | "inverse" | "log", labelKey: string) =>
      push(of(ax.name, t(labelKey)), on(bd[key]), on(ad[key]));
    flag("show", "chart.axisShow");
    flag("showLine", "chart.axisLineShow");
    flag("showTicks", "chart.ticksShow");
    flag("showLabels", "chart.tickLabelsShow");
    flag("showGrid", "chart.gridShow");
    flag("inverse", "chart.axisInverse");
    flag("log", "chart.axisLog");
    const inside = (v: boolean) => t(v ? "chart.tickInside" : "chart.tickOutside");
    push(of(ax.name, t("chart.tickKind")), inside(bd.tickInside), inside(ad.tickInside));
    const rot = (v: number | null) => (v === null ? t("chart.rotateNone") : String(v));
    push(of(ax.name, t("chart.tickLabelRotate")), rot(bd.labelRotate), rot(ad.labelRotate));
  }
  push(of(t("chart.xAxis"), t("chart.axisKind")), mapped(KIND_KEYS)(before.xAxisKind), mapped(KIND_KEYS)(after.xAxisKind));

  push(t("chart.aspect"), mapped(ASPECT_KEYS)(before.aspect), mapped(ASPECT_KEYS)(after.aspect));
  push(t("chart.legend"), on(before.showLegend), on(after.showLegend));
  push(t("chart.legendPosition"), mapped(LEGEND_POS_KEYS)(before.legendPosition), mapped(LEGEND_POS_KEYS)(after.legendPosition));
  push(t("chart.legendOrient"), mapped(ORIENT_KEYS)(before.legendOrient), mapped(ORIENT_KEYS)(after.legendOrient));
  push(t("chart.frame"), on(before.showFrame), on(after.showFrame));
  push(t("chart.equalAspect"), on(before.equalAspect), on(after.equalAspect));
  // 枠の分割: 行 × 列と、つなげる・記号
  const bp = before.panels;
  const ap = after.panels;
  const panelsLabel = t("editProposal.chartPanels");
  push(panelsLabel, `${bp.rows} × ${bp.cols}`, `${ap.rows} × ${ap.cols}`);
  push(of(panelsLabel, t("chart.panelJoinVertical")), on(bp.joinVertical), on(ap.joinVertical));
  push(of(panelsLabel, t("chart.panelJoinHorizontal")), on(bp.joinHorizontal), on(ap.joinHorizontal));
  push(of(panelsLabel, t("chart.panelLabels")), on(bp.showPanelLabels), on(ap.showPanelLabels));
  push(of(panelsLabel, t("chart.panelLabelPosition")), mapped(PANEL_POS_KEYS)(bp.labelPosition), mapped(PANEL_POS_KEYS)(ap.labelPosition));
  if (before.stack.enabled !== after.stack.enabled) {
    push(t("editProposal.chartStack"), on(before.stack.enabled), on(after.stack.enabled));
  } else if (JSON.stringify(before.stack) !== JSON.stringify(after.stack)) {
    lines.push({ kind: "note", text: t("editProposal.chartStackDetail"), column: false });
  }

  // 目印: 1 つずつ「種類 値（〜値）: 文字」で並べる。値と文字は AI の入力なので、テンプレートに差し込まず値の側に置く
  // 右の軸・枠の指定も文字にする（ここに出ない項目は、カードに出ないまま変わってしまう）
  const markText = (m: ChartMark) => {
    const range = m.to !== undefined ? `${m.value}〜${m.to}` : m.value;
    const where = [
      ...(m.axis === "right" ? [t("chart.axisRight")] : []),
      ...(m.panelIndex !== undefined ? [t("chart.panelName", { n: String(m.panelIndex + 1) })] : []),
      // 見た目（色・太さ・実線）。差分に出ないまま変わらないよう文字にする
      ...(m.color ? [t(`imageAnnotations.color.${m.color}` as any)] : []),
      ...(m.weight ? [t(m.weight === "thin" ? "imageAnnotations.style.thin" : "imageAnnotations.style.bold")] : []),
      ...(m.dash === "solid" ? [t("imageAnnotations.style.solid")] : []),
    ];
    return `${t(MARK_KIND_KEYS[m.kind])} ${range}${where.length > 0 ? ` (${where.join(", ")})` : ""}${m.label ? `: ${m.label}` : ""}`;
  };
  const marksOf = (c: ChartBlockConfig) => (c.marks ?? []).map(markText).join(" / ") || t("chart.marksNone");
  push(t("chart.marks"), marksOf(before), marksOf(after));
  annotationLines(before.annotations ?? [], after.annotations ?? [], t, push);

  // 系列ごとの見た目: 同じ変更が全系列に入るときは 1 行にまとめる
  type StyleField = {
    key: keyof ChartSeriesConfig;
    label: string;
    show: (v: unknown) => string;
  };
  const fields: StyleField[] = [
    { key: "type", label: t("chart.seriesType"), show: (v) => (v === undefined ? t("chart.typeFollowChart") : mapped(CHART_TYPE_KEYS)(v as string)) },
    { key: "lineType", label: t("chart.lineType"), show: (v) => mapped(LINE_TYPE_KEYS, "solid")(v as string | undefined) },
    { key: "lineWidth", label: t("chart.lineWidth"), show: (v) => mapped(LEVEL_KEYS, "medium")(v as string | undefined) },
    { key: "showSymbol", label: t("chart.showSymbol"), show: (v) => on(v === undefined ? true : (v as boolean)) },
    { key: "symbol", label: t("chart.symbolShape"), show: (v) => mapped(SYMBOL_KEYS)(v as string | undefined) },
    { key: "symbolSize", label: t("chart.symbolSize"), show: (v) => mapped(SIZE_KEYS, "medium")(v as string | undefined) },
    { key: "barWidth", label: t("chart.barWidth"), show: (v) => mapped(BAR_WIDTH_KEYS, "auto")(v as string | undefined) },
    { key: "connect", label: t("chart.connect"), show: (v) => mapped(CONNECT_KEYS, "x")(v as string | undefined) },
    { key: "step", label: t("chart.step"), show: (v) => on(v as boolean | undefined) },
    { key: "area", label: t("chart.area"), show: (v) => on(v as boolean | undefined) },
    { key: "stacked", label: t("chart.stacked"), show: (v) => on(v as boolean | undefined) },
    { key: "fit", label: t("chart.fitLine"), show: (v) => on(v === "linear") },
    { key: "axis", label: t("chart.seriesAxis"), show: (v) => t(v === "right" ? "chart.axisRight" : "chart.axisLeft") },
  ];
  const count = Math.min(before.series.length, after.series.length);
  const seriesName = (idxs: number[]) =>
    idxs.length === count && count > 1
      ? t("editProposal.chartAllSeries")
      : t("editProposal.chartSeries", { n: idxs.map((i) => i + 1).join(", ") });
  const groups = new Map<string, { field: StyleField; from: string; to: string; idxs: number[] }>();
  for (let i = 0; i < count; i++) {
    for (const f of fields) {
      const from = f.show(before.series[i][f.key]);
      const to = f.show(after.series[i][f.key]);
      if (from === to) continue;
      const id = JSON.stringify([f.key, from, to]);
      const g = groups.get(id) ?? { field: f, from, to, idxs: [] };
      g.idxs.push(i);
      groups.set(id, g);
    }
  }
  for (const g of groups.values()) push(of(seriesName(g.idxs), g.field.label), g.from, g.to);

  // 枠の振り分け: 系列ごとに枠が変わったら出す（枠の番号は 1 始まり。未指定は 1）
  for (let i = 0; i < count; i++) {
    const name = t("editProposal.chartSeries", { n: String(i + 1) });
    push(
      of(name, t("chart.panelTarget")),
      String((before.series[i].panelIndex ?? 0) + 1),
      String((after.series[i].panelIndex ?? 0) + 1)
    );
  }

  // 列の割り当て: 系列ごとに別の行で出す（目立たせる）
  const none = t("chart.errorColumnNone");
  for (let i = 0; i < count; i++) {
    const name = t("editProposal.chartSeries", { n: String(i + 1) });
    const b = before.series[i];
    const a = after.series[i];
    push(of(name, t("editProposal.chartColX")), b.xColumn, a.xColumn, true);
    push(of(name, t("editProposal.chartColY")), b.yColumn, a.yColumn, true);
    push(of(name, t("chart.errorColumn")), b.errorColumn ?? none, a.errorColumn ?? none, true);
    push(of(name, t("chart.boxGroup")), b.groupColumn ?? none, a.groupColumn ?? none, true);
  }
  return lines;
}

// ── カードの実物の図（ChartPreview に渡す表） ─────────────────────

/** 図を描く表 1 つ（blocks/chart/preview.tsx の ChartPreviewTable と同じ形） */
export type ChartCardTable = { id: string; label: string; data: { headers: string[]; rows: string[][] } };

/**
 * カードで案の図を描くための表を、今の文書から集める（系列が参照するものだけ）。
 * 素材の CSV（asset:）は手元に読み込み済みとは限らないので含めない（含まれない系列は描かれない）。
 * 表の名前はチャートの設定パネルと同じ（表示名 → データ表の名前）
 */
export function chartCardTables(blocks: any[], configRaws: string[]): ChartCardTable[] {
  const ids = new Set<string>();
  for (const raw of configRaws) {
    try {
      for (const s of parseChartBlockConfig(raw).series) if (assetFileIdFromKey(s.sourceBlockId) === null) ids.add(s.sourceBlockId);
    } catch {
      // 読めない案は図を描かない（カードは文字の要約に戻る）
    }
  }
  if (ids.size === 0) return [];
  const names = computeTableDisplayNames(blocks, () => "");
  const out: ChartCardTable[] = [];
  for (const id of ids) {
    const block = findBlock(blocks, id);
    if (!block) continue;
    let data: { headers: string[]; rows: string[][] } | null = null;
    try {
      const table = readTableData(block) ?? peekDataTableFromBlock(block);
      data = table ? withUniqueHeaders(table) : null;
    } catch {
      data = null;
    }
    if (!data) continue;
    out.push({ id, label: names.get(id) || dataTableDisplayNameOf(block) || "", data });
  }
  return out;
}

/** 新しいチャートの案（op: "block"）の after から、チャートの設定の文字列を取り出す。チャートでなければ null */
export function newChartConfigOf(after: string | undefined): string | null {
  if (typeof after !== "string") return null;
  try {
    const raw = JSON.parse(after) as { type?: unknown; props?: { config?: unknown } };
    return raw?.type === CHART_BLOCK_TYPE && typeof raw.props?.config === "string" ? raw.props.config : null;
  } catch {
    return null;
  }
}

/** 新しいチャートの案の after を、選び直した設定で作り直す */
export function withNewChartConfig(after: string, configRaw: string): string {
  const raw = JSON.parse(after) as { type: string; props: Record<string, unknown> };
  return JSON.stringify({ ...raw, props: { ...raw.props, config: configRaw } });
}
