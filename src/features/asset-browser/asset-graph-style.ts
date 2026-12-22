// 素材グラフの見た目と並べ方（Cytoscape）
//
// 1 つの素材から数百のトピックが出ることがある（長いレビュー論文など）。そのとき点と題が
// 重なって読めないので、次の 3 つを入れている。
//   - 点に乗せたら、その点と相手だけを残して周りを薄くし、題を省かずに出す
//   - 拡大しても点と題は画面上でほとんど大きくしない（間が開く）。点が多いグラフでは、
//     引いたときに題を描かない
//   - 点の数に合わせて間隔を広げる
// 拡大に合わせた寸法の計算は全体グラフと同じ関数を使う（動きを揃えるため）。

import type cytoscape from "cytoscape";
import {
  GRAPH_LABEL_FONT_SIZE,
  GRAPH_LABEL_MAX_WIDTH,
  baseEdgeStyle,
  baseNodeStyle,
  hoverFullLabelStyle,
  interactionStyles,
} from "../network-graph/graph-theme";
import {
  HOVER_LABEL_PADDING_SCREEN_PX,
  HOVER_LABEL_SCREEN_PX,
  ZOOM_SCRATCH_KEY,
  labelFontSizeForZoom,
} from "../network-graph/global-graph-stylesheet";

const EDGE_COLOR = "#b8d4bb";
const EDGE_DERIVED_COLOR = "#c7b389";
/** サムネイルを出す点の一辺 */
const THUMB_NODE_SIZE = 44;
/** 線の太さ（共通の値。拡大したら点と同じ割合で細くする） */
const EDGE_WIDTH = baseEdgeStyle.width;

/** これより拡大したら、点と線の伸びを抑え始める（等倍までは今までどおりの大きさ） */
export const ASSET_SHRINK_FROM_ZOOM = 1;
/** 伸びを抑える強さ（0 ＝ 抑えない、1 ＝ 画面上の大きさが変わらない）。全体グラフと同じ値 */
export const ASSET_SHRINK_EXPONENT = 0.7;

/** ズーム z で寸法 v（グラフ座標）を縮めた値。z が基準以下なら素の値 */
export function assetSizeForZoom(v: number, zoom: number): number {
  const z = Math.max(zoom, 0.01);
  return z <= ASSET_SHRINK_FROM_ZOOM ? v : v * Math.pow(ASSET_SHRINK_FROM_ZOOM / z, ASSET_SHRINK_EXPONENT);
}

/** 点が多いグラフで題を描き始める、画面上の文字の大きさ（CSS px）。これより小さいと読めない */
export const DENSE_LABEL_MIN_SCREEN_PX = 8;
// Cytoscape の min-zoomed-font-size は画面の実ピクセルで比べるので、高精細の画面では倍率を掛ける
const PIXEL_RATIO = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;

function styleZoomOf(ele: cytoscape.NodeSingular | cytoscape.EdgeSingular): number | undefined {
  const z = ele.cy().scratch(ZOOM_SCRATCH_KEY);
  return typeof z === "number" ? z : undefined;
}

function nodeSizeStyle(ele: cytoscape.NodeSingular): number {
  const size = ele.hasClass("thumb") ? THUMB_NODE_SIZE : Number(ele.data("size")) || 32;
  const z = styleZoomOf(ele);
  return z === undefined ? size : assetSizeForZoom(size, z);
}

function nodeFontSizeStyle(ele: cytoscape.NodeSingular): string {
  // 乗せている点の題は、どの倍率でも画面上で読める大きさにする
  if (ele.hasClass("hover")) return `${HOVER_LABEL_SCREEN_PX / ele.cy().zoom()}px`;
  const z = styleZoomOf(ele);
  return z === undefined ? GRAPH_LABEL_FONT_SIZE : `${labelFontSizeForZoom(z)}px`;
}

/** 題の折り返し幅は文字の大きさに合わせる（拡大したとき 1 行が長く伸びないように） */
function nodeLabelMaxWidthStyle(ele: cytoscape.NodeSingular): string {
  const base = parseFloat(GRAPH_LABEL_FONT_SIZE);
  const font = parseFloat(nodeFontSizeStyle(ele));
  return `${(parseFloat(GRAPH_LABEL_MAX_WIDTH) * font) / base}px`;
}

function edgeWidthStyle(ele: cytoscape.EdgeSingular): number {
  const z = styleZoomOf(ele);
  return z === undefined ? EDGE_WIDTH : assetSizeForZoom(EDGE_WIDTH, z);
}

