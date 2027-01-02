// チャートブロックのデータ変換（純関数のみ）
//
// 「テーブルの行列 → チャートに描ける系列」の変換をここに閉じ込める。
// エディタにも ECharts にも依存しないため単体テストでき、将来データソースを
// 増やす（CSV・集計エンジン等に差し替える）ときもこの境界だけ差し替えれば済む。
//
// 値はすべて文字列で届く（BlockNote のテーブルセルはリッチテキスト）。
// - 数値: "6", "36.5", "1,200"（桁区切り・全角数字も許容）
// - 日時: format-datetime.ts の "YYYY-MM-DD HH:MM" と "YYYY-MM-DD" を第一に、
//   Date.parse が読める形式も受ける
// - 空セル・読めない値は欠測としてスキップする（0 に化けさせない）

import { readCellText, readCellValueText } from "../../features/table-meta/table-cells";

export type TableData = {
  /** ヘッダ行のセルテキスト */
  headers: string[];
  /** データ行（ヘッダを除く）のセルテキスト */
  rows: string[][];
  /** 参照先に選んだ直後の x と y。計算ブロックの結果だけが持つ（無ければ 1 列目と、残りの数値の列） */
  suggested?: { x: string; y: string[] };
  /** 同じ見出しの列を番号つきの名前にしたときの、元の見出し（headers と同じ並び。withUniqueHeaders が付ける） */
  baseHeaders?: string[];
};

export type ChartType = "line" | "bar" | "scatter" | "histogram" | "box";

export type XAxisKind = "time" | "value" | "category";

/**
 * 1 系列分のデータ仕様（テーブルは解決済みで渡す）。
 * 系列ごとにテーブルが違ってよい = 複数テーブルを 1 チャートに重ねられる。
 */
export type SeriesSpec = {
  /** 解決済みテーブル。参照切れは null（その系列は空になる） */
  table: TableData | null;
  /** X に使う列名（histogram では未使用） */
  xColumn: string;
  /** Y（値）に使う列名 */
  yColumn: string;
  /** 誤差の列名（± の対称）。未指定はひげなし */
  errorColumn?: string;
  /**
   * 折れ線のつなぎ方。"data" は表の行の順のまま（X で並べ替えない）。
   * 折れ線の系列にだけ渡すこと（未指定・"x" は X の昇順）
   */
  connect?: "x" | "data";
  /**
   * 箱ひげ図だけ: 値を分けるグループの列（同じ参照先の列名）。未指定は Y 列の値すべてで 1 つの箱
   */
  groupColumn?: string;
  /** 箱ひげ図だけ: グループの列が無い系列の箱の名前（カテゴリ軸のラベル）。未指定は Y 列名 */
  label?: string;
};

/**
 * 箱ひげ図の 1 つの箱。四分位は線形補間（Excel の QUARTILE.INC・numpy の既定と同じ）。
 * ひげは箱から 1.5×IQR の内側にある最も遠い値まで。その外の値が外れ値
 */
export type BoxStats = {
  /** 箱に使った値の数 */
  n: number;
  /** 下のひげの端（外れ値を除いた最小） */
  low: number;
  q1: number;
  median: number;
  q3: number;
  /** 上のひげの端（外れ値を除いた最大） */
  high: number;
  /** 外れ値（昇順） */
  outliers: number[];
};

export type MultiChartConfig = {
  chartType: ChartType;
  series: SeriesSpec[];
  /** X 軸の種類を明示する（未指定 = 全系列の値から推定）。棒・分布はカテゴリ固定 */
  xAxisKind?: XAxisKind;
};

export type ChartSeriesData = {
  /** time/value 軸: [x, y] のペア。category 軸: categories に整列した y（欠測 null） */
  points: Array<[number, number]> | Array<number | null>;
  /**
   * スタック表示で加えた段オフセット。ツールチップで元の値に戻すために持つ
   *（描画上の y は生データではなくなるため）。未変換なら undefined
   */
  offset?: number;
  /** スタック表示で掛けた倍率（規格化 × 系列ごとの倍率）。未変換なら undefined */
  scale?: number;
  /**
   * 誤差（± の対称）。points と同じ並び・同じ長さで、数でない・負の行は null。
   * 誤差の列を指定した系列にだけ付く。値は元の測定値の尺度（スタックの倍率は描画側で掛ける）
   */
  errors?: Array<number | null>;
  /**
   * 箱ひげ図だけ: categories と同じ並び・同じ長さの箱（値が無いカテゴリは null）。
   * このとき points は各箱の中央値（軸や凡例の共通処理が読む値）
   */
  boxes?: Array<BoxStats | null>;
};

