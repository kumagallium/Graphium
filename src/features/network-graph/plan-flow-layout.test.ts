// 工程フロー（計画ノートの図）の既定の並びのテスト。
//
// buildPlanFlowGraph の結果を、画面（step-flow-view.tsx の tryLayout）と同じ形で ELK に渡し、
// 「上から下へ流れる」「できたものが表の枠の中に入る」を座標で確かめる。
// 実例（2026-12-24）: 行が「工程 1」「測定」の 2 つで、工程 1 のできたものを測定が受け取る計画。
// できたものが枠の外にあると、ELK は枠（複合ノード）の中に挟めず、2 つの行を横に並べて
// 線を枠の外へ回り込ませた。

import { describe, expect, it } from "vitest";
import { buildPlanFlowGraph, type OperationRow } from "./plan-flow";
import { layoutStepFlow, type ElkLayoutNode } from "./elk-flow-layout";
import { toAbsoluteLayout } from "./flow-bands";
import type { FlowGraphData } from "./activity-graph-adapter";
import type { ProcessIndex, ProcessIndexEntry } from "./process-index";
import type { GraphiumIndex } from "../navigation/index-file";
import type { BlockLink } from "../../lib/block-link-types";

const STEP = { width: 150, height: 60 };
const ENTITY = { width: 110, height: 28 };

type Box = { x: number; y: number; width: number; height: number };

/** 画面と同じ渡し方で並べ、絶対座標の矩形を返す */
async function layoutGraph(graph: FlowGraphData): Promise<Map<string, Box>> {
  const bandOf = new Map<string, string | null>();
  const nodes: ElkLayoutNode[] = [];
  const bands = new Set<string>();
  for (const s of graph.steps) if (s.group) bands.add(`group:${s.group.id}`);
  for (const e of graph.entities) if (e.group) bands.add(`group:${e.group.id}`);
  for (const id of bands) nodes.push({ id });
  for (const s of graph.steps) {
    const band = s.group ? `group:${s.group.id}` : null;
    bandOf.set(s.id, band);
    nodes.push({ id: s.id, ...STEP, ...(band ? { parentId: band } : {}) });
  }
  for (const e of graph.entities) {
    const band = e.group ? `group:${e.group.id}` : null;
    bandOf.set(e.id, band);
    nodes.push({ id: e.id, ...ENTITY, ...(band ? { parentId: band } : {}) });
  }
  const relative = await layoutStepFlow(
    nodes,
    graph.edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
  );
  const absolute = toAbsoluteLayout(relative, (id) => bandOf.get(id) ?? null);
  const boxes = new Map<string, Box>();
  for (const [id, pos] of absolute) {
    boxes.set(id, { x: pos.x, y: pos.y, width: pos.width ?? 0, height: pos.height ?? 0 });
  }
  return boxes;
}

