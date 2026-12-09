// 画像の上に置く注釈（文字・矢印・四角・円）の型。
// 座標はすべて「画像の表示枠に対する 0〜1 の比率」（左上が 0,0）。
// 表示幅が変わっても位置がずれないよう、px は保存しない。

export type AnnotationColor = "vermillion" | "orange" | "blue" | "green" | "black" | "white";

type Base = { id: string; color: AnnotationColor };

export type TextAnnotation = Base & {
  kind: "text";
  x: number;
  y: number;
  text: string;
  size: "s" | "m" | "l";
};

export type ArrowAnnotation = Base & {
  kind: "arrow";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

export type ShapeAnnotation = Base & {
  kind: "rect" | "ellipse";
  x: number;
  y: number;
  w: number;
  h: number;
};

export type ImageAnnotation = TextAnnotation | ArrowAnnotation | ShapeAnnotation;

export type AnnotationTool = "select" | "text" | "arrow" | "rect" | "ellipse";