export type ChartDataResult =
  | {
      kind: "ok";
      xAxis: XAxisKind;
      /** category 軸のときの X ラベル列 */
      categories: string[];
      /** 入力 series と同順・同数（読めない系列は points 空） */
      series: ChartSeriesData[];
    }
  | { kind: "empty" }
  | { kind: "no-series" };

/** 全角数字・桁区切り・単位の混じったセルから数値を取り出す。読めなければ null */
/** 数値セルの共通正規化（全角→半角・桁区切り除去）。parseNumeric と単位抽出で共有する */
export function normalizeNumericText(raw: string): string {
  return raw
    .trim()
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/，/g, ",")
    .replace(/．/g, ".")
    .replace(/[−ー]/g, "-")
    .replace(/,/g, "");
}

/** 上付きの数字と符号 → 素の文字 */
const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
// 10 の累乗の指数。^19・^(-3)・¹⁹・⁻³。後ろに数字が続くもの（10^1.5）は累乗と読まない
const EXPONENT = String.raw`(?:\^(?:\(([+-]?\d+)\)|([+-]?\d+))|([⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+))(?!\.?\d)`;
// 「仮数 × 10 の累乗」。^ も上付きも無い「3×1019」「3×10」は寸法と区別できないので含めない
const MANTISSA_POWER = new RegExp(String.raw`^([+-]?\d+(?:\.\d+)?)\s*[×xX✕·*]\s*10` + EXPONENT);
const BARE_POWER = new RegExp(String.raw`^([+-]?)10` + EXPONENT);

function exponentOf(m: RegExpMatchArray, from: number): string {
  const plain = m[from] ?? m[from + 1];
  if (plain !== undefined) return plain;
  return [...m[from + 2]]
    .map((c) => (c === "⁻" ? "-" : c === "⁺" ? "+" : String(SUPERSCRIPT_DIGITS.indexOf(c))))
    .join("");
}

/**
 * 正規化済みテキストの先頭の数値部分（"6/10" や "36.5℃" の数値だけ）。
 * 指数表記も含める — calc の計算列は |x| < 1e-3 を "8e-4" の形で書くので、
 * 仮数だけ読むと 8 に化ける。指数は e の直後に数字があるときだけ（"3eV" は 3 + 単位）。
 * "3×10^19"・"10⁵" も数として読む。value は Number() に渡す文字列、length は
 * 本文の中で数が占める長さ（書き方が違うので両者は一致しない）
 */
export function matchNumericPrefix(normalized: string): { value: string; length: number } | null {
  const times = normalized.match(MANTISSA_POWER);
  if (times) return { value: `${times[1]}e${exponentOf(times, 2)}`, length: times[0].length };
  const bare = normalized.match(BARE_POWER);
  if (bare) return { value: `${bare[1]}1e${exponentOf(bare, 2)}`, length: bare[0].length };
  const plain = normalized.match(/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?/)?.[0];
  return plain === undefined ? null : { value: plain, length: plain.length };
}

// 素の数値（全角・桁区切りを含まない）。数十万行を数値化するとき、セルごとに 4 回の置換を
// 掛けない近道。結果は下の一般経路と同じ（正規化で何も変わらず、前置きの一致が全体になる）
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/;

export function parseNumeric(raw: string): number | null {
  const trimmed = raw.trim();
  if (PLAIN_NUMBER.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  const s = normalizeNumericText(raw);
  if (!s) return null;
  const m = matchNumericPrefix(s);
  if (m === null) return null;
  // 数の直後に「小数点＋数字」が続くもの（3.9383.933・2012.9.10・1.2.3）は数として読まない。
  // 2 つの値を 1 セルに書いた打ち間違いや日付・版番号で、先頭だけ読むと黙って違う値になる
  if (/^\.\d/.test(s.slice(m.length))) return null;
  const n = Number(m.value);
  return Number.isFinite(n) ? n : null;
}

// 日付の中に現れてよい英単語（月名・曜日名・午前午後・時差の書き方）
const DATE_WORD =
  /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?|mon(day)?|tue(sday)?|wed(nesday)?|thu(rsday)?|fri(day)?|sat(urday)?|sun(day)?|am|pm|gmt|utc|[ecmp][sd]t|t|z)$/i;
