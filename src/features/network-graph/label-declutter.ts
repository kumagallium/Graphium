// 全体グラフの題の間引き。引いた状態では題どうしが重なって 1 つも読めなくなるので、
// 大事な順に置いていき、先に置いた題やほかのノートの丸とぶつかるものは出さない。寄せれば間が空いて出てくる。
// 隠した題も、マウスを乗せる・選ぶ・検索で当たると出る（global-graph-stylesheet.ts）。

import type cytoscape from "cytoscape";

export type LabelBox = { x1: number; y1: number; x2: number; y2: number };
/** 先に置いてあるもの。circle はノードの丸 */
type Placed = LabelBox & { id?: string; circle?: boolean };

/** 重なりを調べるときの升目の大きさ（px）。ノードが数千あっても、近くの題とだけ比べるため */
const CELL_PX = 120;
/** これだけの食い込みは許す（px）。行の上下の余白が触れただけで隠さない */
const SLACK_PX = 2;
/** 丸の端に掛かるのは許す割合（直径に対する）。丸の四隅は空いているので、四角より小さく見る */
const NODE_INSET = 0.2;

/** 隠した題に付けるクラス */
export const LABEL_CROWDED_CLASS = "label-crowded";

const overlaps = (a: LabelBox, b: LabelBox): boolean =>
  a.x1 + SLACK_PX < b.x2 && b.x1 + SLACK_PX < a.x2 && a.y1 + SLACK_PX < b.y2 && b.y1 + SLACK_PX < a.y2;

/**
 * 並び順（大事な順）に置いていき、先に置いた題・obstacles とぶつからない題の id を返す。
 * 自分の丸（id が同じもの）は避けない。overCircles の題は、ほかの丸にも掛かってよい
 */
export function pickReadableLabels(
  labels: readonly { id: string; box: LabelBox; overCircles?: boolean }[],
  obstacles: readonly Placed[] = [],
): Set<string> {
  const grid = new Map<string, Placed[]>();
  const cells = (b: LabelBox): string[] => {
    const keys: string[] = [];
    for (let x = Math.floor(b.x1 / CELL_PX); x <= Math.floor(b.x2 / CELL_PX); x++) {
      for (let y = Math.floor(b.y1 / CELL_PX); y <= Math.floor(b.y2 / CELL_PX); y++) keys.push(`${x},${y}`);
    }
    return keys;
  };
  const place = (b: Placed, keys: string[]) => {
    for (const k of keys) {
      const list = grid.get(k);
      if (list) list.push(b);
      else grid.set(k, [b]);
    }
  };
  for (const b of obstacles) place(b, cells(b));
  const shown = new Set<string>();
  for (const { id, box, overCircles } of labels) {
    const keys = cells(box);
    if (keys.some((k) => grid.get(k)?.some((b) => b.id !== id && !(overCircles && b.circle) && overlaps(b, box)))) continue;
    place({ ...box, id }, keys);
    shown.add(id);
  }
  return shown;
}

/** 題を出す優先順。選んだ・検索で当たった・AI が触れたもの → 自分のノート → 大きい丸 */
function labelRank(n: cytoscape.NodeSingular): number {
  if (n.selected() || n.hasClass("lineage-picked") || n.hasClass("search-hit")) return 3;
  if (n.hasClass("ai-used") || n.hasClass("ai-read")) return 2;
  return n.data("isWiki") || n.data("external") ? 0 : 1;
}

/** 今のズームと並びで、重なる題を隠す。obstacles は画面座標（グラフの左上が原点） */
export function declutterLabels(cy: cytoscape.Core, obstacles: readonly LabelBox[] = []): void {
  const nodes = cy
    .nodes()
    .toArray()
    .filter((n) => !n.hasClass("cluster-hub") && !n.hasClass("filtered-out"));
  // 畳んだ葉の小さな点は、題の下にあっても読めるので避けない
  const circles = nodes
    .filter((n) => !n.data("satellite"))
    .map((n) => {
      const p = n.renderedPosition();
      const r = (n.renderedWidth() / 2) * (1 - NODE_INSET);
      return { id: n.id(), circle: true, x1: p.x - r, y1: p.y - r, x2: p.x + r, y2: p.y + r };
    });
  const labels = nodes
    .filter((n) => !n.hasClass("label-muted") && !!n.data("label"))
    .map((n) => ({ n, rank: labelRank(n), size: Number(n.data("size")) || 0 }))
    .sort((a, b) => b.rank - a.rank || b.size - a.size)
    .map(({ n, rank }) => {
      const b = n.renderedBoundingBox({ includeNodes: false, includeEdges: false, includeLabels: true, includeOverlays: false });
      // 自分のノート・選んだもの・トピックの題は、丸に掛かっても出す（消えると目印が無くなる）
      return { id: n.id(), box: { x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 }, overCircles: rank > 0 || !!n.data("topic") };
    });
  const shown = pickReadableLabels(labels, [...obstacles, ...circles]);
  // 変わったものだけを付け外しする（全部を触ると描き直しが重い）
  cy.batch(() => {
    for (const { id } of labels) {
      const n = cy.getElementById(id);
      const hide = !shown.has(id);
      if (n.hasClass(LABEL_CROWDED_CLASS) !== hide) n.toggleClass(LABEL_CROWDED_CLASS, hide);
    }
  });
}