function inside(inner: Box, outer: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function row(name: string, noteId: string | null, rowIndex: number, extra: Partial<OperationRow> = {}): OperationRow {
  return { rowIndex, tableBlockId: "t1", name, noteId, attrs: [], plannedFrom: [], tableCaption: "", tableIndex: 0, ...extra };
}

function producer(noteId: string, label: string): ProcessIndexEntry {
  return {
    noteId,
    title: noteId,
    sourceModifiedAt: "2026-12-24T00:00:00.000Z",
    projectedAt: "2026-12-24T00:00:00.000Z",
    summary: { stepCount: 1, materialCount: 0, toolCount: 0, outputCount: 1, branching: false },
    graph: {
      steps: [{ id: `step-${noteId}`, name: "合成", params: [] }],
      entities: [{ id: `out-${noteId}`, label, kind: "output", rowIdentity: `row-${noteId}`, attrs: [] }],
      edges: [{ id: `g-${noteId}`, kind: "generates", source: `step-${noteId}`, target: `out-${noteId}` }],
    },
  };
}

function consumer(noteId: string, fromNoteIds: string[]): ProcessIndexEntry {
  return {
    noteId,
    title: noteId,
    sourceModifiedAt: "2026-12-24T00:00:00.000Z",
    projectedAt: "2026-12-24T00:00:00.000Z",
    summary: { stepCount: 1, materialCount: 0, toolCount: 0, outputCount: 1, branching: false },
    graph: { steps: [{ id: `step-${noteId}`, name: "測定", params: [] }], entities: [], edges: [] },
    crossNoteLinks: fromNoteIds.map(
      (from) =>
        ({
          id: `l-${from}-${noteId}`,
          type: "informed_by",
          targetNoteId: from,
          targetBlockId: `step-${from}`,
          targetEntityId: `row-${from}`,
        }) as BlockLink,
    ),
  };
}

function build(rows: OperationRow[], processes: ProcessIndexEntry[]): FlowGraphData {
  const index = {
    notes: rows.filter((r) => r.noteId).map((r) => ({ noteId: r.noteId!, title: r.name, outgoingLinks: [] })),
  } as unknown as GraphiumIndex;
  const processIndex = { processes } as unknown as ProcessIndex;
  return buildPlanFlowGraph({ rows, index, processIndex }).graph;
}

describe("工程フローの既定の並び", () => {
  it("行 2 つ・できたものを次の行が受け取る: 上から下に並び、できたものは表の枠の中", async () => {
    const graph = build(
      [row("@工程 1", "n1", 1), row("@↳ 測定", "n2", 2)],
      [producer("n1", "合成粉"), consumer("n2", ["n1"])],
    );
    expect(graph.entities).toHaveLength(1);
    const boxes = await layoutGraph(graph);
    const first = boxes.get("note:n1")!;
    const out = boxes.get(graph.entities[0].id)!;
    const second = boxes.get("note:n2")!;
    const band = boxes.get("group:t1")!;

    // 上の行 → できたもの → 下の行 の順に縦に並ぶ（重ならない）
    expect(first.y + first.height).toBeLessThanOrEqual(out.y);
    expect(out.y + out.height).toBeLessThanOrEqual(second.y);
    // 横にずれて線が回り込まない（3 つとも中心がほぼ同じ列）
    const cx = (b: Box) => b.x + b.width / 2;
    expect(Math.abs(cx(first) - cx(out))).toBeLessThan(1);
    expect(Math.abs(cx(second) - cx(out))).toBeLessThan(1);
    // できたものは表の枠の中
    expect(inside(out, band)).toBe(true);
    expect(inside(first, band)).toBe(true);
    expect(inside(second, band)).toBe(true);
  });

  it("行 3 つの直列: 行の順のまま上から下に並ぶ", async () => {
    const mid: ProcessIndexEntry = { ...producer("n2", "焼成体"), crossNoteLinks: consumer("n2", ["n1"]).crossNoteLinks };
    const graph = build(
      [row("合成", "n1", 1), row("焼成", "n2", 2), row("測定", "n3", 3)],
      [producer("n1", "粉末"), mid, consumer("n3", ["n2"])],
    );
    const boxes = await layoutGraph(graph);
    const band = boxes.get("group:t1")!;
    const ys = ["note:n1", "note:n2", "note:n3"].map((id) => boxes.get(id)!.y);
    expect(ys[0]).toBeLessThan(ys[1]);
    expect(ys[1]).toBeLessThan(ys[2]);
    for (const e of graph.entities) expect(inside(boxes.get(e.id)!, band), e.id).toBe(true);
  });

  it("表が 2 つ・表をまたいで受け取る: できたものは作った行の表の枠の中、どの枠とも重ならず下へ流れる", async () => {
    const graph = build(
      [
        row("合成", "n1", 1, { tableBlockId: "t1", tableIndex: 0 }),
        row("測定", "n2", 1, { tableBlockId: "t2", tableIndex: 1 }),
      ],
      [producer("n1", "合成粉"), consumer("n2", ["n1"])],
    );
    const boxes = await layoutGraph(graph);
    const out = boxes.get(graph.entities[0].id)!;
    const band1 = boxes.get("group:t1")!;
    const band2 = boxes.get("group:t2")!;
    expect(inside(out, band1)).toBe(true);
    expect(overlaps(band1, band2)).toBe(false);
    expect(overlaps(out, band2)).toBe(false);
    expect(boxes.get("note:n1")!.y).toBeLessThan(out.y);
    expect(out.y).toBeLessThan(boxes.get("note:n2")!.y);
  });

  it("できたものを 2 つの行が受け取る: 作った行が上、受け取る 2 行がその下", async () => {
    const graph = build(
      [row("合成", "n1", 1), row("測定 A", "n2", 2), row("測定 B", "n3", 3)],
      [producer("n1", "合成粉"), consumer("n2", ["n1"]), consumer("n3", ["n1"])],
    );
    const boxes = await layoutGraph(graph);
    const out = boxes.get(graph.entities[0].id)!;
    expect(inside(out, boxes.get("group:t1")!)).toBe(true);
    expect(boxes.get("note:n1")!.y).toBeLessThan(out.y);
    expect(out.y).toBeLessThan(boxes.get("note:n2")!.y);
    expect(out.y).toBeLessThan(boxes.get("note:n3")!.y);
  });

  it("「入力元」列でつないだ計画（できたもの無し）: 渡す行が上、受け取る行が下", async () => {
    const graph = build([row("合成", null, 1), row("測定", null, 2, { plannedFrom: ["合成"] })], []);
    expect(graph.entities).toHaveLength(0);
    const boxes = await layoutGraph(graph);
    const band = boxes.get("group:t1")!;
    const a = boxes.get("row:t1:1")!;
    const b = boxes.get("row:t1:2")!;
    expect(a.y + a.height).toBeLessThanOrEqual(b.y);
    expect(inside(a, band) && inside(b, band)).toBe(true);
  });

  it("行が 1 つだけ・線の無い行が複数でも、どの行も表の枠の中で重ならない", async () => {
    const one = await layoutGraph(build([row("合成", null, 1)], []));
    expect(inside(one.get("row:t1:1")!, one.get("group:t1")!)).toBe(true);

    const many = await layoutGraph(build([row("合成", null, 1), row("焼成", null, 2), row("測定", null, 3)], []));
    const band = many.get("group:t1")!;
    const ids = ["row:t1:1", "row:t1:2", "row:t1:3"];
    for (const id of ids) expect(inside(many.get(id)!, band), id).toBe(true);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) expect(overlaps(many.get(ids[i])!, many.get(ids[j])!)).toBe(false);
    }
  });
});