const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
// 表計算ソフトの「5-Jan-26」「5-Jan」「Jan-26」
const MONTH_NAME_DATE = new RegExp(`^(?:\\d{1,2}[-/]${MONTH}(?:[-/]\\d{2})?|${MONTH}[-/]\\d{1,2})(?:\\s|$)`, "i");

/**
 * Date.parse に渡してよい日付らしい形か。Date.parse は "-200" や "Sample-1" まで年として読むので、
 * 形を確かめてから渡す
 */
function looksLikeDate(s: string): boolean {
  // 括弧の中は見ない（"2026/1/5(月)"、"… GMT+0900 (日本標準時)"）。Date.parse も読み飛ばす
  const body = s.replace(/\([^()]*\)/g, " ").trim();
  const words = body.match(/\p{L}+/gu) ?? [];
  if (!words.every((w) => DATE_WORD.test(w))) return false;
  if (!/^[\p{L}\d\s/\-:.,+]+$/u.test(body)) return false;
  return (
    // 4 桁の年を含む区切り付きの日付
    /(^|\D)\d{4}[-/]\d{1,2}(?!\d)/.test(body) ||
    /(^|\D)\d{1,2}[-/]\d{1,2}[-/]\d{4}(?!\d)/.test(body) ||
    (words.some((w) => w.length >= 3) && /[-/]/.test(body) && /(^|\D)\d{4}(?!\d)/.test(body)) ||
    MONTH_NAME_DATE.test(body) ||
    // 月/日（年は無いか 2 桁）
    /^(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])(\/\d{2})?$/.test(body) ||
    // 時刻を含むもの
    /(^|\D)\d{1,2}:\d{2}(?!\d)/.test(body)
  );
}

/** セルを日時として読む。読めなければ null（epoch ms を返す） */
export function parseDateTime(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  // "YYYY-MM-DD HH:MM"（format-datetime.ts の形式）はローカル時刻として読む
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const d = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] ?? 0),
      Number(m[5] ?? 0),
      Number(m[6] ?? 0)
    );
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  // 区切りの無い値は試さない（"1" や "36.5" を年として読ませない）
  if (!/[-/:]/.test(s) || !looksLikeDate(s)) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

const uniqueTables = new WeakMap<object, TableData>();

/**
 * グラフが読む表の見出しを一意にする。2 つ目以降の同じ見出しは "k (2)" のようにする
 * （1 つ目は元の名前のままなので、保存済みの図は変わらない）。重なりが無ければ同じ表を返す
 */
export function withUniqueHeaders(table: TableData): TableData {
  const cached = uniqueTables.get(table);
  if (cached) return cached;
  const base = table.headers.map((h) => h.trim());
  const taken = new Set(base);
  const next = new Map<string, number>();
  let changed = false;
  const headers = base.map((name, i) => {
    if (name === "" || base.indexOf(name) === i) return table.headers[i];
    let n = next.get(name) ?? 2;
    while (taken.has(`${name} (${n})`)) n++;
    next.set(name, n + 1);
    taken.add(`${name} (${n})`);
    changed = true;
    return `${name} (${n})`;
  });
  let out = table;
  if (changed) {
    // 提案（計算の結果）の Y は見出しで指すので、同じ名前の n 番目を n 番目の列へ付け替える
    const used = new Map<string, number>();
    const renamed = (name: string) => {
      const from = used.get(name) ?? 0;
      const at = base.indexOf(name.trim(), from);
      if (at < 0) return name;
      used.set(name, at + 1);
      return headers[at];
    };
    out = {
      ...table,
      headers,
      baseHeaders: base,
      ...(table.suggested ? { suggested: { x: table.suggested.x, y: table.suggested.y.map(renamed) } } : {}),
    };
  }
  uniqueTables.set(table, out);
  return out;
}

