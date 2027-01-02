// チャートブロックの設定（props.config に JSON で保存する全体設定）
//
// 系列（series）が第一級のデータモデル:
// 1 つの系列が「どのテーブルの・どの列を X/Y にするか」を自分で持つ。
// これにより複数のテーブルを 1 つのチャートに重ねられる。
// タブ構成は思考順序（何を見るか → スケール → 体裁）で、データの割り当ては
// 「何を見るか」= 種類・系列タブに属する。
//
// BlockNote の propSchema は primitive しか持てないため、設定一式を 1 つの
// JSON 文字列として保存する。ここで型とデフォルト・パースを一元管理し、
// 欠けたフィールドは常にデフォルトで埋める（後からフィールドを足しても
// 旧ノートが壊れない）。テーブルの参照は blockId — 表示名（表 1 等の自動名）は
// 毎回計算するだけなので、テーブルの並べ替えで参照は壊れない。

import { safeCssColor } from "../../lib/css-attr";
import { isNumericColumn, type ChartType, type TableData, type XAxisKind } from "./chart-data";
import { CHART_ASPECT_RATIOS, type ChartAspect } from "./chart-theme";
import type { DelimitedImportOptions } from "../../features/data-import/types";
import { parseChartAnnotations, type ChartAnnotation } from "./chart-annotations";
import { ANNOTATION_COLORS } from "../../features/image-annotations/geometry";
import type { AnnotationColor, StrokeWeight } from "../../features/image-annotations/types";

/** X 軸の目盛りの種類。auto は列の値から推定する */
export type XAxisKindSetting = "auto" | XAxisKind;

/**
 * 凡例の位置。
 * top-left / top-right はプロット枠の上（枠の左右端に揃える）。
 * inside-* はプロット枠の中の四隅。bottom は図の下・中央。
 */
export type LegendPosition =
  | "top-left"
  | "top-right"
  | "bottom"
  | "inside-top-left"
  | "inside-top-right"
  | "inside-bottom-left"
  | "inside-bottom-right";

export type LegendOrient = "horizontal" | "vertical";

/**
 * 凡例の範囲。枠を分割した図でだけ意味を持つ（分割していない図では同じ）。
 *
 * figure: 図全体で 1 つ。同じ名前の系列は枠をまたいで 1 項目にまとめ、色も揃える
 *   （4 枠に試料 A・B・C を描く図で、A が 4 回・4 色で並ぶのを防ぐ）。
 * panel: 枠ごとに、その枠の系列だけの凡例を枠の中に置く（枠ごとに中身が
 *   違う図。位置は枠内の四隅から選ぶ）。
 */
export type LegendScope = "figure" | "panel";

/**
 * 枠ごとの凡例は枠の中にしか置けないので、図全体用の位置（枠の上・図の下）を
 * 枠内の隅に読み替える。保存値は legendPosition 1 つのままにして、範囲を
 * 切り替えても位置の好みが失われないようにする
 */
export function legendPositionInsidePanel(
  position: LegendPosition
): Extract<LegendPosition, `inside-${string}`> {
  switch (position) {
    case "top-left":
      return "inside-top-left";
    case "top-right":
      return "inside-top-right";
    case "bottom":
      return "inside-bottom-left";
    default:
      return position;
  }
}

export type SeriesAxis = "left" | "right";

/** 系列ごとの種類（未指定はチャート全体の種類に従う）。histogram は全体専用 */
export type SeriesType = "line" | "bar" | "scatter";

/** 線の種類（折れ線） */
export type SeriesLineType = "solid" | "dashed" | "dotted";

/** 線の太さ（実寸は chart-theme.ts の CHART_LINE_WIDTHS） */
export type SeriesLineWidth = "thin" | "medium" | "thick";

/**
 * マーカーの形（ECharts の symbol 名をそのまま値にする）。
 * 白抜き（empty*）は点が重なっても下が見えるので、学術図では実用的。
 */
export type SeriesSymbolShape =
  | "circle"
  | "emptyCircle"
  | "rect"
  | "emptyRect"
  | "triangle"
  | "emptyTriangle"
  | "diamond"
  | "emptyDiamond";

/**
 * 折れ線のつなぎ方。x = X の昇順に並べてつなぐ（既定）、data = 表の行の順につなぐ
 *（往復やループの線。並べ替えると形が壊れる）
 */
export type SeriesConnect = "x" | "data";

/** マーカーの大きさ（実寸は chart-theme.ts の CHART_SYMBOL_SIZES） */
export type SeriesSymbolSize = "small" | "medium" | "large";

/**
 * 棒の幅（実寸は chart-theme.ts の CHART_BAR_WIDTHS）。auto は ECharts 任せ。
 * line は線の太さの棒（位置と高さだけのデータ = ピークの一覧などを、縦の線で示す）
 */
export type SeriesBarWidth = "auto" | "line" | "narrow" | "medium" | "wide";

/**
 * 系列に重ねる当てはめ線。linear = 最小二乗の直線（図の上で直線になる座標で当てる。
 * 対数の軸は log10 を取ってから当てる）。数値の X 軸のときだけ描く
 */
export type SeriesFit = "linear";
export const SERIES_FITS: SeriesFit[] = ["linear"];

/**
 * 図に重ねる目印。x-line / y-line は軸に垂直な線、x-band / y-band は範囲の帯。
 * しきい値・規格の範囲・「ここで加熱を始めた」などの印に使う（分野を問わない汎用の部品）
 */
export type ChartMarkKind = "x-line" | "y-line" | "x-band" | "y-band";
export const CHART_MARK_KINDS: ChartMarkKind[] = ["x-line", "y-line", "x-band", "y-band"];

export type ChartMark = {
  kind: ChartMarkKind;
  /**
   * 線の位置・帯の始まり。軸の値を文字で持つ（数値の軸は数、時間の軸は日時、
   * カテゴリの軸は項目名）。軸の範囲の入力欄と同じ扱い
   */
  value: string;
  /** 帯の終わり（帯だけ） */
  to?: string;
  /** 同じ名前の項目が並ぶカテゴリ軸で、value / to が何回目か（2 以上のときだけ） */
  nth?: number;
  toNth?: number;
  /** 印に添える文字（注記）。空なら文字なし */
  label?: string;
  /** 右の Y 軸の値として読む（y-line / y-band だけ。右の軸が無い枠では左で読む） */
  axis?: "right";
  /** どの枠に描くか（行優先の 0 起点）。未指定はすべての枠 */
  panelIndex?: number;
  /** 色（注釈の 6 色）。省略は灰色（今までの見た目） */
  color?: AnnotationColor;
  /** 線の太さ。省略は標準 */
  weight?: StrokeWeight;
  /** 線の種類。省略は破線（今までの見た目） */
  dash?: "solid" | "dashed";
};

/** 目印の上限（図 1 つあたり）と、文字の長さの上限 */
export const CHART_MARKS_MAX = 20;
export const CHART_MARK_VALUE_MAX = 40;
export const CHART_MARK_LABEL_MAX = 80;

/**
 * 目印の配列を読む（ノートの保存値・図の型・AI の提案の共通）。
 * 配列でなければ空。種類・値の型が違う要素は捨て、上限を超えたぶんは切る
 */
