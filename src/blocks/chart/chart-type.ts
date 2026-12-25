// 図の型（chart figure type）— 分野ごとの「図の作法」を 1 つの JSON にしたもの
//
// 例: 横軸を逆向きにして、マーカーなしの細い線で描く、など。
// 型が持つのは「見た目と軸の設定」「系列の見た目」「列の自動割り当てのヒント」だけで、
// データへの参照（系列の参照先・素材・キャプション・枠の分割）は持たない。
// 列の自動割り当ては「足すだけ」: 既存の系列は消さず・差し替えず、色・名前・列もそのまま。
// 他人が作った JSON を読み込むので、入力は信頼しない:
// - 文字列は制御文字・改行・双方向制御文字を除いて読む（表示の乗っ取り対策）。
// - 受け取るキーは許可リストで決める（それ以外は黙って捨てる）。値は 1 つずつ検証して、
//   型が違うものは捨てる。結果は許可リストの明示コピーで組み立てるので、
//   `__proto__` / `constructor` のようなキーで汚染されない。
// - 文字列・配列には長さの上限を置く。構造そのものが壊れている（format・id・name など）
//   ものと、上限を超えるものは型ごと読み込まない（null）。

import {
  BAR_WIDTHS,
  CHART_TYPES,
  LEGEND_POSITIONS,
  LINE_TYPES,
  LINE_WIDTHS,
  STACK_GAP_RANGE,
  STACK_LABEL_POSITIONS,
  SERIES_TYPES,
  SERIES_CONNECTS,
  SYMBOL_SHAPES,
  SYMBOL_SIZES,
  FIGURE_TYPE_ID_PATTERN,
  NEW_SOURCE_MAX_SERIES,
  DEFAULT_PANELS_CONFIG,
  PANEL_SPLIT_RANGE,
  parseChartBlockConfig,
  stripControlChars,
  type AxisDetail,
  type ChartBlockConfig,
  type ChartSeriesConfig,
  type PanelsConfig,
  type StackConfig,
  parseChartMarks,
  SERIES_FITS,
  type ChartMark,
} from "./chart-config";
import { CHART_ASPECT_RATIOS } from "./chart-theme";

export const CHART_TYPE_FORMAT = "graphium-chart-type";
export const CHART_TYPE_FORMAT_VERSION = 1;

const LIMITS = {
  id: 64,
  version: 32,
  name: 120,
  description: 500,
  label: 120,
  match: 60,
  matchCount: 20,
  slots: 8,
  perSeries: 8,
  axisName: 200,
  range: 40,
} as const;

const ID_PATTERN = FIGURE_TYPE_ID_PATTERN;

/** 言語ごとの文字列（en が基準。無い言語は en に落ちる） */
export type LocalizedText = { en: string; ja: string };

/**
 * 列の割り当て枠。x は 1 列、y は multiple のとき複数列、error は誤差の列（系列が 1 本の参照先だけ）、
 * group は箱ひげ図で箱を分ける列（この役を知らない古いアプリは、この役を持つ型を読めない）
 */
export type ChartTypeSlot = {
  role: "x" | "y" | "error" | "group";
  label: LocalizedText;
  /** 列名に含まれる語（大文字小文字・空白・記号を無視して比べる） */
  match: string[];
  multiple?: boolean;
};

/** 型が重ねられる設定（許可リスト）。軸の詳細・オフセット表示は部分指定 */
export type ChartTypeConfig = {
  chartType?: ChartBlockConfig["chartType"];
  xAxisName?: string;
  yAxisName?: string;
  yRightAxisName?: string;
  xAxisKind?: ChartBlockConfig["xAxisKind"];
  xMin?: string;
  xMax?: string;
  yMin?: string;
  yMax?: string;
  yRightMin?: string;
  yRightMax?: string;
  aspect?: ChartBlockConfig["aspect"];
  showLegend?: boolean;
  legendPosition?: ChartBlockConfig["legendPosition"];
  legendOrient?: ChartBlockConfig["legendOrient"];
  showFrame?: boolean;
  equalAspect?: boolean;
  xAxisDetail?: Partial<AxisDetail>;
  yAxisDetail?: Partial<AxisDetail>;
  yRightAxisDetail?: Partial<AxisDetail>;
  stack?: Partial<StackConfig>;
  /** 枠の分割（6 項目だけ。枠ごとの軸・段・凡例の位置は型に含めない） */
  panels?: Partial<PanelsConfig>;
  /** 図に重ねる目印（基準線・帯・注記）。当てると今の目印を置き換える（空配列で消す） */
  marks?: ChartMark[];
};

