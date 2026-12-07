// 工程フローの帯（表ごとのグループ）を、中の工程ノードから組み立てる純関数。
//
// 帯は React Flow の親ノード（parentId）にしない。工程ノードはいつも絶対座標で持ち、
// 帯の位置と大きさは「中の工程を囲む矩形 + 余白」として後から決める。こうすると
// 手で動かした座標をそのまま保存・復元でき（保存は絶対座標前提）、帯は動かした
// ノードに付いてくる。ELK の入れ子レイアウトは自動配置のときだけ使い、結果の
// 相対座標はその場で絶対座標に直す（toAbsoluteLayout）。

import type { ElkLayoutPosition } from "./elk-flow-layout";

/** 帯の内側の余白。上は表名の分だけ広い（elk-flow-layout.ts の elk.padding と同じ値） */
export const BAND_PADDING = { top: 40, left: 16, bottom: 16, right: 16 } as const;

/** 実測前のノードの仮の大きさ（ELK に渡す既定値と同じ） */
const FALLBACK_SIZE = { width: 180, height: 48 };

type FlowNodeLike = {
  id: string;
  type?: string;
  position: { x: number; y: number };
  measured?: { width?: number; height?: number };
  style?: { width?: unknown; height?: unknown };
};

/**
 * 帯ノード（type "band"）の位置と大きさを、bandOf が返す所属ノードの外接矩形に合わせる。
 * 変わらなかった帯はオブジェクトをそのまま返し、どの帯も変わらなければ配列ごとそのまま返す
 * （ドラッグ中に毎フレーム呼ぶため、無駄な再描画を起こさない）。所属ノードが無い帯は触らない。
 */
export function fitBandsToMembers<T extends FlowNodeLike>(
  nodes: T[],
  bandOf: (node: T) => string | null,
): T[] {
  type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
  const bounds = new Map<string, Bounds>();
  const extend = (band: string, x: number, y: number, w: number, h: number) => {
    const b = bounds.get(band);
    if (!b) bounds.set(band, { minX: x, minY: y, maxX: x + w, maxY: y + h });
    else {
      b.minX = Math.min(b.minX, x);
      b.minY = Math.min(b.minY, y);
      b.maxX = Math.max(b.maxX, x + w);
      b.maxY = Math.max(b.maxY, y + h);
    }
  };
  for (const n of nodes) {
    if (n.type === "band") continue;
    const band = bandOf(n);
    if (!band) continue;
    extend(band, n.position.x, n.position.y, n.measured?.width ?? FALLBACK_SIZE.width, n.measured?.height ?? FALLBACK_SIZE.height);
  }

  // 帯の入れ子の深さ（外側の帯を辿った段数）。深い帯から順に囲み直す
  const bandNodes = nodes.filter((n) => n.type === "band");
  const bandIds = new Set(bandNodes.map((n) => n.id));
  const parentBand = new Map<string, string>();
  for (const n of bandNodes) {
    const p = bandOf(n);
    if (p && p !== n.id && bandIds.has(p)) parentBand.set(n.id, p);
  }
  const depthOf = (id: string): number => {
    let d = 0;
    const seen = new Set<string>([id]);
    for (let cur = parentBand.get(id); cur && !seen.has(cur); cur = parentBand.get(cur)) {
      seen.add(cur);
      d += 1;
    }
    return d;
  };
  const ordered = [...bandNodes].sort((a, b) => depthOf(b.id) - depthOf(a.id));

  // 囲み直した帯の結果（外側の帯がこれを囲む）
  const fitted = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const n of ordered) {
    const b = bounds.get(n.id);
    if (!b) continue;
    const x = b.minX - BAND_PADDING.left;
    const y = b.minY - BAND_PADDING.top;
    const width = b.maxX - b.minX + BAND_PADDING.left + BAND_PADDING.right;
    const height = b.maxY - b.minY + BAND_PADDING.top + BAND_PADDING.bottom;
    fitted.set(n.id, { x, y, width, height });
    const outer = parentBand.get(n.id);
    if (outer) extend(outer, x, y, width, height);
  }

  let changed = false;
  const next = nodes.map((n) => {
    if (n.type !== "band") return n;
    const f = fitted.get(n.id);
    if (!f) return n;
    const { x, y, width, height } = f;
    const same =
      Math.abs(n.position.x - x) < 0.5 &&
      Math.abs(n.position.y - y) < 0.5 &&
      typeof n.style?.width === "number" &&
      typeof n.style?.height === "number" &&
      Math.abs((n.style.width as number) - width) < 0.5 &&
      Math.abs((n.style.height as number) - height) < 0.5;
    if (same) return n;
    changed = true;
    return { ...n, position: { x, y }, style: { ...(n.style ?? {}), width, height } } as T;
  });
  return changed ? next : nodes;
}

/**
 * ELK の結果（入れ子の子は親からの相対座標）を、すべて絶対座標に直す。
 * parentOf はノード id → 帯ノード id（帯に属さないなら null）。
 */
export function toAbsoluteLayout(
  positions: Map<string, ElkLayoutPosition>,
  parentOf: (id: string) => string | null,
): Map<string, ElkLayoutPosition> {
  const result = new Map<string, ElkLayoutPosition>();
  // 親の絶対座標を再帰で求める（帯の中の帯にも効く）。メモ化し、循環は打ち切る
  const absolute = new Map<string, { x: number; y: number }>();
  const absOf = (id: string, seen: Set<string>): { x: number; y: number } => {
    const memo = absolute.get(id);
    if (memo) return memo;
    const pos = positions.get(id);
    if (!pos) return { x: 0, y: 0 };
    const parent = seen.has(id) ? null : parentOf(id);
    seen.add(id);
    const base = parent && positions.has(parent) ? absOf(parent, seen) : { x: 0, y: 0 };
    const abs = { x: base.x + pos.x, y: base.y + pos.y };
    absolute.set(id, abs);
    return abs;
  };
  for (const [id, pos] of positions) {
    const abs = absOf(id, new Set());
    result.set(id, { ...pos, x: abs.x, y: abs.y });
  }
  return result;
}