export function parseChartMarks(raw: unknown): ChartMark[] {
  if (!Array.isArray(raw)) return [];
  const out: ChartMark[] = [];
  for (const item of Array.from(raw as unknown[])) {
    if (out.length >= CHART_MARKS_MAX) break;
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const v = item as Record<string, unknown>;
    const kind = Object.prototype.hasOwnProperty.call(v, "kind") ? v.kind : undefined;
    if (!CHART_MARK_KINDS.includes(kind as ChartMarkKind)) continue;
    const text = (key: string, max: number): string | undefined => {
      const raw = Object.prototype.hasOwnProperty.call(v, key) ? v[key] : undefined;
      if (typeof raw !== "string") return undefined;
      const t = stripControlChars(raw).trim();
      return t === "" ? undefined : t.slice(0, max);
    };
    const value = text("value", CHART_MARK_VALUE_MAX);
    if (value === undefined) continue;
    const mark: ChartMark = { kind: kind as ChartMarkKind, value };
    if (kind === "x-band" || kind === "y-band") {
      const to = text("to", CHART_MARK_VALUE_MAX);
      if (to === undefined) continue;
      mark.to = to;
    }
    for (const k of kind === "x-band" ? (["nth", "toNth"] as const) : kind === "x-line" ? (["nth"] as const) : []) {
      const n = Object.prototype.hasOwnProperty.call(v, k) ? v[k] : undefined;
      if (typeof n === "number" && Number.isInteger(n) && n >= 2) mark[k] = n;
    }
    const label = text("label", CHART_MARK_LABEL_MAX);
    if (label !== undefined) mark.label = label;
    if ((kind === "y-line" || kind === "y-band") && v.axis === "right") mark.axis = "right";
    const pi = v.panelIndex;
    if (typeof pi === "number" && Number.isFinite(pi) && pi >= 0 && pi < 16) mark.panelIndex = Math.floor(pi);
    // 見た目（許可リスト以外は項目ごと落とす）
    const color = Object.prototype.hasOwnProperty.call(v, "color") ? v.color : undefined;
    if (ANNOTATION_COLORS.includes(color as AnnotationColor)) mark.color = color as AnnotationColor;
    const weight = Object.prototype.hasOwnProperty.call(v, "weight") ? v.weight : undefined;
    if (weight === "thin" || weight === "bold") mark.weight = weight;
    const dash = Object.prototype.hasOwnProperty.call(v, "dash") ? v.dash : undefined;
    if (dash === "solid" || dash === "dashed") mark.dash = dash;
    out.push(mark);
  }
  return out;
}

/**
 * 軸ごとの詳細設定（設定パネルの「詳細設定」に対応）。
 * 学術スタイルの既定（全表示・内向き目盛り・グリッドなし）から個別に外せる。
 */
export type AxisDetail = {
  /** 軸全体の表示（名前・線・目盛り・ラベルすべて） */
  show: boolean;
  /** 軸線の表示 */
  showLine: boolean;
  /** 目盛りの表示 */
  showTicks: boolean;
  /** 目盛りラベルの表示 */
  showLabels: boolean;
  /** 目盛りラベルの回転（null = 未設定） */
  labelRotate: number | null;
  /** 目盛りの向き（内向きが学術の既定） */
  tickInside: boolean;
  /** グリッド線の表示 */
  showGrid: boolean;
  /** 軸の向きを逆にする（横軸を大きい方から小さい方へ並べる図など）。未定義 = 逆にしない（旧ノート） */
  inverse?: boolean;
  /** 対数軸（数値軸のときだけ効く）。未定義 = 線形（旧ノート） */
  log?: boolean;
};

export const DEFAULT_AXIS_DETAIL: AxisDetail = {
  show: true,
  showLine: true,
  showTicks: true,
  showLabels: true,
  labelRotate: null,
  tickInside: true,
  showGrid: false,
  // inverse / log は未定義のまま（旧ノートと同じ = 逆向きでも対数でもない）
};

/**
 * 系列の参照先になる素材（区切りテキストのデータ素材）。
 *
 * ノート内のテーブルは blockId で指すが、素材は媒体ライブラリ（media index）の
 * fileId で指す。系列側の sourceBlockId には `asset:<fileId>` を入れて、テーブル参照と
 * 同じ道（テーブルの解決・付け替え・段名の解決）に乗せる — 参照の種類が増えても
 * 系列の側は「ソースのキー + 列名」のままで済む。
 *
 * 読み方（options）は取り込みダイアログで決めた値をそのまま持つ。tableMeta.source と
 * 同じ考え方で、同じ設定で読み直せることが「この線はどの生データのどこか」の
 * 再現性になる。推定に任せると、推定ロジックの改良で既存の図の列が入れ替わりうる。
 */
export type ChartAssetSource = {
  /** 素材の fileId（media index のキー） */
  fileId: string;
  /** 素材名。表示名（段名の既定・凡例）と、参照切れ時の手掛かりに使う */
  fileName: string;
  /** 区切りテキストの読み方（見出し行・終了行・区切り文字） */
  options: DelimitedImportOptions;
};

/** 素材ソースのキーの接頭辞。fileId と blockId を同じ文字列空間で見分ける */
export const ASSET_SOURCE_PREFIX = "asset:";

/** 素材の fileId → 系列の sourceBlockId に入れるキー */
export function assetSourceKey(fileId: string): string {
  return `${ASSET_SOURCE_PREFIX}${fileId}`;
}

/** そのキーが素材ソースを指しているか */
export function isAssetSourceKey(key: string): boolean {
  return key.startsWith(ASSET_SOURCE_PREFIX) && key.length > ASSET_SOURCE_PREFIX.length;
}

/** キー → 素材の fileId。素材ソースでなければ null */
export function assetFileIdFromKey(key: string): string | null {
  return isAssetSourceKey(key) ? key.slice(ASSET_SOURCE_PREFIX.length) : null;
}

/** 素材ソースの表示名。取り込んだ表の既定キャプションと同じく拡張子を落とす */
export function assetSourceLabel(source: Pick<ChartAssetSource, "fileName">): string {
  return source.fileName.replace(/\.[^.]+$/, "").trim() || source.fileName;
}

/**
 * 系列が選べる参照先の 1 件（設定 UI・段名の解決に渡す表示用の一覧）。
 * ノート内テーブルは常に読めるが、素材は読み込み中・参照切れがある。
 */
export type ChartSourceOption = {
  /** 系列の sourceBlockId に入る値（blockId か `asset:<fileId>`） */
  id: string;
  label: string;
  kind: "table" | "asset";
  /** 素材のみ: 読み込み中 / 素材が見つからない（未指定は読めている） */
  status?: "pending" | "missing";
};

/** 1 つの系列 = どのテーブルの・どの列を・どう描くか */
export type ChartSeriesConfig = {
  /**
   * 参照先のキー。ノート内テーブルなら blockId（表示名は毎回解決するので
   * 並べ替えに強い）、データ素材なら `asset:<fileId>`（config.assetSources に読み方を持つ）
   */
  sourceBlockId: string;
  /** X に使う列名（histogram では未使用） */
  xColumn: string;
  /** Y（値）に使う列名 */
  yColumn: string;
  /** 凡例・ツールチップの表示名。空なら列名 */
  label?: string;
  /** 系列色。未指定はパレット順 */
  color?: string;
  /** 割り当てる Y 軸。既定は left。right を使うと第 2 軸が現れる */
  axis?: SeriesAxis;
  /** 系列ごとの種類（折れ線に棒を重ねる等）。未指定はチャートの種類に従う */
  type?: SeriesType;
  /**
   * スタック表示のときだけ効く倍率。弱いピークを拡大して見せる用
   *（論文図で "×5" と添えるやつ）。未指定は 1
   */
  scale?: number;
  /** スタック表示のときだけ効く段位置の微調整。段が重なるときに手で逃がす */
  offsetAdjust?: number;
  // ── 見た目（種類ごとに効くものが違う。未指定は種類なりの既定 = 従来の描画）──
  /** 線の種類（折れ線）。未指定は実線 */
  lineType?: SeriesLineType;
  /** 線の太さ（折れ線）。未指定は中 */
  lineWidth?: SeriesLineWidth;
  /** マーカーの表示（折れ線）。未指定は表示する */
  showSymbol?: boolean;
  /** マーカーの形（折れ線・散布図）。未指定は種類なりの既定（折れ線は白抜き円） */
  symbol?: SeriesSymbolShape;
  /** マーカーの大きさ（折れ線・散布図）。未指定は中 */
  symbolSize?: SeriesSymbolSize;
  /** 棒の幅（棒）。未指定は自動 */
  barWidth?: SeriesBarWidth;
  /** つなぎ方（折れ線）。未指定は "x"（X の昇順に並べ替える = 従来の描画） */
  connect?: SeriesConnect;
  /** 階段状に描く（折れ線）。未指定は描かない */
  step?: boolean;
  /** 線の下を薄く塗る（折れ線。オフセット表示中は無視）。未指定は塗らない */
  area?: boolean;
  /**
   * 誤差の列（同じ参照先の列名）。値は ± の対称。折れ線・散布図・積み上げでない棒に
   * 縦のひげで描く。未指定はひげなし
   */
  errorColumn?: string;
  /**
   * 積み上げ（棒）。同じ Y 軸に割り当てた積み上げ系列同士が積み上がる。
   * スペクトル比較の StackConfig とは別物（あちらは折れ線を縦にずらす）
   */
  stacked?: boolean;
  /**
   * どの枠に描くか（行優先の 0 起点）。未指定・範囲外は枠 0。
   * 枠を分割していない図には出てこない
   */
  panelIndex?: number;
  /** 当てはめ線を重ねる（式と R² を線の端に添える）。未指定は重ねない */
  fit?: SeriesFit;
  /**
   * 箱ひげ図だけ: 値を分けるグループの列（同じ参照先の列名）。その列の値ごとに箱を作る。
   * 未指定は Y 列の値すべてで 1 つの箱。X 列とは別に持つ（種類を戻しても X は変わらない）
   */
  groupColumn?: string;
};

