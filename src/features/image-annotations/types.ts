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

export type ArrowAnnotation = Base & {
  kind: "arrow";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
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
};

export type ImageAnnotation = TextAnnotation | ArrowAnnotation | ShapeAnnotation;

export type AnnotationTool = "select" | "text" | "arrow" | "rect" | "ellipse";