// 前後の空白を除いた見出し → 最初の列。列ごとに見出しを頭から探すと列数の 2 乗になる。
// 見出しの配列は作り直されるだけで、作ったあとに書き換えられることは無い
const headerIndexes = new WeakMap<string[], Map<string, number>>();

function columnIndex(headers: string[], name: string): number {
  let index = headerIndexes.get(headers);
  if (!index) {
    index = new Map();
    for (let i = headers.length - 1; i >= 0; i--) index.set(headers[i].trim(), i);
    headerIndexes.set(headers, index);
  }
  return index.get(name.trim()) ?? -1;
}

// 同じ表を指す系列を何千本も書いた小さなノートで、掛け算の結果が画面を止めないようにする上限。
// どちらも、ふつうの図では届かない量
/** 1 つのグラフで読む行の合計（系列の数 × 行の数） */
const MAX_CHART_ROWS = 20_000_000;
/** 間引かずに 1 つずつ描く値の合計（カテゴリ軸の系列の数 × 項目の数、長さの違う積み上げ棒の点の数） */
export const MAX_UNTHINNED_VALUES = 1_000_000;

/** 項目の数を、全系列に並べても上限に収まる数までにする（後ろの項目を外す） */
function limitCategories(categories: string[], seriesCount: number, maxValues: number): void {
  const room = Math.max(1, Math.floor(maxValues / seriesCount));
  if (categories.length > room) categories.length = room;
}

/** 列の値の過半が日時として読めれば time、数値なら value、それ以外は category */
export function detectXAxisKind(values: string[]): XAxisKind {
  const nonEmpty = values.filter((v) => v.trim() !== "");
  if (nonEmpty.length === 0) return "category";
  const dateCount = nonEmpty.filter((v) => parseDateTime(v) !== null).length;
  if (dateCount >= nonEmpty.length / 2) return "time";
  const numCount = nonEmpty.filter((v) => parseNumeric(v) !== null).length;
  if (numCount >= nonEmpty.length / 2) return "value";
  return "category";
}

/** 列が数値列として使えるか（非空セルの過半が数値として読める） */
export function isNumericColumn(table: TableData, name: string): boolean {
  const idx = columnIndex(table.headers, name);
  if (idx < 0) return false;
  const values = table.rows.map((r) => r[idx] ?? "").filter((v) => v.trim() !== "");
  if (values.length === 0) return false;
  return values.filter((v) => parseNumeric(v) !== null).length >= values.length / 2;
}

/** ヒストグラムのビン分割（Sturges の公式ベース、キリの良い幅に丸める） */
function computeBins(values: number[], seriesCount: number): {
  start: number;
  width: number;
  bins: number;
  labels: string[];
} | null {
  if (values.length === 0) return null;
  // 点が数十万ある素材でも落ちないよう、spread（引数の上限がある）は使わない
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === max) {
    return { start: min, width: 1, bins: 1, labels: [String(min)] };
  }
  const binCount = Math.max(1, Math.ceil(Math.log2(values.length / Math.max(1, seriesCount)) + 1));
  const rawWidth = (max - min) / binCount;
  // 1/2/5 × 10^n に丸めて境界を読みやすくする
  const pow = Math.pow(10, Math.floor(Math.log10(rawWidth)));
  const width = [1, 2, 5, 10].map((f) => f * pow).find((w) => w >= rawWidth) ?? rawWidth;
  const start = Math.floor(min / width) * width;
  const bins = Math.max(1, Math.ceil((max - start) / width + 1e-9));
  const fmt = (n: number) => String(Math.round(n * 1e6) / 1e6);
  const labels = Array.from({ length: bins }, (_, i) => `${fmt(start + i * width)}–${fmt(start + (i + 1) * width)}`);
  return { start, width, bins, labels };
}

/** ヒストグラム（単一系列）。テストと後方互換のため公開を維持 */
export function buildHistogram(values: number[]): { labels: string[]; counts: number[] } {
  const binSpec = computeBins(values, 1);
  if (!binSpec) return { labels: [], counts: [] };
  const counts = new Array(binSpec.bins).fill(0);
  for (const v of values) {
    if (binSpec.bins === 1) {
      counts[0]++;
      continue;
    }
    const i = Math.min(binSpec.bins - 1, Math.floor((v - binSpec.start) / binSpec.width));
    counts[i]++;
  }
  return { labels: binSpec.labels, counts };
}