/** 段の名前をどこに出すか。inline = 各段の右端に直接（論文図の作法） */
import type { DisplayLabel } from "./rich-label";
import { ownGet } from "../../lib/own-table";

export type { DisplayLabel } from "./rich-label";

export type StackLabelMode = "inline" | "legend";

/** 段を積む向き。first-bottom = 系列 1 が最下段（測定データを下に置く慣習） */
export type StackOrder = "first-bottom" | "first-top";

/**
 * 段名を段のどの隅に置くか。凡例の位置と同じ選び方で、段の中の四隅から選ぶ
 *（段名は凡例の代わりに図の中へ直接出るものなので、位置の決め方もそろえる）。
 * 既定が右上なのは、オフセット表示したスペクトルの段名を右肩に置く紙面の作法に合わせたもの。
 */
export type StackLabelPosition = "top-left" | "top-right" | "bottom-left" | "bottom-right";

/**
 * スタック表示（XRD などのスペクトル比較）。
 *
 * 系列を縦にずらして 1 つの枠に積む。図を複数並べる方式では、各図が自分の
 * 余白を持つうえに縦軸名・横軸目盛りが図の数だけ出てしまい、論文図の形にならない。
 * 1 枠に積めば縦軸名も横軸も 1 つになり、範囲指定も自動的に共通になる。
 *
 * 縦方向は「規格化してからずらす」のが前提。生値のままだと系列ごとに桁が違って
 * 段間隔を決められないため、既定で各段の最大値を 1 に揃える。
 */
export type StackConfig = {
  enabled: boolean;
  /** 段ごとの規格化。max = その段の最大値を 1 に。none は生値のまま積む */
  normalize: "max" | "none";
  /** 段間隔（規格化後の単位。1.0 で隣と接する、1.15 で少し空く） */
  gap: number;
  order: StackOrder;
  labels: StackLabelMode;
  /** 段名（labels = inline）を置く隅 */
  labelPosition: StackLabelPosition;
};

export const DEFAULT_STACK_CONFIG: StackConfig = {
  enabled: false,
  normalize: "max",
  gap: 1.15,
  order: "first-bottom",
  labels: "inline",
  labelPosition: "top-right",
};

/** 段間隔の許容範囲（0 = 完全に重ねる。上限は段が潰れない現実的な値） */
export const STACK_GAP_RANGE = { min: 0, max: 5 } as const;

/**
 * 枠の分割（サブプロット）。
 *
 * 1 つのチャートブロックの中に N×M の枠を並べ、系列を枠に振り分ける。
 * オフセット表示（1 枠の中で系列を縦にずらす）とは階層関係にあり、
 * 「枠を分ける → 枠ごとにオフセット表示するか決める」の順で効く。
 * 縦軸の絶対値を保ったまま並べたいとき（物理量の違う 4 枚など）は枠を分け、
 * 5 段以上のスペクトルを重ねたいときはオフセット表示を使う。
 *
 * join* は「つなげる」= 枠間の余白を 0 にし、その向きの軸を共有する。
 * 余白だけ 0 にすると上の枠の目盛りが下の枠の天井に貼り付くので、
 * 余白と軸共有は不可分の 1 つの選択として扱う。自動判定はしない
 *（何が起きたかをユーザーが説明できる状態を保つため）。
 */
export type PanelsConfig = {
  /** 縦分割数 */
  rows: number;
  /** 横分割数 */
  cols: number;
  /** 縦に並ぶ枠をつなげる（X 軸を共有し、目盛りは最下段だけに出す） */
  joinVertical: boolean;
  /** 横に並ぶ枠をつなげる（Y 軸を共有し、目盛りは左端の列だけに出す） */
  joinHorizontal: boolean;
  /**
   * パネル記号 (a)(b)(c)(d) を各枠に振る。論文の図で枠を本文から指すための印。
   * 採番は枠の並び順（左上から行優先）で、枠数を変えれば自動で振り直る
   */
  showPanelLabels: boolean;
  /**
   * 記号を枠のどの隅に置くか。既定は左上（論文の作法）だが、そこにデータが
   * 通っていると重なるので、段名（StackLabelPosition）と同じく四隅から選べる
   */
  labelPosition: StackLabelPosition;
};

export const DEFAULT_PANELS_CONFIG: PanelsConfig = {
  rows: 1,
  cols: 1,
  joinVertical: false,
  joinHorizontal: false,
  showPanelLabels: false,
  labelPosition: "top-left",
};

/**
 * 分割数の上限。本文幅（~720px）に収める図なので、これ以上に割ると
 * 目盛りが読めない大きさになる
 */
export const PANEL_SPLIT_RANGE = { min: 1, max: 4 } as const;

/**
 * 枠ごとの軸の名前と範囲。
 *
 * 目盛りの体裁（線・目盛り・ラベル・グリッド）は図全体で揃えるべきものなので
 * ここには持たない。枠ごとに違ってよいのは「何の量か」と「どこからどこまでか」
 * の 2 つだけ — σ・S・PF・κ を並べる図で、名前も範囲も同じでは図にならない。
 *
 * つなげた向きは軸を共有するので、その向きに並ぶ枠は同じ設定を見る
 *（持ち主は axisOwnerPanel が決める）。共有しているのに枠ごとに別々の
 * 名前・範囲を持てると、どちらが効いているのか説明できなくなる。
 *
 * 未指定（undefined）はチャート側の既定に落ちる。空文字は「自動」の意味を持つ
 * 既存の規約に合わせるため、区別して保持する
 */
export type PanelAxisConfig = {
  xAxisName?: string;
  xMin?: string;
  xMax?: string;
  yAxisName?: string;
  yMin?: string;
  yMax?: string;
  yRightAxisName?: string;
  yRightMin?: string;
  yRightMax?: string;
};

/** 未指定を種類なりの既定で埋めた、描画・UI が使う実効スタイル */
export type ResolvedSeriesStyle = {
  lineType: SeriesLineType;
  lineWidth: SeriesLineWidth;
  showSymbol: boolean;
  symbol: SeriesSymbolShape;
  symbolSize: SeriesSymbolSize;
  barWidth: SeriesBarWidth;
  stacked: boolean;
};

/**
 * 系列の実効スタイル。既定値は「従来の描画」と一致させてあるので、
 * スタイルを一度も触っていない既存ノートは見た目が変わらない。
 * マーカーの形だけは種類で既定が違う（ECharts の既定: 折れ線は白抜き円、
 * 散布図は塗り円）ため、実効種類を受け取って解決する。
 */