/** 型が系列に当てる見た目（許可リスト） */
export type ChartTypeSeriesStyle = Pick<
  ChartSeriesConfig,
  | "lineType"
  | "lineWidth"
  | "showSymbol"
  | "symbol"
  | "symbolSize"
  | "barWidth"
  | "type"
  | "connect"
  | "step"
  | "area"
  | "stacked"
  | "fit"
>;

/**
 * 並び順で系列ごとに重ねる見た目（要素 i が系列 i+1）。seriesStyle の上に重なる。
 * 系列ごとにだけ意味がある Y 軸の左右（axis）もここで書ける。
 * 例: 2 本目を右の軸・線にする = [{}, { axis: "right", type: "line" }]
 */
export type ChartTypePerSeriesStyle = ChartTypeSeriesStyle & Pick<ChartSeriesConfig, "axis">;

/** 系列の見た目の許可キー（seriesStyle と perSeries で共通） */
export const CHART_TYPE_SERIES_STYLE_KEYS = [
  "lineType", "lineWidth", "showSymbol", "symbol", "symbolSize", "barWidth", "type", "connect", "step", "area", "stacked", "fit",
] as const;

export type ChartFigureType = {
  format: typeof CHART_TYPE_FORMAT;
  formatVersion: typeof CHART_TYPE_FORMAT_VERSION;
  id: string;
  version: string;
  name: LocalizedText;
  description?: LocalizedText;
  slots: ChartTypeSlot[];
  config: ChartTypeConfig;
  seriesStyle: ChartTypeSeriesStyle;
  /** 系列ごとの上書き（並び順）。無ければ全系列が seriesStyle のまま */
  perSeries?: ChartTypePerSeriesStyle[];
};

// ── 検証 ─────────────────────────────────────────────────────────

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 自分のプロパティだけを読む（プロトタイプ上の値を拾わない） */
function own(obj: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function oneOf<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

/** 言語ごとの文字列を読む。文字列 1 つでも可。上限を超えたら null。en / ja の片方だけなら他方に写す */
function parseLocalized(raw: unknown, max: number, required: boolean): LocalizedText | null | undefined {
  if (raw === undefined) return required ? null : undefined;
  let en: unknown;
  let ja: unknown;
  if (typeof raw === "string") {
    en = raw;
    ja = raw;
  } else if (isPlainObject(raw)) {
    en = own(raw, "en");
    ja = own(raw, "ja");
  } else {
    return null;
  }
  for (const v of [en, ja]) {
    if (v !== undefined && (typeof v !== "string" || v.length > max)) return null;
  }
  const enText = typeof en === "string" ? stripControlChars(en).trim() : "";
  const jaText = typeof ja === "string" ? stripControlChars(ja).trim() : "";
  if (enText === "" && jaText === "") return required ? null : undefined;
  return { en: enText || jaText, ja: jaText || enText };
}

function parseSlot(raw: unknown): ChartTypeSlot | null {
  if (!isPlainObject(raw)) return null;
  const role = own(raw, "role");
  if (role !== "x" && role !== "y" && role !== "error" && role !== "group") return null;
  const label = parseLocalized(own(raw, "label"), LIMITS.label, true);
  if (!label) return null;
  const rawMatch = own(raw, "match");
  if (!Array.isArray(rawMatch) || rawMatch.length > LIMITS.matchCount) return null;
  const match: string[] = [];
  for (const m of rawMatch) {
    if (typeof m !== "string" || m.length > LIMITS.match) return null;
    const clean = stripControlChars(m);
    if (clean.trim() !== "") match.push(clean);
  }
  const slot: ChartTypeSlot = { role, label, match };
  if (own(raw, "multiple") === true) slot.multiple = true;
  return slot;
}

function parseAxisDetailPatch(raw: unknown): Partial<AxisDetail> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: Partial<AxisDetail> = {};
  for (const key of ["show", "showLine", "showTicks", "showLabels", "tickInside", "showGrid", "inverse", "log"] as const) {
    const v = own(raw, key);
    if (typeof v === "boolean") out[key] = v;
  }
  const rot = own(raw, "labelRotate");
  if (rot === null) out.labelRotate = null;
  else if (typeof rot === "number" && Number.isFinite(rot)) out.labelRotate = Math.min(90, Math.max(-90, rot));
  return out;
}

