// 画像の上に置く注釈（文字・矢印・四角・円）の型。
// 座標はすべて「画像の表示枠に対する 0〜1 の比率」（左上が 0,0）。
// 表示幅が変わっても位置がずれないよう、px は保存しない。

export type AnnotationColor = "vermillion" | "orange" | "blue" | "green" | "black" | "white";

type Base = { id: string; color: AnnotationColor };

/** 文字の背景の箱（顕微鏡像のラベルやパネル番号の白・黒の箱）。省略は背景なし */
export type TextBox = "white" | "black";

export type TextAnnotation = Base & {
  kind: "text";
  x: number;
  y: number;
  text: string;
  size: "s" | "m" | "l";
  /** 省略は背景なし（保存は箱があるときだけ書く） */
  box?: TextBox;
};

/** 線の太さ。省略は標準 */
export type StrokeWeight = "thin" | "bold";
/** 線の種類。省略は実線 */
export type StrokeDash = "dashed";
/** 矢印の頭。省略は片向き（先端だけ）。both は両端、none は頭なしの線 */
export type ArrowHead = "both" | "none";

export type ArrowAnnotation = Base & {
  kind: "arrow";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** 省略は片向き（保存は既定以外のときだけ書く） */
  head?: ArrowHead;
  weight?: StrokeWeight;
  dash?: StrokeDash;
};

/**
 * 四角・円の塗り。"tint" は枠と同じ色の薄い塗り（下の画像が透ける）、"solid" は枠と同じ色で
 * 塗りつぶす（写り込んだラベルや目盛りを隠す・色の見本の箱）。無い・"none" は枠だけ
 */
export type ShapeFill = "none" | "tint" | "solid";

export type ShapeAnnotation = Base & {
  kind: "rect" | "ellipse";
  x: number;
  y: number;
  w: number;
  h: number;
  /** 省略は枠だけ（保存は塗るときだけ書く） */
  fill?: ShapeFill;
  /** 省略は標準の太さ・実線（保存は既定以外のときだけ書く） */
  weight?: StrokeWeight;
  dash?: StrokeDash;
};

/** スケールバーの単位（許可リスト）。"um" は読み込みで "µm" として読む */
export type ScalebarUnit = "nm" | "µm" | "mm" | "cm" | "m" | "Å";

/**
 * スケールバー。x, y は棒の左端・下端（画像の枠に対する 0〜1）。
 * value は棒の長さ（物理量）、fieldWidth は画像の横幅全体の物理量（同じ単位）。
 * 棒の長さ（枠の幅に対する比率）は value / fieldWidth。
 */
export type ScalebarAnnotation = Base & {
  kind: "scalebar";
  x: number;
  y: number;
  value: number;
  unit: ScalebarUnit;
  fieldWidth: number;
  /** 文字の背景の箱。省略は背景なし */
  box?: TextBox;
};

export type ImageAnnotation = TextAnnotation | ArrowAnnotation | ShapeAnnotation | ScalebarAnnotation;

export type AnnotationTool = "select" | "text" | "arrow" | "rect" | "ellipse" | "scalebar";