export function resolveSeriesStyle(
  series: ChartSeriesConfig | undefined,
  effectiveType: SeriesType
): ResolvedSeriesStyle {
  return {
    lineType: series?.lineType ?? "solid",
    lineWidth: series?.lineWidth ?? "medium",
    showSymbol: series?.showSymbol ?? true,
    symbol: series?.symbol ?? (effectiveType === "line" ? "emptyCircle" : "circle"),
    symbolSize: series?.symbolSize ?? "medium",
    barWidth: series?.barWidth ?? "auto",
    stacked: series?.stacked ?? false,
  };
}

export type ChartBlockConfig = {
  chartType: ChartType;
  /** 系列（順序 = 描画順・凡例順）。データの割り当てはここが持つ */
  series: ChartSeriesConfig[];
  /** 図の下に表示するキャプション（論文の Figure caption 相当） */
  caption: string;
  /** 軸名。空なら列名から自動 */
  xAxisName: string;
  yAxisName: string;
  /** X 軸の目盛りの種類（auto = 値から推定）。棒・分布ではカテゴリ固定 */
  xAxisKind: XAxisKindSetting;
  /** X 軸の最小/最大。空文字 = 自動。時間軸は日時文字列、数値軸は数値で解釈 */
  xMin: string;
  xMax: string;
  /** 左 Y 軸の最小/最大。空文字 = 自動 */
  yMin: string;
  yMax: string;
  /** 右 Y 軸（第 2 軸）。right に割り当てた系列があるときだけ使われる */
  yRightAxisName: string;
  yRightMin: string;
  yRightMax: string;
  aspect: ChartAspect;
  /**
   * 図の幅（本文の図の幅 = min(本文幅, 720px) に対する割合。CHART_WIDTH_RATIO_MIN〜1）。
   * 左右の持ち手のドラッグで変える。高さは縦横比のまま一緒に縮む。旧ノートには無いので 1 で読む
   */
  widthRatio: number;
  showLegend: boolean;
  legendPosition: LegendPosition;
  legendOrient: LegendOrient;
  /** 凡例の範囲（図全体で 1 つ / 枠ごと）。分割していない図では効かない */
  legendScope: LegendScope;
  /**
   * 枠ごとの凡例の位置の上書き（要素 i が枠 i）。null / 欠けは図の legendPosition に
   * 従う。枠ごとの凡例のときだけ効く。データが通る隅は枠ごとに違う（σ は右下が
   * 空き、S は左上が空く）ので、図で 1 つの位置では必ずどこかの枠で被る
   */
  panelLegendPositions: Array<LegendPosition | null>;
  /** プロット領域の全周枠（黒 box） */
  showFrame: boolean;
  /**
   * 縦横の目盛りを等しくする（1 単位あたりの長さを X・Y で揃える）。X・Y とも数値の軸で、
   * 対数でなく、オフセット表示でないときだけ効く。未定義 = 揃えない（旧ノート）
   */
  equalAspect?: boolean;
  /** 軸ごとの詳細設定 */
  xAxisDetail: AxisDetail;
  yAxisDetail: AxisDetail;
  yRightAxisDetail: AxisDetail;
  /** 枠の分割（サブプロット）。既定は 1×1 = 分割なし */
  panels: PanelsConfig;
  /**
   * 枠 0 のオフセット表示（スペクトル比較）。分割していない図ではこれだけが使われる。
   * 既存ノートとの互換のため、枠 0 のぶんはこのキーのまま置いてある
   */
  stack: StackConfig;
  /**
   * 枠 1 以降の軸の名前・範囲（要素 i が枠 i+1）。枠 0 は既存の xAxisName /
   * yMin などをそのまま使うので、分割していないノートの JSON は変わらない。
   * 参照は panelAxis() を通す
   */
  panelAxes: PanelAxisConfig[];
  /**
   * 枠 1 以降のオフセット表示（要素 i が枠 i+1 に対応）。
   * 枠 0 を stack に残したまま追加できるので、旧ノートの意味が変わらない。
   * 参照は stackConfigForPanel() を通す
   */
  panelStacks: StackConfig[];
  /**
   * 系列が参照するデータ素材（ノートの外にある生データ）。
   * 系列の sourceBlockId が `asset:<fileId>` のとき、ここから読み方を引く。
   * 旧ノートには無いので空配列で読まれる
   */
  assetSources: ChartAssetSource[];
  /**
   * 最後に当てた「図の型」の記録（どの型の既定を当てたか）。描画には使わない。
   * 型を当てた後に設定を変えても残る（当てた事実の記録）。旧ノートには無い
   */
  figureType?: FigureTypeRecord;
  /** 図に重ねる目印（基準線・帯・注記）。旧ノートには無い（キーごと持たない） */
  marks?: ChartMark[];
  /**
   * 図に重ねる注釈（データ座標の文字・矢印・四角・円。画像の注釈と同じ見た目と操作）。
   * 旧ノートには無い（キーごと持たない）。Y は左の軸で読む
   */
  annotations?: ChartAnnotation[];
};

/** 当てた図の型の記録 */
export type FigureTypeRecord = { id: string; version: string; name: string };

export const DEFAULT_CHART_CONFIG: ChartBlockConfig = {
  chartType: "line",
  series: [],
  caption: "",
  xAxisName: "",
  yAxisName: "",
  xAxisKind: "auto",
  xMin: "",
  xMax: "",
  yMin: "",
  yMax: "",
  yRightAxisName: "",
  yRightMin: "",
  yRightMax: "",
  aspect: "standard",
  widthRatio: 1,
  showLegend: true,
  legendPosition: "top-left",
  legendOrient: "horizontal",
  legendScope: "figure",
  panelLegendPositions: [],
  showFrame: true,
  xAxisDetail: DEFAULT_AXIS_DETAIL,
  yAxisDetail: DEFAULT_AXIS_DETAIL,
  yRightAxisDetail: DEFAULT_AXIS_DETAIL,
  panels: DEFAULT_PANELS_CONFIG,
  panelAxes: [],
  stack: DEFAULT_STACK_CONFIG,
  panelStacks: [],
  assetSources: [],
};

export const CHART_TYPES: ChartType[] = ["line", "bar", "scatter", "histogram", "box"];
const DELIMITERS: DelimitedImportOptions["delimiter"][] = ["comma", "tab", "space", "custom"];
export const SERIES_TYPES: SeriesType[] = ["line", "bar", "scatter"];
export const LINE_TYPES: SeriesLineType[] = ["solid", "dashed", "dotted"];
export const LINE_WIDTHS: SeriesLineWidth[] = ["thin", "medium", "thick"];
export const SYMBOL_SHAPES: SeriesSymbolShape[] = [
  "circle",
  "emptyCircle",
  "rect",
  "emptyRect",
  "triangle",
  "emptyTriangle",
  "diamond",
  "emptyDiamond",
];
export const SERIES_CONNECTS: SeriesConnect[] = ["x", "data"];
export const SYMBOL_SIZES: SeriesSymbolSize[] = ["small", "medium", "large"];
export const BAR_WIDTHS: SeriesBarWidth[] = ["auto", "line", "narrow", "medium", "wide"];
export const STACK_LABEL_POSITIONS: StackLabelPosition[] = [
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
];
export const LEGEND_POSITIONS: LegendPosition[] = [
  "top-left",
  "top-right",
  "bottom",
  "inside-top-left",
  "inside-top-right",
  "inside-bottom-left",
  "inside-bottom-right",
];

/** 1 つのグラフで読む系列の数の上限 */
const MAX_SERIES = 2_000;