function parseStackPatch(raw: unknown): Partial<StackConfig> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: Partial<StackConfig> = {};
  const enabled = own(raw, "enabled");
  if (typeof enabled === "boolean") out.enabled = enabled;
  const normalize = own(raw, "normalize");
  if (normalize === "max" || normalize === "none") out.normalize = normalize;
  const gap = own(raw, "gap");
  if (typeof gap === "number" && Number.isFinite(gap)) {
    out.gap = Math.min(STACK_GAP_RANGE.max, Math.max(STACK_GAP_RANGE.min, gap));
  }
  const order = own(raw, "order");
  if (order === "first-bottom" || order === "first-top") out.order = order;
  const labels = own(raw, "labels");
  if (labels === "inline" || labels === "legend") out.labels = labels;
  const pos = own(raw, "labelPosition");
  if (oneOf(STACK_LABEL_POSITIONS, pos)) out.labelPosition = pos;
  return out;
}

/** 枠の分割を部分指定で読む。rows / cols は範囲内の整数だけ。不正な項目は捨てる */
function parsePanelsPatch(raw: unknown): Partial<PanelsConfig> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: Partial<PanelsConfig> = {};
  for (const key of ["rows", "cols"] as const) {
    const v = own(raw, key);
    if (typeof v === "number" && Number.isInteger(v) && v >= PANEL_SPLIT_RANGE.min && v <= PANEL_SPLIT_RANGE.max) {
      out[key] = v;
    }
  }
  for (const key of ["joinVertical", "joinHorizontal", "showPanelLabels"] as const) {
    const v = own(raw, key);
    if (typeof v === "boolean") out[key] = v;
  }
  const pos = own(raw, "labelPosition");
  if (oneOf(STACK_LABEL_POSITIONS, pos)) out.labelPosition = pos;
  return out;
}

