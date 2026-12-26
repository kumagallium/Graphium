// 図の上で「押して直せる場所」を決める純粋な計算
//
// 軸名と目盛りは ECharts の描いた文字を探さず、図の割り付け（枠の位置・軸名の間隔）から
// 場所を出す。点・線・棒と凡例は ECharts のクリックで受けるが、細い線や小さな点は
// ぴったり押せないので、押した位置から近い系列を探す関数もここに置く。

/** 図の要素の左上を原点とする矩形(px) */
export type HitRect = { left: number; top: number; width: number; height: number };

export type HitAxis = "x" | "y" | "yRight";

export type AxisRegion = {
  part: "name" | "ticks";
  axis: HitAxis;
  /** 直す枠。全枠で 1 つにまとめた縦軸名は、すべての枠を指す */
  panels: number[];
  rect: HitRect;
  /** 図に出ている軸名（記法を落としていない元の文字）。出ていなければ空 */
  name: string;
  /** 目盛りから範囲を直せるか（カテゴリの軸・箱の並びは直せない） */
  range: boolean;
};

export type AxisRegionPanel = {
  index: number;
  grid: HitRect;
  x: AxisFace;
  y: AxisFace;
  yRight: AxisFace;
};

/** 1 本の軸が図にどう出ているか */
export type AxisFace = {
  /** 軸名を出しているか */
  nameShown: boolean;
  name: string;
  /** 軸名の幅(px) */
  nameWidth: number;
  /** 目盛りの数字を出しているか */
  labelsShown: boolean;
  range: boolean;
  /** 名前がどこにも出ていない（目盛りの小窓で名前も書けるようにする） */
  nameMissing: boolean;
};

/** 軸名の 1 行ぶんの厚み。文字は 16px */
const NAME_THICKNESS = 22;
/** 短い軸名（T など）でも押せる長さ */
const NAME_MIN_LENGTH = 44;

function nameSpan(center: number, textWidth: number, lo: number, hi: number): { start: number; length: number } {
  const want = Math.max(NAME_MIN_LENGTH, textWidth + 16);
  const start = Math.max(lo, center - want / 2);
  const end = Math.min(hi, center + want / 2);
  return { start, length: Math.max(0, end - start) };
}

export type AxisRegionInput = {
  panels: AxisRegionPanel[];
  size: { width: number; height: number };
  gaps: { x: number; y: number; yRight: number };
  /** 全枠で 1 つにまとめた縦軸名（図の左に 1 つだけ出る） */
  sharedYName: { name: string; width: number } | null;
};

/**
 * 軸名と目盛りの押せる場所。
 * drawn は、描き終えた図で実際に使われた枠（枠の番号順）。目盛りを回転して長い名前が
 * 入りきらないとき、ECharts は割り付けより枠を縮めるので、渡されたらそちらに合わせる。
 * 横の軸名だけは、縮んだ枠にはついて行かず、割り付けどおりの高さに残る
 */