function parseSeries(raw: unknown): ChartSeriesConfig[] {
  if (!Array.isArray(raw)) return [];
  const out: ChartSeriesConfig[] = [];
  for (const value of raw) {
    if (out.length >= MAX_SERIES) break;
    if (typeof value !== "object" || value === null) continue;
    const v = value as any;
    if (typeof v.sourceBlockId !== "string" || typeof v.yColumn !== "string") continue;
    const entry: ChartSeriesConfig = {
      sourceBlockId: v.sourceBlockId,
      xColumn: typeof v.xColumn === "string" ? v.xColumn : "",
      yColumn: v.yColumn,
    };
    if (typeof v.label === "string" && v.label.trim() !== "") entry.label = v.label;
    // 色は見た目（凡例の印・図の線）にそのまま入るので、色の書き方だけを通す（それ以外は系列の既定色）
    const color = safeCssColor(v.color);
    if (color) entry.color = color;
    if (v.axis === "right") entry.axis = "right";
    if (SERIES_TYPES.includes(v.type)) entry.type = v.type;
    // 倍率 0 以下は系列を消してしまうので読み捨てる（1 として扱う）
    if (typeof v.scale === "number" && Number.isFinite(v.scale) && v.scale > 0) {
      entry.scale = v.scale;
    }
    if (typeof v.offsetAdjust === "number" && Number.isFinite(v.offsetAdjust)) {
      entry.offsetAdjust = v.offsetAdjust;
    }
    // 見た目: 知らない値は落として既定に戻す（壊れた設定で描けなくなるより、
    // 既定の学術スタイルで描けるほうがよい）
    if (LINE_TYPES.includes(v.lineType)) entry.lineType = v.lineType;
    if (LINE_WIDTHS.includes(v.lineWidth)) entry.lineWidth = v.lineWidth;
    if (typeof v.showSymbol === "boolean") entry.showSymbol = v.showSymbol;
    if (SYMBOL_SHAPES.includes(v.symbol)) entry.symbol = v.symbol;
    if (SYMBOL_SIZES.includes(v.symbolSize)) entry.symbolSize = v.symbolSize;
    if (BAR_WIDTHS.includes(v.barWidth)) entry.barWidth = v.barWidth;
    if (typeof v.stacked === "boolean") entry.stacked = v.stacked;
    if (SERIES_CONNECTS.includes(v.connect)) entry.connect = v.connect;
    if (typeof v.step === "boolean") entry.step = v.step;
    if (typeof v.area === "boolean") entry.area = v.area;
    if (SERIES_FITS.includes(v.fit)) entry.fit = v.fit;
    // 誤差の列は空でない列名だけ（実在の確認は描画側。列が無ければひげなしで描く）
    if (typeof v.errorColumn === "string" && v.errorColumn.trim() !== "") {
      entry.errorColumn = v.errorColumn;
    }
    // グループの列も空でない列名だけ（実在の確認は描画側。列が無ければその系列は箱を作らない）
    if (typeof v.groupColumn === "string" && v.groupColumn.trim() !== "") {
      entry.groupColumn = v.groupColumn;
    }
    // 枠番号は整数のみ。範囲の検査は枠数を知る seriesPanelIndex() 側で行う
    //（設定を読む時点では分割数が確定していないため）
    if (typeof v.panelIndex === "number" && Number.isFinite(v.panelIndex) && v.panelIndex >= 0) {
      entry.panelIndex = Math.floor(v.panelIndex);
    }
    out.push(entry);
  }
  return out;
}

/**
 * 素材ソースを読む。読み方（options）が欠けた・壊れたエントリは落とす — 推定で
 * 補うと、系列が指していた列と別の列を描きかねない。同じ fileId は先勝ち。
 */
function parseAssetSources(raw: unknown): ChartAssetSource[] {
  if (!Array.isArray(raw)) return [];
  const out: ChartAssetSource[] = [];
  const seen = new Set<string>();
  for (const value of raw) {
    if (typeof value !== "object" || value === null) continue;
    const v = value as any;
    if (typeof v.fileId !== "string" || v.fileId === "" || seen.has(v.fileId)) continue;
    const o = typeof v.options === "object" && v.options !== null ? v.options : null;
    if (!o) continue;
    const headerRow = Number(o.headerRow);
    const endRow = Number(o.endRow);
    if (!Number.isInteger(headerRow) || headerRow < 1) continue;
    if (!Number.isInteger(endRow) || endRow < headerRow) continue;
    if (!DELIMITERS.includes(o.delimiter)) continue;
    const options: DelimitedImportOptions = {
      headerRow,
      endRow,
      delimiter: o.delimiter,
      collapseConsecutive: o.collapseConsecutive === true,
    };
    if (typeof o.customDelimiter === "string" && o.customDelimiter !== "") {
      options.customDelimiter = o.customDelimiter;
    }
    if (o.lineUnit === "record") options.lineUnit = "record";
    seen.add(v.fileId);
    out.push({
      fileId: v.fileId,
      fileName: typeof v.fileName === "string" ? v.fileName : "",
      options,
    });
  }
  return out;
}

/**
 * どの系列からも参照されなくなった素材ソースを落とす。
 * 素材ソースは「いま描いている生データ」の一覧であって、候補の棚ではない。
 * 残すと、描いていない素材が「このノートで使われている」として来歴に載り続ける。
 */
export function pruneAssetSources(config: ChartBlockConfig): ChartBlockConfig {
  if (config.assetSources.length === 0) return config;
  const referenced = new Set(
    config.series.map((s) => assetFileIdFromKey(s.sourceBlockId)).filter((id): id is string => !!id)
  );
  const kept = config.assetSources.filter((a) => referenced.has(a.fileId));
  return kept.length === config.assetSources.length ? config : { ...config, assetSources: kept };
}

/** このチャートが参照している素材の fileId（来歴・利用ノートの集計用） */
export function collectChartAssetFileIds(config: ChartBlockConfig): string[] {
  return config.assetSources.map((a) => a.fileId);
}

/** スタック設定を部分マージで読む（旧ノートには存在しないので全欠けが常態） */
function parsePanels(raw: unknown): PanelsConfig {
  const v = (typeof raw === "object" && raw !== null ? raw : {}) as any;
  const count = (n: unknown, d: number) =>
    typeof n === "number" && Number.isFinite(n)
      ? Math.min(PANEL_SPLIT_RANGE.max, Math.max(PANEL_SPLIT_RANGE.min, Math.floor(n)))
      : d;
  return {
    rows: count(v.rows, DEFAULT_PANELS_CONFIG.rows),
    cols: count(v.cols, DEFAULT_PANELS_CONFIG.cols),
    joinVertical: typeof v.joinVertical === "boolean" ? v.joinVertical : false,
    joinHorizontal: typeof v.joinHorizontal === "boolean" ? v.joinHorizontal : false,
    showPanelLabels: typeof v.showPanelLabels === "boolean" ? v.showPanelLabels : false,
    labelPosition: STACK_LABEL_POSITIONS.includes(v.labelPosition)
      ? v.labelPosition
      : DEFAULT_PANELS_CONFIG.labelPosition,
  };
}

function parsePanelAxis(raw: unknown): PanelAxisConfig {
  const v = (typeof raw === "object" && raw !== null ? raw : {}) as any;
  const out: PanelAxisConfig = {};
  // 文字列だけを拾う。空文字は「自動」を意味する有効な値なので落とさない
  for (const key of [
    "xAxisName",
    "xMin",
    "xMax",
    "yAxisName",
    "yMin",
    "yMax",
    "yRightAxisName",
    "yRightMin",
    "yRightMax",
  ] as const) {
    if (typeof v[key] === "string") out[key] = v[key];
  }
  return out;
}

export function parseStack(raw: unknown): StackConfig {
  const v = (typeof raw === "object" && raw !== null ? raw : {}) as any;
  const gap =
    typeof v.gap === "number" && Number.isFinite(v.gap)
      ? Math.min(STACK_GAP_RANGE.max, Math.max(STACK_GAP_RANGE.min, v.gap))
      : DEFAULT_STACK_CONFIG.gap;
  return {
    enabled: typeof v.enabled === "boolean" ? v.enabled : DEFAULT_STACK_CONFIG.enabled,
    normalize: v.normalize === "none" ? "none" : DEFAULT_STACK_CONFIG.normalize,
    gap,
    order: v.order === "first-top" ? "first-top" : DEFAULT_STACK_CONFIG.order,
    labels: v.labels === "legend" ? "legend" : DEFAULT_STACK_CONFIG.labels,
    labelPosition: STACK_LABEL_POSITIONS.includes(v.labelPosition)
      ? v.labelPosition
      : DEFAULT_STACK_CONFIG.labelPosition,
  };
}