/** 誤差の値。数でない・負・有限でない値は null（その行はひげを描かない） */
function parseErrorValue(raw: string): number | null {
  const v = parseNumeric(raw);
  return v !== null && Number.isFinite(v) && v >= 0 ? v : null;
}

/** 系列のテーブルから列の値を取り出す（テーブル無し・列無しは空配列） */
function seriesColumnValues(spec: SeriesSpec, column: string): string[] {
  if (!spec.table) return [];
  const idx = columnIndex(spec.table.headers, column);
  if (idx < 0) return [];
  return spec.table.rows.map((r) => r[idx] ?? "");
}

/** 昇順に並んだ値の分位点（線形補間） */
function quantileSorted(sorted: number[], p: number): number {
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** 値の集まり → 箱。値が無ければ null */
export function computeBoxStats(values: number[]): BoxStats | null {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const q1 = quantileSorted(sorted, 0.25);
  const median = quantileSorted(sorted, 0.5);
  const q3 = quantileSorted(sorted, 0.75);
  const iqr = q3 - q1;
  const lowFence = q1 - 1.5 * iqr;
  const highFence = q3 + 1.5 * iqr;
  const inside = sorted.filter((v) => v >= lowFence && v <= highFence);
  return {
    n: sorted.length,
    // 柵の内側は少なくとも四分位の間の値を含むので空にならない
    low: inside[0] ?? q1,
    q1,
    median,
    q3,
    high: inside[inside.length - 1] ?? q3,
    outliers: sorted.filter((v) => v < lowFence || v > highFence),
  };
}

/**
 * 箱ひげ図のデータ。カテゴリ（横に並ぶ箱の名前）は、グループの列を選んだ系列ならその列の値、
 * 選んでいない系列なら系列の名前。カテゴリは出現順。各系列は全カテゴリに並べた箱を持つ
 */
function buildBoxData(config: MultiChartConfig, maxValues: number): ChartDataResult {
  const categories: string[] = [];
  const seen = new Set<string>();
  const addCategory = (label: string) => {
    if (seen.has(label)) return;
    seen.add(label);
    categories.push(label);
  };
  // グループの無い系列の箱の名前。同じ名前の系列が 2 本あると箱が重なるので、2 本目から番号を足す
  const usedOwnLabels = new Set<string>();
  // 同じ名前が並ぶと毎回 2 から探し直すことになるので、元の名前ごとに次の番号を覚える
  const nextNumbers = new Map<string, number>();
  const perSeries = config.series.map((s) => {
    const valuesByLabel = new Map<string, number[]>();
    const push = (label: string, v: number) => {
      addCategory(label);
      const list = valuesByLabel.get(label);
      if (list) list.push(v);
      else valuesByLabel.set(label, [v]);
    };
    if (!s.table) return valuesByLabel;
    const yIdx = columnIndex(s.table.headers, s.yColumn);
    if (yIdx < 0) return valuesByLabel;
    const group = (s.groupColumn ?? "").trim();
    const gIdx = group ? columnIndex(s.table.headers, group) : -1;
    let ownLabel = (s.label ?? "").trim() || s.yColumn;
    if (!group) {
      const base = ownLabel;
      let n = nextNumbers.get(base) ?? 2;
      for (; usedOwnLabels.has(ownLabel); n++) ownLabel = `${base} (${n})`;
      nextNumbers.set(base, n);
      usedOwnLabels.add(ownLabel);
    }
    for (const r of s.table.rows) {
      const v = parseNumeric(r[yIdx] ?? "");
      if (v === null) continue;
      if (group) {
        // グループの値が空の行は、どの箱にも入れない（勝手に名前を付けない）
        if (gIdx < 0) continue;
        const label = (r[gIdx] ?? "").trim();
        if (label === "") continue;
        push(label, v);
      } else {
        push(ownLabel, v);
      }
    }
    return valuesByLabel;
  });
  if (categories.length === 0) return { kind: "empty" };
  limitCategories(categories, config.series.length, maxValues);
  const series = perSeries.map((valuesByLabel) => {
    const boxes = categories.map((label) => {
      const values = valuesByLabel.get(label);
      return values ? computeBoxStats(values) : null;
    });
    return { points: boxes.map((b) => (b ? b.median : null)), boxes };
  });
  return { kind: "ok", xAxis: "category", categories, series };
}

/**
 * 系列の束 → 描画可能なデータ。系列ごとにテーブルが違ってよい。
 * ここが「集計層」の境界: 将来 CSV や外部エンジンに差し替えるときは
 * この関数と同じ出力を返す実装を用意すればよい。
 */
export function buildChartData(
  input: MultiChartConfig,
  maxRows = MAX_CHART_ROWS,
  maxValues = MAX_UNTHINNED_VALUES,
): ChartDataResult {
  if (input.series.length === 0) return { kind: "no-series" };
  // 行の合計が上限を超えたところからの系列は、参照先の無い系列と同じく空にする
  let rows = 0;
  const config: MultiChartConfig = {
    ...input,
    series: input.series.map((s) => {
      rows += s.table?.rows.length ?? 0;
      return s.table && rows > maxRows ? { ...s, table: null } : s;
    }),
  };

  if (config.chartType === "box") return buildBoxData(config, maxValues);

  if (config.chartType === "histogram") {
    // 全系列で共通のビンを使う（分布の比較ができるように）
    const perSeries = config.series.map((s) =>
      seriesColumnValues(s, s.yColumn)
        .map((v) => parseNumeric(v))
        .filter((v): v is number => v !== null)
    );
    const all = perSeries.flat();
    const binSpec = computeBins(all, config.series.length);
    if (!binSpec) return { kind: "empty" };
    const series = perSeries.map((values) => {
      const counts = new Array(binSpec.bins).fill(0);
      for (const v of values) {
        const i =
          binSpec.bins === 1
            ? 0
            : Math.min(binSpec.bins - 1, Math.floor((v - binSpec.start) / binSpec.width));
        counts[i]++;
      }
      return { points: counts as number[] };
    });
    return { kind: "ok", xAxis: "category", categories: binSpec.labels, series };
  }

  // 明示指定 > 値からの推定。棒も数値の X なら数値軸に載せる（以前は棒だけ
  // カテゴリ軸に固定していたので、2θ のような数値の X に棒を立てる図では毎回
  // 「数値」に切り替えないと範囲すら指定できなかった）。
  // ただし棒の日時 X はカテゴリ軸のまま — 1 本 1 レコードで数えるのが棒の読み方で、
  // 時間軸に載せると記録の間隔で棒幅と隙間がばらつく。時間軸にしたいときは明示する。
  // 文字ラベル（条件 A / B / C）は推定がカテゴリ軸を返すので変わらない
  const detected = detectXAxisKind(config.series.flatMap((s) => seriesColumnValues(s, s.xColumn)));
  const xKind =
    config.xAxisKind ??
    (config.chartType === "bar" && detected === "time" ? "category" : detected);

  if (xKind === "category") {
    // カテゴリ軸: 全系列の項目を出現順にマージし、各系列をそこへ整列する。
    // 項目は「ラベル＋系列の表の中で何回目か」で区別する（同じラベルの行を落とさない。
    // 別の表を重ねるときは n 回目どうしが並ぶ）。軸の文字はラベルのまま
    const categories: string[] = [];
    const catIndex = new Map<string, number>();
    /** 項目ごとの鍵（categories と同じ並び） */
    const keys: string[] = [];
    const errorByKeyOf = new Map<number, Map<string, number | null>>();
    const perSeries = config.series.map((s, si) => {
      if (!s.table) return new Map<string, number>();
      const xIdx = columnIndex(s.table.headers, s.xColumn);
      const yIdx = columnIndex(s.table.headers, s.yColumn);
      if (xIdx < 0 || yIdx < 0) return new Map<string, number>();
      const eIdx = s.errorColumn ? columnIndex(s.table.headers, s.errorColumn) : -1;
      const errorByKey = new Map<string, number | null>();
      if (eIdx >= 0) errorByKeyOf.set(si, errorByKey);
      const valueByKey = new Map<string, number>();
      const seen = new Map<string, number>();
      for (const r of s.table.rows) {
        const label = (r[xIdx] ?? "").trim();
        if (label === "") continue;
        const nth = (seen.get(label) ?? 0) + 1;
        seen.set(label, nth);
        const key = `${nth}:${label}`;
        if (!catIndex.has(key)) {
          catIndex.set(key, categories.length);
          categories.push(label);
          keys.push(key);
        }
        const y = parseNumeric(r[yIdx] ?? "");
        if (y !== null) {
          valueByKey.set(key, y);
          if (eIdx >= 0) errorByKey.set(key, parseErrorValue(r[eIdx] ?? ""));
        }
      }
      return valueByKey;
    });
    if (categories.length === 0) return { kind: "empty" };
    limitCategories(categories, config.series.length, maxValues);
    keys.length = categories.length;
    const series = perSeries.map((valueByKey, si) => {
      const errorByKey = errorByKeyOf.get(si);
      return {
        points: keys.map((key) => valueByKey.get(key) ?? null),
        ...(errorByKey ? { errors: keys.map((key) => errorByKey.get(key) ?? null) } : {}),
      };
    });
    return { kind: "ok", xAxis: "category", categories, series };
  }

  // time / value 軸: [x, y] ペア。x か y が読めない行はスキップ。x でソート
  const parseX = xKind === "time" ? parseDateTime : parseNumeric;
  const series = config.series.map((s) => {
    let points: Array<[number, number]> = [];
    let errors: Array<number | null> | undefined;
    if (s.table) {
      const xIdx = columnIndex(s.table.headers, s.xColumn);
      const yIdx = columnIndex(s.table.headers, s.yColumn);
      const eIdx = s.errorColumn ? columnIndex(s.table.headers, s.errorColumn) : -1;
      if (xIdx >= 0 && yIdx >= 0) {
        const rowErrors: Array<number | null> = [];
        for (const r of s.table.rows) {
          const x = parseX(r[xIdx] ?? "");
          const y = parseNumeric(r[yIdx] ?? "");
          if (x === null || y === null) continue;
          points.push([x, y]);
          if (eIdx >= 0) rowErrors.push(parseErrorValue(r[eIdx] ?? ""));
        }
        // "data" は表の行の順のまま（往復やループの線）。既定は X の昇順
        // （誤差は点と同じ行のものを、並べ替えたあとも対応させる）
        if (s.connect !== "data") {
          if (eIdx >= 0) {
            const order = points.map((_, i) => i).sort((a, b) => points[a][0] - points[b][0]);
            points = order.map((i) => points[i]);
            errors = order.map((i) => rowErrors[i]);
          } else {
            points.sort((a, b) => a[0] - b[0]);
          }
        } else if (eIdx >= 0) {
          errors = rowErrors;
        }
      }
    }
    return { points, ...(errors ? { errors } : {}) };
  });
  if (series.every((s) => s.points.length === 0)) return { kind: "empty" };
  return { kind: "ok", xAxis: xKind, categories: [], series };
}

/**
 * 段が縦に占める範囲（スタック表示で段名を四隅のどこに置くかの基準）。
 *
 * 段名はこの範囲の内側に収める — 上なら最大値の少し下、下なら最小値の少し上。
 * 外側へ逃がすと、上は隣の段に食い込み、下は枠から落ちて目盛りに被る。
 *
 * 見えている範囲だけで測るのが要点。範囲外の点まで含めると、X 範囲を絞ったときに
 * 段名が枠の外へ出て消える — 文献の回折線や参照スペクトルは表示範囲より先まで
 * 続くのがふつうで、原因の見えない不具合になる。
 * 範囲内に 1 点も無ければ null（その段は図に何も描かれないので名前も出さない）。
 */
export function rowExtentInRange(
  points: Array<[number, number]>,
  xMin: number | null,
  xMax: number | null
): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, y] of points) {
    if (xMin !== null && x < xMin) continue;
    if (xMax !== null && x > xMax) continue;
    if (y < min) min = y;
    if (y > max) max = y;
  }
  return Number.isFinite(min) ? { min, max } : null;
}