/** 型の config を許可リストで読む。型の違う値・長すぎる文字列は捨てる */
function parseTypeConfig(raw: unknown): ChartTypeConfig {
  const out: ChartTypeConfig = {};
  if (!isPlainObject(raw)) return out;
  const chartType = own(raw, "chartType");
  if (oneOf(CHART_TYPES, chartType)) out.chartType = chartType;
  for (const key of ["xAxisName", "yAxisName", "yRightAxisName"] as const) {
    const v = own(raw, key);
    if (typeof v === "string" && v.length <= LIMITS.axisName) out[key] = stripControlChars(v);
  }
  for (const key of ["xMin", "xMax", "yMin", "yMax", "yRightMin", "yRightMax"] as const) {
    const v = own(raw, key);
    if (typeof v === "string" && v.length <= LIMITS.range) out[key] = stripControlChars(v);
  }
  const kind = own(raw, "xAxisKind");
  if (oneOf(["auto", "category", "value", "time"] as const, kind)) out.xAxisKind = kind;
  const aspect = own(raw, "aspect");
  if (typeof aspect === "string" && Object.prototype.hasOwnProperty.call(CHART_ASPECT_RATIOS, aspect)) {
    out.aspect = aspect as ChartBlockConfig["aspect"];
  }
  for (const key of ["showLegend", "showFrame", "equalAspect"] as const) {
    const v = own(raw, key);
    if (typeof v === "boolean") out[key] = v;
  }
  const legendPosition = own(raw, "legendPosition");
  if (oneOf(LEGEND_POSITIONS, legendPosition)) out.legendPosition = legendPosition;
  const legendOrient = own(raw, "legendOrient");
  if (legendOrient === "horizontal" || legendOrient === "vertical") out.legendOrient = legendOrient;
  for (const key of ["xAxisDetail", "yAxisDetail", "yRightAxisDetail"] as const) {
    const v = parseAxisDetailPatch(own(raw, key));
    if (v) out[key] = v;
  }
  const stack = parseStackPatch(own(raw, "stack"));
  if (stack) out.stack = stack;
  const panels = parsePanelsPatch(own(raw, "panels"));
  if (panels) out.panels = panels;
  const marks = own(raw, "marks");
  if (Array.isArray(marks)) out.marks = parseChartMarks(marks);
  return out;
}

function parseSeriesStyle(raw: unknown): ChartTypeSeriesStyle {
  const out: ChartTypeSeriesStyle = {};
  if (!isPlainObject(raw)) return out;
  const lineType = own(raw, "lineType");
  if (oneOf(LINE_TYPES, lineType)) out.lineType = lineType;
  const lineWidth = own(raw, "lineWidth");
  if (oneOf(LINE_WIDTHS, lineWidth)) out.lineWidth = lineWidth;
  const showSymbol = own(raw, "showSymbol");
  if (typeof showSymbol === "boolean") out.showSymbol = showSymbol;
  const symbol = own(raw, "symbol");
  if (oneOf(SYMBOL_SHAPES, symbol)) out.symbol = symbol;
  const symbolSize = own(raw, "symbolSize");
  if (oneOf(SYMBOL_SIZES, symbolSize)) out.symbolSize = symbolSize;
  const barWidth = own(raw, "barWidth");
  if (oneOf(BAR_WIDTHS, barWidth)) out.barWidth = barWidth;
  const type = own(raw, "type");
  if (oneOf(SERIES_TYPES, type)) out.type = type;
  const connect = own(raw, "connect");
  if (oneOf(SERIES_CONNECTS, connect)) out.connect = connect;
  for (const key of ["step", "area", "stacked"] as const) {
    const v = own(raw, key);
    if (typeof v === "boolean") out[key] = v;
  }
  const fit = own(raw, "fit");
  if (oneOf(SERIES_FITS, fit)) out.fit = fit;
  return out;
}

/**
 * 系列ごとの上書きを読む。配列でない・上限を超える → null（型ごと読まない）。
 * 要素は seriesStyle と同じ許可キーに axis を足したもの。要素が object でなければ空の上書きとして読む
 */
function parsePerSeries(raw: unknown): ChartTypePerSeriesStyle[] | null | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > LIMITS.perSeries) return null;
  // Array.from は穴あき配列の穴も undefined として回す（map は穴を残す）
  const out = Array.from(raw, (item: unknown): ChartTypePerSeriesStyle => {
    const style: ChartTypePerSeriesStyle = parseSeriesStyle(item);
    const axis = isPlainObject(item) ? own(item, "axis") : undefined;
    if (axis === "left" || axis === "right") style.axis = axis;
    return style;
  });
  // 末尾の空の上書きは意味が無いので落とす（書き出しと読み直しで形を揃える）
  while (out.length > 0 && Object.keys(out[out.length - 1]).length === 0) out.pop();
  return out.length > 0 ? out : undefined;
}

/**
 * 外から来た JSON（信頼しない入力）を図の型として読む。
 * 構造が壊れている・上限を超えている → null。許可外のキーや型違いの値は捨てて読む
 */