/** 図の型の id の形（chart-type.ts の検証と、記録の読み取りで共有する） */
export const FIGURE_TYPE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

// 制御文字・改行・双方向制御文字（表示を乗っ取れるので文字列から除く）
const UNSAFE_RANGES: Array<[number, number]> = [
  [0x00, 0x1f], // C0 制御文字（改行・タブを含む）
  [0x7f, 0x9f], // DEL・C1 制御文字
  [0x200e, 0x200f], // 左右方向の印
  [0x2028, 0x2029], // 行・段落の区切り
  [0x202a, 0x202e], // 双方向の埋め込み・上書き
  [0x2066, 0x2069], // 双方向の分離
];
const UNSAFE_TEXT = new RegExp(
  "[" +
    UNSAFE_RANGES.map(([lo, hi]) => `${String.fromCodePoint(lo)}-${String.fromCodePoint(hi)}`).join("") +
    "]",
  "g"
);

/** 外から来た文字列から、制御文字・改行・双方向制御文字を除く */
export function stripControlChars(s: string): string {
  return s.replace(UNSAFE_TEXT, "");
}

/** 当てた図の型の記録を読む。id が型の id の形でなければ記録ごと捨てる。名前・版は制御文字を除いて丸める */
function parseFigureType(raw: unknown): FigureTypeRecord | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const v = raw as any;
  if (typeof v.id !== "string" || typeof v.version !== "string" || typeof v.name !== "string") {
    return undefined;
  }
  if (!FIGURE_TYPE_ID_PATTERN.test(v.id)) return undefined;
  const name = stripControlChars(v.name).trim().slice(0, 120);
  const version = stripControlChars(v.version).trim().slice(0, 32);
  if (name === "" || version === "") return undefined;
  return { id: v.id, version, name };
}

/** 軸の詳細設定を部分マージで読む（欠けはデフォルト、旧グリッドフラグを引き継げる） */
export function parseAxisDetail(raw: unknown, gridFallback: boolean): AxisDetail {
  const v = (typeof raw === "object" && raw !== null ? raw : {}) as any;
  const bool = (x: unknown, d: boolean) => (typeof x === "boolean" ? x : d);
  return {
    show: bool(v.show, DEFAULT_AXIS_DETAIL.show),
    showLine: bool(v.showLine, DEFAULT_AXIS_DETAIL.showLine),
    showTicks: bool(v.showTicks, DEFAULT_AXIS_DETAIL.showTicks),
    showLabels: bool(v.showLabels, DEFAULT_AXIS_DETAIL.showLabels),
    // 回転は -90〜90 度に収める（ECharts に極端な値を渡さない）
    labelRotate:
      typeof v.labelRotate === "number" && Number.isFinite(v.labelRotate)
        ? Math.min(90, Math.max(-90, v.labelRotate))
        : null,
    tickInside: bool(v.tickInside, DEFAULT_AXIS_DETAIL.tickInside),
    showGrid: bool(v.showGrid, gridFallback),
    // 旧ノートに無い項目は、キーごと持たせない（保存する JSON を変えない）
    ...(typeof v.inverse === "boolean" ? { inverse: v.inverse } : {}),
    ...(typeof v.log === "boolean" ? { log: v.log } : {}),
  };
}

/**
 * 旧形式（チャート全体で 1 テーブル参照: sourceBlockId + xColumn + yColumns +
 * seriesOptions）を系列モデルに変換する。props.sourceBlockId は呼び出し側から
 * 渡してもらう（旧形式は config の外に持っていたため）。
 */
function migrateLegacyConfig(parsed: any, legacySourceBlockId: string): ChartSeriesConfig[] {
  const yColumns: string[] = Array.isArray(parsed.yColumns)
    ? parsed.yColumns.filter((v: unknown) => typeof v === "string")
    : [];
  const xColumn = typeof parsed.xColumn === "string" ? parsed.xColumn : "";
  if (!legacySourceBlockId) return [];
  // histogram は対象列を xColumn に持っていた → yColumn に移す
  if (parsed.chartType === "histogram" && xColumn) {
    return [{ sourceBlockId: legacySourceBlockId, xColumn: "", yColumn: xColumn }];
  }
  const options = typeof parsed.seriesOptions === "object" && parsed.seriesOptions !== null
    ? parsed.seriesOptions
    : {};
  return yColumns.slice(0, MAX_SERIES).map((yColumn) => {
    const o = ownGet<any>((options as any), yColumn) ?? {};
    const entry: ChartSeriesConfig = { sourceBlockId: legacySourceBlockId, xColumn, yColumn };
    if (typeof o.label === "string" && o.label.trim() !== "") entry.label = o.label;
    const color = safeCssColor(o.color);
    if (color) entry.color = color;
    if (o.axis === "right") entry.axis = "right";
    return entry;
  });
}

/** 図の幅の割合の下限。これより狭いと軸の目盛りと凡例が潰れて読めない */
export const CHART_WIDTH_RATIO_MIN = 0.3;

/** 図の幅の割合を 0.3〜1 に収める（数でないもの・壊れた値は 1 = 本文の図の幅いっぱい） */
export function clampChartWidthRatio(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 1;
  return Math.min(1, Math.max(CHART_WIDTH_RATIO_MIN, Math.round(v * 1000) / 1000));
}

export function parseChartBlockConfig(raw: string, legacySourceBlockId = ""): ChartBlockConfig {
  let parsed: any = {};
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
  }
  if (typeof parsed !== "object" || parsed === null) parsed = {};
  const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const series = Array.isArray(parsed.series)
    ? parseSeries(parsed.series)
    : migrateLegacyConfig(parsed, legacySourceBlockId);
  const figureType = parseFigureType(parsed.figureType);
  const marks = parseChartMarks(parsed.marks);
  const annotations = parseChartAnnotations(parsed.annotations);
  return {
    chartType: CHART_TYPES.includes(parsed.chartType) ? parsed.chartType : DEFAULT_CHART_CONFIG.chartType,
    series,
    caption: str(parsed.caption, ""),
    xAxisName: str(parsed.xAxisName, ""),
    yAxisName: str(parsed.yAxisName, ""),
    xAxisKind: ["auto", "category", "value", "time"].includes(parsed.xAxisKind)
      ? parsed.xAxisKind
      : "auto",
    xMin: str(parsed.xMin, ""),
    xMax: str(parsed.xMax, ""),
    yMin: str(parsed.yMin, ""),
    yMax: str(parsed.yMax, ""),
    yRightAxisName: str(parsed.yRightAxisName, ""),
    yRightMin: str(parsed.yRightMin, ""),
    yRightMax: str(parsed.yRightMax, ""),
    aspect: parsed.aspect in CHART_ASPECT_RATIOS ? parsed.aspect : DEFAULT_CHART_CONFIG.aspect,
    widthRatio: clampChartWidthRatio(parsed.widthRatio),
    showLegend: bool(parsed.showLegend, DEFAULT_CHART_CONFIG.showLegend),
    legendPosition: LEGEND_POSITIONS.includes(parsed.legendPosition)
      ? parsed.legendPosition
      : DEFAULT_CHART_CONFIG.legendPosition,
    legendOrient: parsed.legendOrient === "vertical" ? "vertical" : "horizontal",
    legendScope: parsed.legendScope === "panel" ? "panel" : "figure",
    panelLegendPositions: Array.isArray(parsed.panelLegendPositions)
      ? parsed.panelLegendPositions.map((v: unknown) =>
          LEGEND_POSITIONS.includes(v as LegendPosition) ? (v as LegendPosition) : null
        )
      : [],
    showFrame: bool(parsed.showFrame, DEFAULT_CHART_CONFIG.showFrame),
    // 旧ノートに無い項目は、キーごと持たせない（保存する JSON を変えない）
    ...(typeof parsed.equalAspect === "boolean" ? { equalAspect: parsed.equalAspect } : {}),
    // 旧フィールド showGrid（一括）/ showGridX / showGridY は軸詳細のグリッドに引き継ぐ
    xAxisDetail: parseAxisDetail(
      parsed.xAxisDetail,
      bool(parsed.showGridX, bool(parsed.showGrid, false))
    ),
    yAxisDetail: parseAxisDetail(
      parsed.yAxisDetail,
      bool(parsed.showGridY, bool(parsed.showGrid, false))
    ),
    yRightAxisDetail: parseAxisDetail(parsed.yRightAxisDetail, false),
    panels: parsePanels(parsed.panels),
    panelAxes: Array.isArray(parsed.panelAxes) ? parsed.panelAxes.map(parsePanelAxis) : [],
    stack: parseStack(parsed.stack),
    panelStacks: Array.isArray(parsed.panelStacks) ? parsed.panelStacks.map(parseStack) : [],
    assetSources: parseAssetSources(parsed.assetSources),
    ...(figureType ? { figureType } : {}),
    ...(marks.length > 0 ? { marks } : {}),
    ...(annotations.length > 0 ? { annotations } : {}),
  };
}