/** スタック変換の指定。perSeries は系列と同順（欠けは既定値として扱う） */
export type StackSpec = {
  normalize: "max" | "none";
  gap: number;
  order: "first-bottom" | "first-top";
  perSeries: Array<{ scale?: number; offsetAdjust?: number } | undefined>;
};

/**
 * 系列を縦にずらして積む（XRD などのスペクトル比較図）。
 *
 * 規格化してから段オフセットを足すだけで、ECharts 側に特別な機能は要らない。
 * 規格化が既定なのは、生値のままだと系列ごとに強度の桁が違って段間隔を
 * 決められないため。段の縦位置に意味は無くなる（a.u.）ので、描画側は
 * 縦軸の目盛りを隠す前提で使う。
 *
 * 元の値はここで失われるため、戻せるように offset / scale を各系列に残す。
 * カテゴリ軸は段のオフセットが目盛りとかみ合わないので何もしない。
 */
export function applyStack(
  result: Extract<ChartDataResult, { kind: "ok" }>,
  spec: StackSpec
): Extract<ChartDataResult, { kind: "ok" }> {
  if (result.xAxis === "category") return result;
  const count = result.series.length;
  const series = result.series.map((s, i) => {
    const points = s.points as Array<[number, number]>;
    const per = spec.perSeries[i];
    const userScale = per?.scale !== undefined && per.scale > 0 ? per.scale : 1;
    // 規格化: その段の最大値を 1 に。最大値が 0 以下なら割れないので素通しする。
    // XRD は 1 パターン数千点になるため Math.max(...spread) は使わない（引数上限で落ちる）
    let yMax = 0;
    for (const [, y] of points) if (y > yMax) yMax = y;
    const normScale = spec.normalize === "max" && yMax > 0 ? 1 / yMax : 1;
    const scale = normScale * userScale;
    // 段の位置。first-bottom は系列 1 が最下段（測定データを下に置く慣習）
    const step = spec.order === "first-bottom" ? i : count - 1 - i;
    const offset = step * spec.gap + (per?.offsetAdjust ?? 0);
    return {
      points: points.map(([x, y]) => [x, y * scale + offset] as [number, number]),
      offset,
      scale,
      // 誤差は元の尺度のまま持ち回る（描くときに scale を掛け、ツールチップはそのまま出す）
      ...(s.errors ? { errors: s.errors } : {}),
    };
  });
  return { ...result, series };
}