export function computeAxisRegions(input: AxisRegionInput, drawn: ReadonlyArray<HitRect | null> = []): AxisRegion[] {
  const { size, gaps } = input;
  const panels = input.panels.map((p) => ({ ...p, grid: drawn[p.index] ?? p.grid, plannedBottom: p.grid.top + p.grid.height }));
  const out: AxisRegion[] = [];
  for (const { index, grid, plannedBottom, x, y, yRight } of panels) {
    const right = grid.left + grid.width;
    const bottom = grid.top + grid.height;
    if (x.nameShown) {
      const span = nameSpan(grid.left + grid.width / 2, x.nameWidth, 0, size.width);
      out.push({
        part: "name",
        axis: "x",
        panels: [index],
        name: x.name,
        range: x.range,
        rect: { left: span.start, top: plannedBottom + gaps.x - 3, width: span.length, height: NAME_THICKNESS },
      });
    }
    if (x.labelsShown && (x.range || x.nameMissing)) {
      out.push({
        part: "ticks",
        axis: "x",
        panels: [index],
        name: x.name,
        range: x.range,
        rect: { left: grid.left, top: bottom + 2, width: grid.width, height: Math.min(plannedBottom - bottom + gaps.x - 6, size.height - bottom - 2) },
      });
    }
    const sides: Array<["y" | "yRight", AxisFace]> = [
      ["y", y],
      ["yRight", yRight],
    ];
    for (const [axis, face] of sides) {
      const gap = axis === "y" ? gaps.y : gaps.yRight;
      const place = (from: number, thickness: number): { left: number; width: number } =>
        axis === "y"
          ? { left: Math.max(0, grid.left - from - thickness), width: Math.min(thickness, Math.max(0, grid.left - from)) }
          : { left: right + from, width: Math.min(thickness, Math.max(0, size.width - right - from)) };
      if (face.nameShown) {
        const span = nameSpan(grid.top + grid.height / 2, face.nameWidth, 0, size.height);
        out.push({
          part: "name",
          axis,
          panels: [index],
          name: face.name,
          range: face.range,
          // 長い目盛りの数字があると ECharts は軸名を外へ逃がすので、図の端の側へ余裕を取る
          rect: { ...place(gap - 3, NAME_THICKNESS + 6), top: span.start, height: span.length },
        });
      }
      if (face.labelsShown && (face.range || face.nameMissing)) {
        out.push({
          part: "ticks",
          axis,
          panels: [index],
          name: face.name,
          range: face.range,
          rect: { ...place(2, gap - 6), top: grid.top, height: grid.height },
        });
      }
    }
  }
  if (input.sharedYName && panels.length > 0) {
    const top = Math.min(...panels.map((p) => p.grid.top));
    const bottom = Math.max(...panels.map((p) => p.grid.top + p.grid.height));
    const left = Math.min(...panels.map((p) => p.grid.left));
    const span = nameSpan((top + bottom) / 2, input.sharedYName.width, 0, size.height);
    out.push({
      part: "name",
      axis: "y",
      panels: panels.map((p) => p.index),
      name: input.sharedYName.name,
      range: true,
      rect: { left: Math.max(0, left - gaps.y - NAME_THICKNESS - 6), top: span.start, width: NAME_THICKNESS + 9, height: span.length },
    });
  }
  return out.filter((r) => r.rect.width > 0 && r.rect.height > 0);
}

/** 押した位置から系列を探す範囲(px) */
export const SERIES_HIT_RADIUS_PX = 10;

function segmentDistance(px: number, py: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const u = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len));
  return Math.hypot(px - (a[0] + u * dx), py - (a[1] + u * dy));
}

/**
 * 押した位置にいちばん近い系列（折れ線・散布図・当てはめ線）の番号。範囲内に無ければ null。
 * 同じ近さなら、上に描かれている（後の）系列を選ぶ。
 */
export function nearestSeries(
  series: readonly any[],
  owners: ReadonlyArray<number | null>,
  toPx: (seriesIndex: number, value: [any, any]) => [number, number] | null,
  at: { x: number; y: number },
  radius = SERIES_HIT_RADIUS_PX
): number | null {
  let best: { owner: number; d: number } | null = null;
  series.forEach((s, si) => {
    const owner = owners[si] ?? null;
    if (owner === null || !Array.isArray(s?.data) || (s.type !== "line" && s.type !== "scatter")) return;
    let prev: [number, number] | null = null;
    s.data.forEach((raw: any, j: number) => {
      const v = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw.value : raw;
      const pair: [any, any] = Array.isArray(v) ? [v[0], v[1]] : [j, v];
      const ok = typeof pair[1] === "number" && Number.isFinite(pair[1]);
      const px = ok ? toPx(si, pair) : null;
      if (!px || !Number.isFinite(px[0]) || !Number.isFinite(px[1])) {
        prev = null;
        return;
      }
      const d =
        s.type === "line" && prev && !s.step
          ? segmentDistance(at.x, at.y, prev, px)
          : Math.hypot(at.x - px[0], at.y - px[1]);
      if (d <= radius && (!best || d <= best.d)) best = { owner, d };
      prev = px;
    });
  });
  return (best as { owner: number; d: number } | null)?.owner ?? null;
}
