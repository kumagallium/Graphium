// ImageAnnotationLayer — 画像の上に文字・矢印・四角・円を置く注釈の層
//
// 今回は部品だけ（エディタの画像ブロックへの接続・保存はまだ）。見た目と操作を合意するための段。
// 座標は画像の表示枠に対する 0〜1 の比率。幅が変わっても位置と大きさの比が保たれる。
// 画像は外から取らず、パンの断面を描いた SVG をその場で作る。

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ImageAnnotationLayer } from "./ImageAnnotationLayer";
import type { ImageAnnotation } from "./types";

const meta: Meta<typeof ImageAnnotationLayer> = {
  title: "Molecules/ImageAnnotationLayer",
  component: ImageAnnotationLayer,
  parameters: { layout: "padded" },
};
export default meta;

type Story = StoryObj<typeof ImageAnnotationLayer>;

// ── 見本の画像（パンの断面） ──
const BREAD_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400">
<rect width="640" height="400" fill="#e8dcc8"/>
<ellipse cx="320" cy="210" rx="270" ry="165" fill="#8a5a2b"/>
<ellipse cx="320" cy="210" rx="248" ry="143" fill="#f4e6c4"/>
<g fill="#e3cf9f"><circle cx="190" cy="180" r="30"/><circle cx="280" cy="250" r="18"/><circle cx="350" cy="170" r="42"/><circle cx="450" cy="230" r="24"/><circle cx="400" cy="270" r="12"/><circle cx="240" cy="130" r="14"/><circle cx="500" cy="170" r="16"/><circle cx="150" cy="250" r="12"/></g>
</svg>`;

const DARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400">
<rect width="640" height="400" fill="#16120e"/>
<ellipse cx="320" cy="210" rx="270" ry="165" fill="#2b1c10"/>
<ellipse cx="320" cy="210" rx="248" ry="143" fill="#4a3a28"/>
<g fill="#33271a"><circle cx="190" cy="180" r="30"/><circle cx="350" cy="170" r="42"/><circle cx="450" cy="230" r="24"/></g>
</svg>`;

const toDataUri = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
const BREAD = toDataUri(BREAD_SVG);
const DARK = toDataUri(DARK_SVG);

function Img({ src }: { src: string }) {
  return <img src={src} alt="パンの断面" draggable={false} style={{ display: "block", width: "100%", height: "auto" }} />;
}

// ── 見本の注釈 ──
const SAMPLE: ImageAnnotation[] = [
  { id: "s1", kind: "text", color: "vermillion", x: 0.56, y: 0.12, text: "大きな気泡", size: "m" },
  { id: "s2", kind: "arrow", color: "vermillion", x1: 0.6, y1: 0.24, x2: 0.55, y2: 0.4 },
  { id: "s3", kind: "ellipse", color: "orange", x: 0.24, y: 0.34, w: 0.12, h: 0.2 },
  { id: "s4", kind: "rect", color: "white", x: 0.05, y: 0.58, w: 0.14, h: 0.2 },
  { id: "s5", kind: "text", color: "white", x: 0.05, y: 0.8, text: "皮の厚さ", size: "s" },
  // スケールバー: 画像の幅 2.5 µm に対して棒 500 nm（棒の長さ = 画像の幅の 20%）
  { id: "s6", kind: "scalebar", color: "white", x: 0.7, y: 0.92, value: 500, unit: "nm", fieldWidth: 2500, box: "black" },
];

/** state を持って onChange を反映する枠（部品は制御されているため） */
function Controlled({
  initial,
  src,
  startEditing = true,
  width = 640,
  defaultSelectedId,
}: {
  initial: ImageAnnotation[];
  src: string;
  startEditing?: boolean;
  width?: number;
  defaultSelectedId?: string;
}) {
  const [items, setItems] = useState(initial);
  const [editing, setEditing] = useState(startEditing);
  return (
    <div style={{ width, maxWidth: "100%" }}>
      <ImageAnnotationLayer
        items={items}
        editing={editing}
        onChange={setItems}
        onExitEditing={() => setEditing(false)}
        defaultSelectedId={defaultSelectedId}
      >
        <Img src={src} />
      </ImageAnnotationLayer>
      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        <span>{editing ? "編集中（Esc を 2 回で完了）" : "表示のみ"}</span>
        {!editing && (
          <button
            type="button"
            className="rounded-md border border-border px-2 py-0.5 hover:bg-surface-hover"
            onClick={() => setEditing(true)}
          >
            書き込む
          </button>
        )}
        <span>注釈 {items.length} 件</span>
      </div>
    </div>
  );
}

/** 空の画像で編集できる。矢印・四角・円はドラッグ、文字はクリックして入力 */
export const Editing: Story = {
  render: () => <Controlled initial={[]} src={BREAD} />,
};

/** 注釈が入っている状態を見るだけ（操作は受けない） */
export const Viewing: Story = {
  render: () => (
    <div style={{ width: 640, maxWidth: "100%" }}>
      <ImageAnnotationLayer items={SAMPLE} editing={false}>
        <Img src={BREAD} />
      </ImageAnnotationLayer>
    </div>
  ),
};