export function parseChartType(raw: unknown): ChartFigureType | null {
  if (!isPlainObject(raw)) return null;
  if (own(raw, "format") !== CHART_TYPE_FORMAT) return null;
  if (own(raw, "formatVersion") !== CHART_TYPE_FORMAT_VERSION) return null;
  const id = own(raw, "id");
  if (typeof id !== "string" || !ID_PATTERN.test(id)) return null;
  const version = own(raw, "version");
  if (typeof version !== "string" || version.length > LIMITS.version) return null;
  const cleanVersion = stripControlChars(version).trim();
  if (cleanVersion === "") return null;
  const name = parseLocalized(own(raw, "name"), LIMITS.name, true);
  if (!name) return null;
  const description = parseLocalized(own(raw, "description"), LIMITS.description, false);
  if (description === null) return null;
  const perSeries = parsePerSeries(own(raw, "perSeries"));
  if (perSeries === null) return null;
  const rawSlots = own(raw, "slots");
  const slots: ChartTypeSlot[] = [];
  if (rawSlots !== undefined) {
    if (!Array.isArray(rawSlots) || rawSlots.length > LIMITS.slots) return null;
    for (const s of rawSlots) {
      const slot = parseSlot(s);
      if (!slot) return null;
      slots.push(slot);
    }
  }
  return {
    format: CHART_TYPE_FORMAT,
    formatVersion: CHART_TYPE_FORMAT_VERSION,
    id,
    version: cleanVersion,
    name,
    ...(description ? { description } : {}),
    slots,
    config: parseTypeConfig(own(raw, "config")),
    seriesStyle: parseSeriesStyle(own(raw, "seriesStyle")),
    ...(perSeries ? { perSeries } : {}),
  };
}

export function serializeChartType(type: ChartFigureType): string {
  return JSON.stringify(type, null, 2);
}

/** 表示用の文字列（ko は en に落とす） */
export function chartTypeText(text: LocalizedText, locale: string): string {
  return locale === "ja" ? text.ja : text.en;
}

/** 名前から型の id を作る（英数字とハイフン。作れなければ時刻から） */
export function chartTypeIdFromName(name: string, now: number = Date.now()): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|(?<!-)-+$/g, "")
    .slice(0, 48)
    .replace(/(?<!-)-+$/g, "");
  return slug !== "" ? slug : `type-${now.toString(36)}`;
}

/**
 * 使われていない id を作る。copy は `-copy` / `-copy-2`…、number は `-2` / `-3`…を付ける
 * （id の形・長さの上限を保つ）。taken に無ければ元の id のまま number、copy は常に付ける
 */
export function uniqueChartTypeId(id: string, taken: ReadonlySet<string>, kind: "copy" | "number"): string {
  const make = (suffix: string) => `${id.slice(0, 64 - suffix.length).replace(/(?<!-)-+$/, "")}${suffix}`;
  if (kind === "number") {
    for (let n = 2; ; n++) {
      const c = make(`-${n}`);
      if (!taken.has(c)) return c;
    }
  }
  for (let n = 1; ; n++) {
    const c = make(n === 1 ? "-copy" : `-copy-${n}`);
    if (!taken.has(c)) return c;
  }
}

// ── 当てる ───────────────────────────────────────────────────────