function hoverEdgeWidthStyle(ele: cytoscape.EdgeSingular): number {
  return assetSizeForZoom(2.5, ele.cy().zoom());
}

function hoverLabelPaddingStyle(ele: cytoscape.NodeSingular): string {
  return `${HOVER_LABEL_PADDING_SCREEN_PX / ele.cy().zoom()}px`;
}

export const assetGraphStyle: cytoscape.StylesheetStyle[] = [
  {
    selector: "node",
    style: {
      ...baseNodeStyle,
      "font-size": nodeFontSizeStyle as any,
      "text-max-width": nodeLabelMaxWidthStyle as any,
      "background-color": "data(color)",
      shape: "data(shape)" as any,
      width: nodeSizeStyle as any,
      height: nodeSizeStyle as any,
      "border-color": "data(borderColor)",
    },
  },
  {
    // 点が多いグラフでは、画面上の文字がこれより小さくなる倍率で題を描かない
    // （読めない大きさの文字で埋めない）。小さなグラフは今までどおり常に描く
    selector: "node.dense",
    style: { "min-zoomed-font-size": DENSE_LABEL_MIN_SCREEN_PX * PIXEL_RATIO },
  },
  {
    // 中心（今見ている素材）だけ少し強く。大きさは変えずウェイトで示す
    selector: "node.center-node",
    style: {
      "font-weight": "bold" as any,
    },
  },
  {
    selector: "edge",
    style: {
      ...baseEdgeStyle,
      width: edgeWidthStyle as any,
      "line-color": EDGE_COLOR,
      "target-arrow-color": EDGE_COLOR,
      opacity: 0.7,
    },
  },
  {
    selector: "edge.derived",
    style: {
      "line-color": EDGE_DERIVED_COLOR,
      "target-arrow-color": EDGE_DERIVED_COLOR,
      "line-style": "dashed" as any,
    },
  },
  {
    selector: "node.thumb",
    style: {
      "background-image": "data(thumbUrl)" as any,
      "background-fit": "contain" as any,
      "background-opacity": 1 as any,
      "background-color": "#ffffff",
      "background-clip": "node" as any,
      shape: "round-rectangle",
    },
  },
  // 状態（選択・ホバー・フェード）は線の基本の不透明度より後に置く（Cytoscape は後勝ち）
  ...interactionStyles,
  hoverFullLabelStyle,
  {
    // 乗せている点の題は、周りの点の上でも読めるように白地を敷く
    selector: "node.hover",
    style: {
      "min-zoomed-font-size": 0,
      "text-background-color": "#ffffff",
      "text-background-opacity": 0.88,
      "text-background-padding": hoverLabelPaddingStyle as any,
      "text-background-shape": "round-rectangle" as any,
      "z-index": 999,
    },
  },
  { selector: "edge.hover-connected", style: { width: hoverEdgeWidthStyle as any, opacity: 1, "z-index": 10 } },
];

/** この数までは今までどおりの並べ方（小さなグラフの見え方は変えない） */
export const ASSET_GRAPH_DENSE_FROM = 30;

export type AssetGraphLayoutParams = {
  /** 点の数が多く、間隔を広げる並べ方にするか */
  dense: boolean;
  nodeRepulsion: number;
  idealEdgeLength: number;
  nodeSeparation: number;
  /** 題の大きさも点の大きさに含めて離す */
  nodeDimensionsIncludeLabels: boolean;
  /** 引ける下限。広げたグラフが画面に収まるよう、多いほど下げる */
  minZoom: number;
};

/**
 * 点の数に合わせた並べ方の値。
 *
 * 素材グラフは中心の 1 点に全部がつながる形なので、点が増えると円盤に詰まる。
 * 円盤の面積は点の数に比例するので、中心からの距離は数の平方根で伸ばす。
 */
export function assetGraphLayoutParams(nodeCount: number): AssetGraphLayoutParams {
  if (nodeCount <= ASSET_GRAPH_DENSE_FROM) {
    return {
      dense: false,
      nodeRepulsion: 5000,
      idealEdgeLength: 100,
      nodeSeparation: 60,
      nodeDimensionsIncludeLabels: false,
      minZoom: 0.3,
    };
  }
  const scale = Math.sqrt(nodeCount / ASSET_GRAPH_DENSE_FROM);
  return {
    dense: true,
    nodeRepulsion: 12000,
    idealEdgeLength: Math.round(100 * scale),
    nodeSeparation: 90,
    nodeDimensionsIncludeLabels: true,
    minZoom: Math.max(0.05, Math.min(0.3, 0.3 / scale)),
  };
}