/** 同じ注釈を幅 640px と 280px で並べる。位置・文字・線の比率が保たれる */
export const SameAnnotationsTwoWidths: Story = {
  render: () => (
    <div className="flex flex-wrap items-start gap-6">
      {[640, 280].map((w) => (
        <div key={w} style={{ width: w }}>
          <ImageAnnotationLayer items={SAMPLE} editing={false}>
            <Img src={BREAD} />
          </ImageAnnotationLayer>
          <p className="mt-1 text-xs text-muted-foreground">幅 {w}px</p>
        </div>
      ))}
    </div>
  ),
};

/** 暗い画像の上で 5 色が読めるか（縁取りの反対色が効く） */
export const OnDarkImage: Story = {
  render: () => {
    const colors = ["vermillion", "orange", "blue", "green", "black", "white"] as const;
    const items: ImageAnnotation[] = colors.flatMap((c, i): ImageAnnotation[] => [
      { id: `t${i}`, kind: "text", color: c, x: 0.05, y: 0.08 + i * 0.16, text: `${c} の文字`, size: "m" },
      { id: `a${i}`, kind: "arrow", color: c, x1: 0.32, y1: 0.12 + i * 0.16, x2: 0.5, y2: 0.12 + i * 0.16 },
      { id: `r${i}`, kind: "rect", color: c, x: 0.55, y: 0.07 + i * 0.16, w: 0.16, h: 0.11 },
      { id: `e${i}`, kind: "ellipse", color: c, x: 0.77, y: 0.07 + i * 0.16, w: 0.16, h: 0.11 },
    ]);
    return (
      <div style={{ width: 640, maxWidth: "100%" }}>
        <ImageAnnotationLayer items={items} editing={false}>
          <Img src={DARK} />
        </ImageAnnotationLayer>
      </div>
    );
  },
};

/** 選択状態の持ち手が見える状態から始まる（矢印の両端・円の四隅。クリックで切り替え） */
export const EditingWithSelection: Story = {
  render: () => <Controlled initial={SAMPLE} src={BREAD} defaultSelectedId="s3" />,
};

/** スタイル: 文字の大きさ・線の太さ・矢印の形・線の種類を並べて見る（見るだけ） */
export const Styles: Story = {
  render: () => {
    const c = "vermillion" as const;
    const items: ImageAnnotation[] = [
      // 文字の小・中・大
      { id: "ts", kind: "text", color: "black", x: 0.03, y: 0.04, text: "小", size: "s" },
      { id: "tm", kind: "text", color: "black", x: 0.12, y: 0.04, text: "中", size: "m" },
      { id: "tl", kind: "text", color: "black", x: 0.22, y: 0.04, text: "大", size: "l" },
      // 線の細・標準・太（矢印）
      { id: "wt", kind: "arrow", color: c, x1: 0.04, y1: 0.24, x2: 0.3, y2: 0.24, weight: "thin" },
      { id: "wn", kind: "arrow", color: c, x1: 0.04, y1: 0.32, x2: 0.3, y2: 0.32 },
      { id: "wb", kind: "arrow", color: c, x1: 0.04, y1: 0.4, x2: 0.3, y2: 0.4, weight: "bold" },
      // 矢印の片向き・両向き・線だけ
      { id: "hn", kind: "arrow", color: "blue", x1: 0.4, y1: 0.24, x2: 0.7, y2: 0.24 },
      { id: "hb", kind: "arrow", color: "blue", x1: 0.4, y1: 0.32, x2: 0.7, y2: 0.32, head: "both" },
      { id: "hx", kind: "arrow", color: "blue", x1: 0.4, y1: 0.4, x2: 0.7, y2: 0.4, head: "none" },
      // 破線の矢印・四角・円と、実線の四角・円
      { id: "da", kind: "arrow", color: "green", x1: 0.78, y1: 0.24, x2: 0.96, y2: 0.24, dash: "dashed", weight: "bold", head: "both" },
      { id: "rs", kind: "rect", color: c, x: 0.04, y: 0.55, w: 0.2, h: 0.3 },
      { id: "rd", kind: "rect", color: c, x: 0.28, y: 0.55, w: 0.2, h: 0.3, dash: "dashed" },
      { id: "es", kind: "ellipse", color: "blue", x: 0.54, y: 0.55, w: 0.2, h: 0.3, weight: "bold" },
      { id: "ed", kind: "ellipse", color: "blue", x: 0.78, y: 0.55, w: 0.18, h: 0.3, weight: "bold", dash: "dashed" },
    ];
    return (
      <div style={{ width: 640, maxWidth: "100%" }}>
        <ImageAnnotationLayer items={items} editing={false}>
          <Img src={toDataUri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><rect width="640" height="400" fill="#f4f1ea"/></svg>`)} />
        </ImageAnnotationLayer>
      </div>
    );
  },
};