export function serializeChartBlockConfig(config: ChartBlockConfig): string {
  return JSON.stringify(config);
}

/** 枠の総数（行優先で 0..count-1 が有効な枠番号） */
export function panelCount(config: Pick<ChartBlockConfig, "panels">): number {
  return config.panels.rows * config.panels.cols;
}

/**
 * 系列が描かれる枠。範囲外は枠 0 に落とす — 分割数を減らしたときに
 * 系列が消えてはいけない（設定は残るので、分割し直せば元の枠に戻る）
 */
export function seriesPanelIndex(series: ChartSeriesConfig | undefined, count: number): number {
  const i = series?.panelIndex ?? 0;
  return i >= 0 && i < count ? i : 0;
}

/**
 * その枠の軸設定を実際に持っている枠。
 *
 * つなげた向きは軸を共有するので、設定の持ち主は端の枠に寄せる
 *（縦につなげた列の X は最上段、横につなげた行の Y は左端）。
 * 枠 2 の X を触ると枠 1 の X も動くのは、その 2 つが同じ軸を見ているため
 */
export function axisOwnerPanel(
  panels: PanelsConfig,
  panelIndex: number,
  axis: "x" | "y"
): number {
  const cols = Math.max(1, panels.cols);
  if (axis === "x") return panels.joinVertical ? panelIndex % cols : panelIndex;
  return panels.joinHorizontal ? Math.floor(panelIndex / cols) * cols : panelIndex;
}

/**
 * 枠 n の軸の名前・範囲。枠 0 はチャート側の既存フィールド、枠 1 以降は
 * panelAxes[n - 1]。未設定の項目はチャート側の値に落ちるので、分割した直後は
 * どの枠も今までと同じ設定から始まる
 */
export function panelAxis(config: ChartBlockConfig, panelIndex: number): Required<PanelAxisConfig> {
  const stored = panelIndex <= 0 ? {} : (config.panelAxes[panelIndex - 1] ?? {});
  const pick = (key: keyof PanelAxisConfig) => stored[key] ?? config[key];
  return {
    xAxisName: pick("xAxisName"),
    xMin: pick("xMin"),
    xMax: pick("xMax"),
    yAxisName: pick("yAxisName"),
    yMin: pick("yMin"),
    yMax: pick("yMax"),
    yRightAxisName: pick("yRightAxisName"),
    yRightMin: pick("yRightMin"),
    yRightMax: pick("yRightMax"),
  };
}

/** 枠 n の軸設定を書き換えた設定を返す（保存先の振り分けを隠す） */
export function withPanelAxis(
  config: ChartBlockConfig,
  panelIndex: number,
  patch: PanelAxisConfig
): ChartBlockConfig {
  if (panelIndex <= 0) return { ...config, ...patch };
  const panelAxes = [...config.panelAxes];
  while (panelAxes.length < panelIndex) panelAxes.push({});
  panelAxes[panelIndex - 1] = { ...panelAxes[panelIndex - 1], ...patch };
  return { ...config, panelAxes };
}

/**
 * 枠 n の凡例の実効位置（枠ごとの凡例のとき）。上書きがあればそれ、無ければ図の
 * 位置。どちらも枠の中に読み替えて返す
 */
export function panelLegendPosition(
  config: Pick<ChartBlockConfig, "legendPosition" | "panelLegendPositions">,
  panelIndex: number
): ReturnType<typeof legendPositionInsidePanel> {
  return legendPositionInsidePanel(config.panelLegendPositions[panelIndex] ?? config.legendPosition);
}

/** 枠 n の凡例位置の上書きを書く（null = 図の設定に従う）。末尾の null は落とす */
export function withPanelLegendPosition(
  config: ChartBlockConfig,
  panelIndex: number,
  position: LegendPosition | null
): ChartBlockConfig {
  const next = [...config.panelLegendPositions];
  while (next.length <= panelIndex) next.push(null);
  next[panelIndex] = position;
  while (next.length > 0 && next[next.length - 1] === null) next.pop();
  return { ...config, panelLegendPositions: next };
}

/**
 * 枠 n のオフセット表示の設定。枠 0 は stack、枠 1 以降は panelStacks[n - 1]。
 * 保存先が 2 つに分かれているのは既存ノートの stack を動かさないためで、
 * 読む側はこの関数だけを見ればよい
 */
export function stackConfigForPanel(
  config: Pick<ChartBlockConfig, "stack" | "panelStacks">,
  panelIndex: number
): StackConfig {
  if (panelIndex <= 0) return config.stack;
  return config.panelStacks[panelIndex - 1] ?? DEFAULT_STACK_CONFIG;
}

/** 枠 n のオフセット表示を差し替えた設定を返す（保存先の振り分けを隠す） */
export function withStackConfigForPanel(
  config: ChartBlockConfig,
  panelIndex: number,
  stack: StackConfig
): ChartBlockConfig {
  if (panelIndex <= 0) return { ...config, stack };
  const panelStacks = [...config.panelStacks];
  while (panelStacks.length < panelIndex) panelStacks.push(DEFAULT_STACK_CONFIG);
  panelStacks[panelIndex - 1] = stack;
  return { ...config, panelStacks };
}

/** 系列の表示名（label 優先、無ければ Y 列名） */
export function seriesConfigDisplayName(series: ChartSeriesConfig): string {
  return seriesConfigDisplayLabel(series).text;
}

/**
 * 表示名と、それを人が書いたかどうか。
 *
 * `authored` が真なのは、系列の表示名の欄にユーザーが自分で打った文字列だけ。
 * 欄が空のときに入る列名は生データの識別子であって表示のための文字ではないので、
 * LaTeX 記法として読んではいけない（`temp_c` が勝手に添字になってしまう）。
 */
export function seriesConfigDisplayLabel(series: ChartSeriesConfig): DisplayLabel {
  const label = series.label?.trim();
  return label ? { text: label, authored: true } : { text: series.yColumn, authored: false };
}

/**
 * スタック時の段名。label > テーブル名 > Y 列名 の順で解決する。
 *
 * 通常の凡例と違って既定値がテーブル名なのは、スペクトル比較では各段が
 * 「別の試料・別の文献」であって「別の列」ではないため。XRD なら全段の Y 列が
 * Intensity なので、列名を出すと段の区別がつかない。
 */
export function stackSeriesDisplayName(
  series: ChartSeriesConfig,
  tableLabel: string | undefined
): string {
  return stackSeriesDisplayLabel(series, tableLabel).text;
}

