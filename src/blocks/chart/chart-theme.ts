// チャートの配色・学術スタイル定数
//
// 見た目は eureco のチャート（作者のこだわり: 学術分野でも違和感が少ない形）に
// 合わせる。eureco の実機 ECharts option から採った実測値:
//   - プロット領域: 黒 2px の全周枠（grid.show, z:10 で系列より上に描く）
//   - 軸線: 黒 1.5px / 目盛り: 内向き 8px（tick-inside は論文図の作法）
//   - グリッド線: 既定オフ（オンにする場合は 0.8px の破線）
//   - フォント: 16px #3F3F3F / 凡例: 左上・横並び・横長マーカー 50×14
//   - アスペクト比: √2:1（A 判用紙の比率）+ 図の下にキャプション
//
// 系列色は Tailwind 600 系（eureco 実測: red-600 / blue-600）。
// design.md の区分では「意味を持つ配色（グラフ系列色）」なので実値 hex が正しい
// （UI ニュートラルは CSS トークンを使う）。

import { ownTable } from "../../lib/own-table";

export const CHART_SERIES_COLORS = [
  "#DC2626", // red-600（eureco 実測）
  "#2563EB", // blue-600（eureco 実測）
  "#16A34A", // green-600
  "#9333EA", // purple-600
  "#EA580C", // orange-600
  "#0891B2", // cyan-600
  "#CA8A04", // yellow-600
  "#DB2777", // pink-600
];

// 紙面（チャート内部）の色。ライトな「論文の図」として固定し、
// アプリテーマの変動を持ち込まない
export const CHART_INK = "#3F3F3F"; // 文字
export const CHART_FRAME = "#000000"; // 枠・軸線

export const CHART_FONT_SIZE = 16;

// プロット枠（eureco: borderWidth 2, z 10）
export const CHART_FRAME_WIDTH = 2;
// 軸線（eureco: 1.5px）
export const CHART_AXIS_LINE_WIDTH = 1.5;
// 目盛り（eureco: 内向き 8px）
export const CHART_TICK_LENGTH = 8;
// グリッド線（eureco: 0.8px dashed）
export const CHART_GRID_LINE = { width: 0.8, type: "dashed" as const };

// 凡例マーカー（eureco: 横長 50×14）
export const CHART_LEGEND_ITEM = { width: 50, height: 14 };

// 狭い図（サイドピーク等）の凡例マーカーの幅。50 のままだと記号だけで図の幅の
// 1/4 近くを取り、系列名が図の外へはみ出す。線の上にマーカーが載る形は保てる長さ
export const CHART_LEGEND_ITEM_COMPACT_WIDTH = 30;

// ── 系列スタイルの段階プリセット ──
// 見た目は「細/中/太」「小/中/大」の 3 段階で選ばせ、実寸はここに集約する。
// px を直接入力させないのは、学術図としての見え方（線とマーカーの比）を
// 壊さないため。medium は既存ノートの見た目と一致させてあるので、
// 値を動かすと過去のノートの図が変わる点に注意。

/** 折れ線の線幅（medium = 従来の 2px） */
export const CHART_LINE_WIDTHS = { thin: 1, medium: 2, thick: 3 } as const;

/** 線の下を塗るときの不透明度（線より目立たない薄さ） */
export const CHART_AREA_OPACITY = 0.15;

/**
 * マーカーの径。折れ線は線が主役なので小さめ、散布図は点が主役なので大きめ
 *（medium = 従来の line 7px / scatter 10px）。
 */
export const CHART_SYMBOL_SIZES = {
  line: { small: 5, medium: 7, large: 10 },
  scatter: { small: 7, medium: 10, large: 14 },
} as const;

/** 棒の幅（カテゴリ幅に対する比）。auto は ECharts の自動配分に任せる */
// line は帯の幅に対する割合でなく px（データの間隔によらず、線の太さで立つ）
export const CHART_BAR_WIDTHS = { line: 2, narrow: "30%", medium: "50%", wide: "80%" } as const;

/**
 * アスペクト比（幅 ÷ 高さ）。standard は A 判の √2:1。
 * 4:1 / 5:1 は XRD・各種スペクトルのような横長パターン向け。
 */
export const CHART_ASPECT_RATIOS = ownTable({
  standard: Math.SQRT2,
  golden: (1 + Math.sqrt(5)) / 2,
  wide: 2,
  panorama: 3,
  ultrawide: 4,
  spectrum: 5,
  square: 1,
} as const);

export type ChartAspect = keyof typeof CHART_ASPECT_RATIOS;

/**
 * 枠の記号 (a)(b)(c)(d) を枠線からどれだけ内側に置くか(px)。
 *
 * 四隅で値が違うのは、ECharts が置くのが文字の「墨」ではなく行ボックスだから。
 * 上と左はボックスの縁と墨の間にアセント・サイドベアリングぶんの隙間が入るので
 * 指定より広く見え、下と右は墨がボックスの縁に接するので指定がそのまま余白になる。
 * 同じ数字を入れると下と右だけ詰まって見える
 * 値は実測で合わせたもの（左 8 指定 → 見た目 13px を基準に、上下左右がそこへ
 * そろうように調整）。指定と見た目のずれは上下左右で符号が違い、上 +3.3 /
 * 下 -6.7 / 左 +5 / 右 -5 px だった。フォントの寸法に依存する値なので、
 * 記号の書体や大きさを変えたときは実測し直すこと。
 */
export const PANEL_LABEL_INSET = { left: 8, right: 18, top: 6, bottom: 16 } as const;