/** 列名の比較用に正規化する（大文字小文字・空白・記号を無視。文字と数字だけ残す） */
function normalizeColumnName(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** match の語（先に書いたものほど優先）に、含まれる列を返す */
function matchColumns(columns: string[], match: string[]): string[] {
  const words = match.map(normalizeColumnName).filter((w) => w !== "");
  const out: string[] = [];
  for (const w of words) {
    for (const c of columns) {
      if (!out.includes(c) && normalizeColumnName(c).includes(w)) out.push(c);
    }
  }
  return out;
}

/** 許可リストの config を今の設定に重ねる（軸の詳細・オフセット表示は項目ごと） */
function overlayConfig(base: ChartBlockConfig, patch: ChartTypeConfig): ChartBlockConfig {
  const next: ChartBlockConfig = { ...base };
  const plain = [
    "chartType", "xAxisName", "yAxisName", "yRightAxisName", "xAxisKind",
    "xMin", "xMax", "yMin", "yMax", "yRightMin", "yRightMax",
    "aspect", "showLegend", "legendPosition", "legendOrient", "showFrame", "equalAspect",
  ] as const;
  for (const key of plain) {
    const v = patch[key];
    if (v !== undefined) (next as Record<string, unknown>)[key] = v;
  }
  for (const key of ["xAxisDetail", "yAxisDetail", "yRightAxisDetail"] as const) {
    if (patch[key]) next[key] = { ...base[key], ...patch[key] };
  }
  if (patch.stack) next.stack = { ...base.stack, ...patch.stack };
  if (patch.panels) next.panels = { ...base.panels, ...patch.panels };
  if (patch.marks) {
    if (patch.marks.length > 0) next.marks = patch.marks;
    else delete next.marks;
  }
  return next;
}

/**
 * 図の型を今の設定に当てる。
 * - 設定: 型の config を重ねる（許可リストの項目だけ。データの参照は触らない）
 * - 系列: 既存の各系列に seriesStyle を当てる
 * - 列: 最初の系列の参照先の列名から、x / y スロットの match で列を決める。
 *   X は一致した列をその参照先の系列の xColumn にする。Y は既存の系列を消さず・差し替えず
 *   （色・名前・列はそのまま）、一致列が 1 つも使われていないときだけ一致した列の系列を足す
 *   （全体で NEW_SOURCE_MAX_SERIES 本まで）。一致が無ければ列は変えない。系列が無ければ割り当てない
 * 結果は設定のパースを通して正規化する。当てた記録は figureType に残す
 */
export function applyChartType(
  config: ChartBlockConfig,
  type: ChartFigureType,
  columnsBySource: Map<string, string[]>,
  locale: string = "en"
): ChartBlockConfig {
  const next = overlayConfig(config, type.config);
  const style = type.seriesStyle;
  let series: ChartSeriesConfig[] = config.series.map((s) => ({ ...s, ...style }));

  if (series.length > 0) {
    const sourceId = series[0].sourceBlockId;
    const columns = columnsBySource.get(sourceId);
    if (columns && columns.length > 0) {
      const xSlot = type.slots.find((s) => s.role === "x");
      const xColumn = xSlot ? matchColumns(columns, xSlot.match)[0] : undefined;
      if (xColumn !== undefined) {
        series = series.map((s) => (s.sourceBlockId === sourceId ? { ...s, xColumn } : s));
      }
      // Y: 既存の系列は消さず、色・名前・列もそのまま。その参照先の系列に y スロットの一致列が
      // 1 つも無いときだけ、一致した列の系列を末尾に足す（全体で NEW_SOURCE_MAX_SERIES 本まで）
      const ySlot = type.slots.find((s) => s.role === "y");
      if (ySlot) {
        let yColumns = matchColumns(columns, ySlot.match).filter((c) => c !== xColumn);
        if (!ySlot.multiple) yColumns = yColumns.slice(0, 1);
        const used = new Set(series.filter((s) => s.sourceBlockId === sourceId).map((s) => s.yColumn));
        const room = NEW_SOURCE_MAX_SERIES - series.length;
        if (yColumns.length > 0 && !yColumns.some((c) => used.has(c)) && room > 0) {
          const addX = xColumn ?? series[0].xColumn;
          const added = yColumns.slice(0, room).map(
            (yColumn): ChartSeriesConfig => ({ sourceBlockId: sourceId, xColumn: addX, yColumn, ...style })
          );
          series = [...series, ...added];
        }
      }
    }
  }

  // 誤差の列: 参照先ごとに、系列が 1 本だけでまだ誤差の列が無く、error スロットに一致する列が
  // ちょうど 1 つのときだけ割り当てる（迷う場合は何もしない。既存の系列の色・名前・列は変えない）
  const errorSlot = type.slots.find((s) => s.role === "error");
  if (errorSlot) {
    const counts = new Map<string, number>();
    for (const s of series) counts.set(s.sourceBlockId, (counts.get(s.sourceBlockId) ?? 0) + 1);
    series = series.map((s) => {
      const columns = columnsBySource.get(s.sourceBlockId);
      if (!columns || counts.get(s.sourceBlockId) !== 1 || s.errorColumn !== undefined) return s;
      const found = matchColumns(columns, errorSlot.match);
      if (found.length !== 1 || found[0] === s.xColumn || found[0] === s.yColumn) return s;
      return { ...s, errorColumn: found[0] };
    });
  }

  // グループの列（箱ひげ図だけ）: グループがまだ無い系列に、group スロットに一致する列のうち
  // 先に書いた語のものを割り当てる。その系列の Y の列は選ばない。一致が無ければ何もしない
  const groupSlot = type.slots.find((s) => s.role === "group");
  if (groupSlot && next.chartType === "box") {
    series = series.map((s) => {
      if ((s.groupColumn ?? "").trim() !== "") return s;
      const columns = columnsBySource.get(s.sourceBlockId);
      if (!columns) return s;
      const found = matchColumns(columns, groupSlot.match).find((c) => c !== s.yColumn);
      return found === undefined ? s : { ...s, groupColumn: found };
    });
  }

  // 系列ごとの上書き: 並び順に重ねる（足した系列も含む）。axis の left は保存形では「キー無し」なので消す
  const perSeries = type.perSeries ?? [];
  if (perSeries.length > 0) {
    series = series.map((s, i) => {
      const patch = perSeries[i];
      if (!patch) return s;
      const { axis, ...rest } = patch;
      const next: ChartSeriesConfig = { ...s, ...rest };
      if (axis === "right") next.axis = "right";
      else if (axis === "left") delete next.axis;
      return next;
    });
  }

  // 枠の振り分け: 当てたあとの枠が 2 以上で、当てる前はどの系列も枠 0（まだ分けていない図）のときだけ、
  // 系列を並び順に枠へ入れる（枠より系列が多ければ最後の枠）。1 本でも枠 1 以上なら振り直さない。
  // 枠が 1 に戻る型では panelIndex を触らない（描画は範囲外を枠 0 として扱う）
  const panelCount = next.panels.rows * next.panels.cols;
  if (panelCount >= 2 && config.series.every((s) => (s.panelIndex ?? 0) === 0)) {
    series = series.map((s, i) => ({ ...s, panelIndex: Math.min(i, panelCount - 1) }));
  }

  const record = { id: type.id, version: type.version, name: chartTypeText(type.name, locale) };
  return parseChartBlockConfig(JSON.stringify({ ...next, series, figureType: record }));
}

// ── 今の設定から作る ─────────────────────────────────────────────

export type ChartTypeMeta = {
  id: string;
  version: string;
  name: string | LocalizedText;
  description?: string | LocalizedText;
};

/** 枠の分割が既定（1 × 1・つなげない・記号なし）のままか */
function isDefaultPanels(p: PanelsConfig): boolean {
  return (Object.keys(DEFAULT_PANELS_CONFIG) as (keyof PanelsConfig)[]).every((k) => p[k] === DEFAULT_PANELS_CONFIG[k]);
}

function clampText(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * 今の設定から型を作る。許可リストの config と、最初の系列の見た目を seriesStyle に写す。
 * slots には今の X 列名・Y 列名を match として入れる（columnsOf があれば、実在する列だけ）。
 * 検証を通らない（id が不正など）ときは null
 */
export function chartTypeFromConfig(
  config: ChartBlockConfig,
  meta: ChartTypeMeta,
  columnsOf?: (sourceBlockId: string) => string[]
): ChartFigureType | null {
  const first = config.series[0];
  const sameSource = first ? config.series.filter((s) => s.sourceBlockId === first.sourceBlockId) : [];
  const exists = (c: string) => {
    if (c.trim() === "") return false;
    const cols = first && columnsOf ? columnsOf(first.sourceBlockId) : [];
    return cols.length === 0 || cols.includes(c);
  };
  const xColumns = first && exists(first.xColumn) ? [first.xColumn] : [];
  const yColumns = [...new Set(sameSource.map((s) => s.yColumn))].filter(exists);
  const fit = (list: string[]) => list.filter((c) => c.length <= LIMITS.match).slice(0, LIMITS.matchCount);
  const slots: ChartTypeSlot[] = [];
  if (xColumns.length > 0) {
    const label = clampText(config.xAxisName || xColumns[0], LIMITS.label);
    slots.push({ role: "x", label: { en: label, ja: label }, match: fit(xColumns) });
  }
  if (yColumns.length > 0) {
    const label = clampText(config.yAxisName || yColumns[0], LIMITS.label);
    slots.push({ role: "y", label: { en: label, ja: label }, match: fit(yColumns), multiple: true });
  }
  if (first?.errorColumn !== undefined && exists(first.errorColumn)) {
    const label = clampText(first.errorColumn, LIMITS.label);
    slots.push({ role: "error", label: { en: label, ja: label }, match: fit([first.errorColumn]) });
  }
  const groupColumn = config.chartType === "box" ? (first?.groupColumn ?? "") : "";
  if (groupColumn.trim() !== "" && exists(groupColumn)) {
    const label = clampText(groupColumn, LIMITS.label);
    slots.push({ role: "group", label: { en: label, ja: label }, match: fit([groupColumn]) });
  }
  const style: Record<string, unknown> = {};
  if (first) {
    for (const key of CHART_TYPE_SERIES_STYLE_KEYS) {
      if (first[key] !== undefined) style[key] = first[key];
    }
  }
  // 系列ごとの違い（最初の系列の見た目と違う項目・右の軸）を、並び順で perSeries に書く。
  // 型は「既定に戻す」を書けないので、最初の系列が持つ項目を後の系列が持たない違いは写らない
  const perSeries: Record<string, unknown>[] = config.series.slice(0, LIMITS.perSeries).map((s) => {
    const diff: Record<string, unknown> = {};
    for (const key of CHART_TYPE_SERIES_STYLE_KEYS) {
      if (s[key] !== first?.[key] && s[key] !== undefined) diff[key] = s[key];
    }
    if (s.axis === "right") diff.axis = "right";
    return diff;
  });
  const raw = {
    format: CHART_TYPE_FORMAT,
    formatVersion: CHART_TYPE_FORMAT_VERSION,
    id: meta.id,
    version: meta.version,
    name: meta.name,
    ...(meta.description !== undefined ? { description: meta.description } : {}),
    slots,
    config: {
      chartType: config.chartType,
      xAxisName: config.xAxisName,
      yAxisName: config.yAxisName,
      yRightAxisName: config.yRightAxisName,
      xAxisKind: config.xAxisKind,
      xMin: config.xMin,
      xMax: config.xMax,
      yMin: config.yMin,
      yMax: config.yMax,
      yRightMin: config.yRightMin,
      yRightMax: config.yRightMax,
      aspect: config.aspect,
      showLegend: config.showLegend,
      legendPosition: config.legendPosition,
      legendOrient: config.legendOrient,
      showFrame: config.showFrame,
      ...(config.equalAspect !== undefined ? { equalAspect: config.equalAspect } : {}),
      xAxisDetail: config.xAxisDetail,
      yAxisDetail: config.yAxisDetail,
      yRightAxisDetail: config.yRightAxisDetail,
      stack: config.stack,
      ...(isDefaultPanels(config.panels) ? {} : { panels: config.panels }),
      ...(config.marks && config.marks.length > 0 ? { marks: config.marks } : {}),
    },
    seriesStyle: style,
    perSeries,
  };
  return parseChartType(raw);
}