/** スタック時の段名と、その出どころ。テーブル名は本文側の文字なので素通しにする */
export function stackSeriesDisplayLabel(
  series: ChartSeriesConfig,
  tableLabel: string | undefined
): DisplayLabel {
  const label = series.label?.trim();
  if (label) return { text: label, authored: true };
  return { text: tableLabel?.trim() || series.yColumn, authored: false };
}

/**
 * スタック表示が実際に効くか。
 *
 * ヒストグラムは縦軸が度数そのもので、段をずらすと数え上げの意味が壊れる。
 * カテゴリ軸も段のオフセットが目盛りとかみ合わないため外す（軸種は
 * データを読んで初めて決まるので、呼び出し側から渡してもらう）。
 */
export function isStackActive(config: ChartBlockConfig, xAxisKind?: XAxisKind): boolean {
  return isPanelStackActive(config, 0, xAxisKind, config.series.length);
}

/**
 * 枠 n でオフセット表示が効くか。枠に系列が 1 本も無ければ効かない
 *（分割した直後の空の枠で段の計算を走らせない）
 */
export function isPanelStackActive(
  config: ChartBlockConfig,
  panelIndex: number,
  xAxisKind: XAxisKind | undefined,
  panelSeriesCount: number
): boolean {
  if (!stackConfigForPanel(config, panelIndex).enabled) return false;
  if (config.chartType === "histogram" || config.chartType === "box") return false;
  if (xAxisKind === "category") return false;
  return panelSeriesCount > 0;
}

/** right 軸に割り当てられた系列があるか */
export function usesRightAxis(config: ChartBlockConfig): boolean {
  return config.series.some((s) => s.axis === "right");
}

/**
 * 参照先を替えたとき、同名列が無ければ新しい表の妥当な列に付け替える。
 * 参照先はノート内テーブルでも素材でも同じ扱い（表として読めた後は区別しない）。
 */
export function retargetSeries(
  series: ChartSeriesConfig,
  newSourceKey: string,
  table: TableData | null
): ChartSeriesConfig {
  if (!table) return { ...series, sourceBlockId: newSourceKey };
  const headers = table.headers.filter((h) => h.trim() !== "");
  const numeric = headers.filter((h) => isNumericColumn(table, h));
  const xColumn = headers.includes(series.xColumn) ? series.xColumn : (table.headers[0] ?? "");
  const yColumn = numeric.includes(series.yColumn)
    ? series.yColumn
    : (numeric.find((h) => h !== xColumn) ?? numeric[0] ?? "");
  return withValidErrorColumn({ ...series, sourceBlockId: newSourceKey, xColumn, yColumn }, headers);
}

/** 付け替え先の表に誤差・グループの列が無ければ外す（別の表の列名を指したままにしない） */
function withValidErrorColumn(series: ChartSeriesConfig, headers: string[]): ChartSeriesConfig {
  let out = series;
  if (out.errorColumn !== undefined && !headers.includes(out.errorColumn)) {
    const { errorColumn: _dropped, ...rest } = out;
    out = rest;
  }
  if (out.groupColumn !== undefined && !headers.includes(out.groupColumn)) {
    const { groupColumn: _dropped, ...rest } = out;
    out = rest;
  }
  return out;
}

/** 見出しが「X, Y, X, Y」のように同じ組の繰り返しなら、組の幅。違えば null */
function repeatedGroupWidth(base: string[]): number | null {
  for (let p = 2; p <= base.length / 2; p++) {
    if (base.length % p !== 0 || new Set(base.slice(0, p)).size !== p) continue;
    if (base.every((h, i) => h === base[i % p])) return p;
  }
  return null;
}

/** テーブル選択直後の初期系列: X = 最初の列、系列 = それ以外の数値列（組の繰り返しは組ごとの X） */
export function suggestSeries(table: TableData, sourceBlockId: string): ChartSeriesConfig[] {
  const xColumn = table.suggested?.x ?? table.headers[0] ?? "";
  const baseOf = (name: string) => table.baseHeaders?.[table.headers.indexOf(name)] ?? name.trim();
  const width = table.baseHeaders && !table.suggested ? repeatedGroupWidth(table.baseHeaders) : null;
  const pairs: Array<[string, string]> = width
    ? table.headers.flatMap((h, i): Array<[string, string]> => (i % width === 0 ? [] : [[table.headers[i - (i % width)], h]]))
    : (table.suggested?.y ?? table.headers.slice(1)).map((h): [string, string] => [xColumn, h]);
  return pairs
    .filter(([x, y]) => y.trim() !== "" && baseOf(y) !== baseOf(x) && isNumericColumn(table, y))
    .map(([x, y]) => ({ sourceBlockId, xColumn: x, yColumn: y }));
}

/**
 * 1 つのグループ（同じ参照先の系列）をまとめて付け替える。
 * 同名の Y 列がある系列はそのまま、無い系列には「新しい表の数値列のうち、X 列でも
 * 既に割り当て済みでもない列」を順に割り当てる（全系列が同じ列に潰れるのを防ぐ）。
 * 使い切ったら retargetSeries と同じ fallback。
 */
export function retargetSeriesGroup(
  series: ChartSeriesConfig[],
  newKey: string,
  table: TableData | null
): ChartSeriesConfig[] {
  if (!table) return series.map((s) => ({ ...s, sourceBlockId: newKey }));
  const headers = table.headers.filter((h) => h.trim() !== "");
  const numeric = headers.filter((h) => isNumericColumn(table, h));
  const withX = series.map((s) => ({
    s,
    xColumn: headers.includes(s.xColumn) ? s.xColumn : (table.headers[0] ?? ""),
  }));
  // 先に「そのまま引き継げる Y 列」を確定させる
  const assigned = new Set<string>();
  for (const { s } of withX) if (numeric.includes(s.yColumn)) assigned.add(s.yColumn);
  return withX.map(({ s, xColumn }) => {
    let yColumn = s.yColumn;
    if (!numeric.includes(yColumn)) {
      const free = numeric.find((h) => h !== xColumn && !assigned.has(h));
      if (free !== undefined) {
        yColumn = free;
        assigned.add(free);
      } else {
        yColumn = numeric.find((h) => h !== xColumn) ?? numeric[0] ?? "";
      }
    }
    return withValidErrorColumn({ ...s, sourceBlockId: newKey, xColumn, yColumn }, headers);
  });
}

/** (参照先, X, Y) が同じ系列は先に現れたものを残して落とす */
export function dedupeSeries(series: ChartSeriesConfig[]): ChartSeriesConfig[] {
  const seen = new Set<string>();
  return series.filter((s) => {
    const k = JSON.stringify([s.sourceBlockId, s.xColumn, s.yColumn]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** 新しい参照先を足すときに作る系列の最大数（数値列が多い表で線が何十本も出るのを防ぐ） */
export const NEW_SOURCE_MAX_SERIES = 8;

/**
 * 新しい参照先を足すときの系列（先頭から NEW_SOURCE_MAX_SERIES 本まで）。提案が空なら X 以外の数値列で 1 本、それも無ければ
 * 参照先の枠だけ見える 1 本を足す（ユーザーが列を選び直せる。黙って何も起きないのを避ける）
 */
export function seriesForNewSource(table: TableData, sourceBlockId: string): ChartSeriesConfig[] {
  const suggested = suggestSeries(table, sourceBlockId);
  if (suggested.length > 0) return suggested.slice(0, NEW_SOURCE_MAX_SERIES);
  const xColumn = table.headers[0] ?? "";
  const y = table.headers.find(
    (h) => h !== xColumn && h.trim() !== "" && isNumericColumn(table, h)
  );
  if (y !== undefined) return [{ sourceBlockId, xColumn, yColumn: y }];
  return [{ sourceBlockId, xColumn, yColumn: table.headers[1] ?? table.headers[0] ?? "" }];
}