/**
 * スタックで変換した描画値を元の測定値に戻す（ツールチップ用）。
 * 未変換の系列はそのまま返す。
 */
export function unstackValue(drawn: number, series: ChartSeriesData | undefined): number {
  if (!series?.scale) return drawn;
  const raw = (drawn - (series.offset ?? 0)) / series.scale;
  // 規格化の割り戻しで 0.30000000000000004 のような桁が出るので丸める
  return Math.round(raw * 1e6) / 1e6;
}

/**
 * 表のセルを、計算・並べ替え・作図に渡す文字として読む。
 * 上付きの ^ は、数として読めるセル（10¹⁹・5 cm⁻³）だけに付ける。Ca²⁺ のような
 * 文字まで Ca^2+ にすると、分類の名前や Python へ渡す値が、画面に見えている文字と変わるため
 */
export function readCellDataText(cell: any): string {
  const plain = readCellText(cell);
  const value = readCellValueText(cell);
  // 素の読み方では空になるもの（リンク・数式だけのセル）は、中の文字を使う
  return plain !== "" && parseNumeric(value) === null ? plain : value;
}

/** BlockNote の table ブロックから headers / rows のテキストを取り出す */
export function readTableData(tableBlock: any): TableData | null {
  if (!tableBlock || tableBlock.type !== "table") return null;
  const rows: any[] = tableBlock.content?.rows ?? [];
  if (rows.length === 0) return null;
  // 見出しは列名の照合に使うので text だけ。本文は値として読む（readCellDataText）
  const cellText = (cell: any): string => {
    const content = Array.isArray(cell)
      ? cell
      : cell?.type === "tableCell"
        ? (cell.content ?? [])
        : null;
    if (!content) return "";
    return content
      .map((c: any) => (c?.type === "text" && typeof c.text === "string" ? c.text : ""))
      .join("")
      .trim();
  };
  const headers = (rows[0].cells ?? []).map(cellText);
  const dataRows = rows.slice(1).map((r: any) => (r.cells ?? []).map((c: any) => readCellDataText(c)));
  return { headers, rows: dataRows };
}
