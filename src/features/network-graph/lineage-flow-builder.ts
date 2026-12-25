// 系譜（来歴の図）で、段ごとの図（FlowGraphData）を組み立てる純関数。
// 計画ノートは工程グラフ、手順のあるノートはステップタブと同じ図をそのまま使い、
// 派生したノート（stack の子）を noteRef ノードとして足す。手で並べた配置は
// 工程グラフ・ステップタブと同じ layoutScope で共有する。
// 知識・資料・仮想ルート・手順も工程も無いノートは、子を箱ごとの帯に並べた図にする。

import type { GraphiumDocument } from "../../lib/document-types";
import { isPlanNote } from "../note-context/reserved-folders";
import type { GraphiumIndex } from "../navigation/index-file";
import type { FlowEdge, FlowEntity, FlowGraphData, FlowGroup, FlowNoteRef, FlowStep } from "./activity-graph-adapter";
import { addCrossNoteOriginsToFlowGraph } from "./cross-note-flow";
import { planFlowScope, procedureFlowScope, provFlowScope } from "./graph-layout";
import type { LineageStackModel, StackNode } from "./lineage-stack-model";
import {
  buildPlanFlowGraph,
  collectOperationRows,
  normalizeOperationName,
  PLAN_FLOW_MAX_DEPTH,
  resolvePlannedRow,
  type OperationRow,
} from "./plan-flow";
import {
  createCrossNoteOutputResolver,
  type CrossNoteOutputOccurrence,
  type ProcessIndex,
  type ProcessIndexEntry,
} from "./process-index";
import { ownGet } from "../../lib/own-table";

/** 計画の段の「手順を表示」オンの図（buildProcedureFlow）。layoutScope は procedure:<planId> */
export type ProcedureFlow = { graph: FlowGraphData; layoutScope: string; operationIds: string[] };

export type LevelFlow =
  /** 計画ノートの段。graph = 工程グラフ（手順を表示オフ）、steps = 全工程の手順をつなげた図（オン）。工程ノートが無ければ steps は null */
  | { kind: "plan"; graph: FlowGraphData; layoutScope: string; steps: ProcedureFlow | null }
  | { kind: "note"; graph: FlowGraphData; layoutScope: string }
  /** 子を箱ごとの帯に並べただけの図。知識・資料・仮想ルートでは layoutScope が null（配置を保存しない） */
  | { kind: "children"; graph: FlowGraphData; layoutScope: string | null }
  /** 子が無く、図にするものが無い段 */
  | { kind: "none" };

export type BuildLevelFlowInput = {
  /** 段のノード（StackNode.id） */
  nodeId: string;
  stack: LineageStackModel;
  docs: Map<string, GraphiumDocument>;
  index: GraphiumIndex | null;
  processIndex: ProcessIndex | null;
  labels: {
    derivedBand: string;
    wholeNote: string;
    /** 1 段の上限で省いた分を帯のラベルに足す（例: 「生地（他 3 件）」） */
    bandMore: (label: string, count: number) => string;
  };
};

const DERIVED_BAND_ID = "lineage-derived";
/** 1 段に図として並べる子の上限（超えた分は帯のラベルに件数で出す） */
export const LEVEL_FLOW_NODE_LIMIT = 60;

type Item = { id: string; title: string };
type Band = { key: string; label: string; order: number; items: Item[]; omitted: number };

function noteRefStep(
  item: Item,
  rowIndex: number,
  group?: FlowStep["group"],
  extra?: Pick<FlowNoteRef, "action" | "via">,
): FlowStep {
  return {
    id: `note:${item.id}`,
    name: item.title,
    params: [],
    noteRef: { noteId: item.id, tableBlockId: "lineage", rowIndex, ...extra },
    ...(group ? { group } : {}),
  };
}

type ActionContext = {
  stack: LineageStackModel;
  index: GraphiumIndex | null;
  processIndex: ProcessIndex | null;
};

/**
 * 系譜のノードのボタン。下に何かあるノート（箱・省いた子・手順・計画フォルダ）は「下に展開」、
 * stack に無い（上限で省いて名前だけ持っている）ノートも展開（経路として作らせる）、
 * どれでもない葉は「ノートを開く」
 */
function noteActionOf(ctx: ActionContext, noteId: string): "open" | "expand" {
  const node = ownGet(ctx.stack.nodes, noteId)!;
  if (!node) return "expand";
  if (node.groups.length > 0 || node.truncated) return "expand";
  const proc = ctx.processIndex?.processes.find((p) => p.noteId === noteId);
  if (proc?.graph.steps.some((s) => !s.externalOrigin)) return "expand";
  const entry = ctx.index?.notes.find((n) => n.noteId === noteId);
  if (isPlanNote(entry)) return "expand";
  return "open";
}

/** 段の箱ごとに、子（作った札 + 上限で省いた札）を 60 件の予算で拾う */
function collectBands(node: StackNode, titleOf: (id: string) => string, bandMore: BuildLevelFlowInput["labels"]["bandMore"]): Band[] {
  let left = LEVEL_FLOW_NODE_LIMIT;
  const seen = new Set<string>();
  const bands: Band[] = [];
  node.groups.forEach((g, gi) => {
    const all: Item[] = [];
    for (const id of g.children) {
      if (seen.has(id)) continue;
      seen.add(id);
      all.push({ id, title: titleOf(id) });
    }
    for (const h of g.hidden ?? []) {
      if (seen.has(h.id)) continue;
      seen.add(h.id);
      all.push({ id: h.id, title: h.title });
    }
    const items = all.slice(0, Math.max(0, left));
    left -= items.length;
    // 省いた分 = 予算で切った分 + モデル側で名前も持たなかった分（more のうち hidden に無い分）
    const omitted = all.length - items.length + Math.max(0, (g.more ?? 0) - (g.hidden?.length ?? 0));
    if (items.length === 0 && omitted === 0) return;
    bands.push({ key: g.key, label: omitted > 0 ? bandMore(g.label, omitted) : g.label, order: 100 + gi, items, omitted });
  });
  return bands;
}

export function buildLevelFlow(input: BuildLevelFlowInput): LevelFlow {
  const { nodeId, stack, docs, index, processIndex, labels } = input;
  const node = ownGet(stack.nodes, nodeId)!;
  if (!node) return { kind: "none" };

  const titleOf = (id: string) => ownGet(stack.nodes, id)?.title ?? docs.get(id)?.title ?? id;
  const bands = collectBands(node, titleOf, labels.bandMore);
  const actionCtx: ActionContext = { stack, index, processIndex };
  const derivedExtra = (id: string, via?: string) => ({ action: noteActionOf(actionCtx, id), ...(via ? { via } : {}) });
  const isPlainNote = node.kind !== "knowledge" && node.kind !== "asset" && node.kind !== "root";
  const doc = isPlainNote ? docs.get(nodeId) : undefined;

  // 1. 計画ノート（工程タブと同じ条件）: 工程グラフと同一
  if (doc && index) {
    const entry = index.notes.find((n) => n.noteId === nodeId);
    const rows = isPlanNote(entry) ? collectOperationRows(doc, index) : [];
    if (rows.length > 0) {
      const base = buildPlanFlowGraph({ rows, index, processIndex }).graph;
      // 未作成・ゴミ箱・アーカイブ・開けないノートの行には「作る / 開く」ボタンを出さない
      // 計画の工程は「ノートを開く」（工程の中身は手順を表示で見る）
      const baseSteps = base.steps.map((s) => {
        const r = s.noteRef;
        if (!r) return s;
        const unopenable =
          !r.noteId || r.state === "trashed" || r.state === "archived" || (!ownGet(stack.nodes, r.noteId) && !docs.has(r.noteId));
        return { ...s, noteRef: { ...r, action: "open" as const, ...(unopenable ? { readOnly: true } : {}) } };
      });
      const rowNoteIds = new Set(rows.map((r) => r.noteId).filter((id): id is string => !!id));
      const known = new Set(baseSteps.map((s) => s.id));
      const extra: FlowStep[] = [];
      let omitted = 0;
      let order = 0;
      for (const b of bands) {
        omitted += b.omitted;
        for (const item of b.items) {
          if (rowNoteIds.has(item.id) || known.has(`note:${item.id}`)) continue;
          known.add(`note:${item.id}`);
          extra.push(noteRefStep(item, order++, { id: DERIVED_BAND_ID, label: "", index: 999 }, derivedExtra(item.id)));
        }
      }
      const bandLabel = omitted > 0 ? labels.bandMore(labels.derivedBand, omitted) : labels.derivedBand;
      for (const s of extra) s.group = { id: DERIVED_BAND_ID, label: bandLabel, index: 999 };

      // 工程の派生ノートはここには足さない（手順を表示オンの図で工程の帯の中に出る）。
      // オフの図は工程グラフと配置（plan:<id>）を共有するので、工程グラフに無いノードは増やさない
      const graph = extra.length > 0 ? { ...base, steps: [...baseSteps, ...extra] } : { ...base, steps: baseSteps };
      return { kind: "plan", graph, layoutScope: planFlowScope(nodeId), steps: null };
    }
  }

  // 2. 手順のあるノート: ステップタブと同じ図 + 派生ノート
  const entry = isPlainNote ? processIndex?.processes.find((p) => p.noteId === nodeId) : undefined;
  if (entry && entry.graph.steps.some((s) => !s.externalOrigin)) {
    const base = addCrossNoteOriginsToFlowGraph(entry.graph, entry.crossNoteLinks ?? [], processIndex);
    const stepIds = new Set(base.steps.filter((s) => !s.externalOrigin).map((s) => s.id));
    const steps: FlowStep[] = [...base.steps];
    const edges: FlowEdge[] = [...base.edges];
    const known = new Set(steps.map((s) => s.id));
    for (const b of bands) {
      b.items.forEach((item, ci) => {
        const sid = `note:${item.id}`;
        if (known.has(sid)) return;
        known.add(sid);
        const from = docs.get(item.id)?.derivedFromBlockId;
        if (from && stepIds.has(from)) {
          steps.push(noteRefStep(item, ci, undefined, derivedExtra(item.id)));
          edges.push({ id: `lineage-derived:${from}->${item.id}`, kind: "derived", source: from, target: sid });
        } else {
          steps.push(noteRefStep(item, ci, { id: `lineage-box:${b.key}`, label: b.label, index: b.order }, derivedExtra(item.id)));
        }
      });
    }
    return { kind: "note", graph: { ...base, steps, edges }, layoutScope: provFlowScope(nodeId) };
  }

  // 3. 手順も工程も無い（知識・資料・出典を含む）が子がある: 箱ごとの帯
  if (bands.length > 0) {
    const steps: FlowStep[] = [];
    const known = new Set<string>();
    for (const b of bands) {
      b.items.forEach((item, ci) => {
        const sid = `note:${item.id}`;
        if (known.has(sid)) return;
        known.add(sid);
        steps.push(noteRefStep(item, ci, { id: `lineage-box:${b.key}`, label: b.label, index: b.order }, derivedExtra(item.id)));
      });
    }
    const edges: FlowEdge[] = [];
    const seen = new Set<string>();
    for (const l of node.links) {
      const s = `note:${l.from}`;
      const t = `note:${l.to}`;
      const id = `lineage-used:${l.from}->${l.to}`;
      if (!known.has(s) || !known.has(t) || seen.has(id)) continue;
      seen.add(id);
      edges.push({ id, kind: "used", source: s, target: t });
    }
    return {
      kind: "children",
      graph: { steps, entities: [], edges },
      layoutScope: isPlainNote ? provFlowScope(nodeId) : null,
    };
  }

  return { kind: "none" };
}

/** 計画の段の図 flow が、noteId を工程（派生ノートではない）として持っているか */
export function planHasOperation(flow: LevelFlow, noteId: string): boolean {
  if (flow.kind !== "plan") return false;
  return flow.graph.steps.some(
    (st) => st.noteRef?.noteId === noteId && st.group?.id !== DERIVED_BAND_ID && !st.noteRef?.via,
  );
}

/**
 * 計画の段に「手順を表示」の図を足す。計画ノートでなければそのまま。
 * 工程ノート（noteId のある行）が 1 つも無ければ steps は null（工程グラフだけ）
 */
export function withPlanSteps(flow: LevelFlow, input: Omit<BuildProcedureFlowInput, "planId">, planId: string): LevelFlow {
  if (flow.kind !== "plan") return flow;
  const proc = buildProcedureFlow({ ...input, planId });
  // 工程グラフ（手順を表示オフ）でも、今の工程（現在地）と下に開いている工程に印を付ける。
  // 手順の全体の帯の印（focus / here）と同じ決め方
  const markOf = (noteId: string | null | undefined): "focus" | "here" | null =>
    !noteId ? null : noteId === input.currentId ? "here" : noteId === input.focusOperationId ? "focus" : null;
  let marked = false;
  const steps = flow.graph.steps.map((s) => {
    const mark = s.noteRef && !s.noteRef.via ? markOf(s.noteRef.noteId) : null;
    if (!mark) return s;
    marked = true;
    return { ...s, noteRef: { ...s.noteRef!, highlight: mark } };
  });
  const graph = marked ? { ...flow.graph, steps } : flow.graph;
  return { ...flow, graph, steps: proc.operationIds.length > 0 ? proc : null };
}

export type BuildProcedureFlowInput = {
  planId: string;
  docs: Map<string, GraphiumDocument>;
  index: GraphiumIndex | null;
  processIndex: ProcessIndex | null;
  /** 派生ノート（子）の取得に使う */
  stack: LineageStackModel;
  /** 押した／今の工程（帯に印） */
  focusOperationId: string | null;
  /** 現在地のノート（工程ならその帯に「現在地」） */
  currentId: string | null;
  /**
   * 入れ子の計画の中で、その場で開いた工程の鍵（FlowNoteRef.inline）。
   * 無い工程は札 1 枚で描く。一番上の層の工程はいつも開いている
   */
  opened?: ReadonlySet<string>;
  labels: { derivedBand: string; noSteps: string; here: string };
};

const PROCEDURE_SEP = "::";
const pid = (key: string, id: string) => `${key}${PROCEDURE_SEP}${id}`;
/** 入れ子の工程の鍵の区切り（計画からの行のノート id の並び） */
export const INLINE_KEY_SEP = ">";
const KEY_SEP = INLINE_KEY_SEP;

/**
 * その場で開いた工程の鍵の集合で、key を開く／畳む。畳むときは、その中で開いていた工程
 * （key の下の鍵）もまとめて畳む（次に開いたとき、前の開き方が残っていないように）
 */
export function toggleInlineKey(keys: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(keys);
  if (!next.has(key)) {
    next.add(key);
    return next;
  }
  for (const k of keys) if (k === key || k.startsWith(`${key}${KEY_SEP}`)) next.delete(k);
  return next;
}
/** 1 枚の図で辿る工程の数の上限（循環・巨大な入れ子で図が組めなくなるのを防ぐ） */
const PROCEDURE_UNIT_LIMIT = 400;

/** 行の札の id（工程グラフ plan-flow.ts の stepIdOfRow と同じ規則） */
const rowStepId = (row: OperationRow) =>
  row.noteId ? `note:${row.noteId}` : `row:${row.tableBlockId}:${row.rowIndex}`;
const stripAt = (name: string) => (name.startsWith("@") ? name.slice(1) : name);

/**
 * 図の中の工程 1 つ（計画の表の行）。どの深さでも同じ形で持つ。
 * 開いている工程は帯（中身は手順か、子の工程）、閉じている工程は札 1 枚で描く
 */
type Unit = {
  /** 計画からの行のノート id の並び（一番上の層はノート id そのもの）。ノードの id の接頭辞にもなる */
  key: string;
  noteId: string | null;
  name: string;
  row: OperationRow;
  parent: Unit | null;
  depth: number;
  /** 一番上の層の工程の並び順（帯の色相） */
  topIndex: number;
  /** leaf = 手順を持つ工程ノート / plan = 表に工程がある計画 / empty = どちらでもない（開けない） */
  kind: "leaf" | "plan" | "empty";
  entry: ProcessIndexEntry | undefined;
  /** leaf のとき: 手順（元の id） */
  ownSteps: FlowStep[];
  /** plan のとき: 表の全行（入力元の名前の解決に使う）と子の工程 */
  allRows: OperationRow[];
  children: Unit[];
  open: boolean;
  // ↓ 描画で決まる
  group: FlowGroup | null;
  cardId: string | null;
  placeholderId: string | null;
  /** 開いた leaf の帯に入れた元の entity と edge（元の id） */
  partEntities: FlowEntity[];
  partEdges: FlowEdge[];
};

/**
 * 計画ノートの全工程の手順の図を、工程ごとの帯につなげた図を作る（系譜の「手順の全体」）。
 * 帯の中は工程ノートの手順・材料・出力。行が計画（入れ子）なら、帯の中は子の計画の工程で、
 * 閉じた工程は札、opened にある工程はその場で開いた帯（帯の中の帯）になる。深さは問わない。
 * 工程をまたぐ実際の受け渡し（used）は、両端を「見えている一番奥のもの」（開いた帯の出力・
 * 手順か、閉じた札）につなぐ。受け渡しの無い組には、同じ計画の工程どうしで予定の線（planned）を足す。
 */
export function buildProcedureFlow(input: BuildProcedureFlowInput): ProcedureFlow {
  const { planId, docs, index, processIndex, stack, focusOperationId, currentId, labels } = input;
  const opened = input.opened ?? new Set<string>();
  const actionCtx: ActionContext = { stack, index, processIndex };
  const planDoc = docs.get(planId);
  const allRows = planDoc ? collectOperationRows(planDoc, index) : [];
  // 一番上の層の工程 = noteId のある行（表の順）。同じノートが複数行にあれば最初の行だけ
  const rows: typeof allRows = [];
  const seenOps = new Set<string>();
  for (const r of allRows) {
    if (!r.noteId || seenOps.has(r.noteId)) continue;
    seenOps.add(r.noteId);
    rows.push(r);
  }
  const operationIds = rows.map((r) => r.noteId!);

  const entryOf = (noteId: string) => processIndex?.processes.find((p) => p.noteId === noteId);
  const ownStepsOf = (entry: ProcessIndexEntry | undefined) =>
    entry ? entry.graph.steps.filter((st) => !st.externalOrigin && !st.noteRef) : [];

  // ── 1. 工程の木（見え方に関係なく、辿れるところまで） ──
  let unitBudget = PROCEDURE_UNIT_LIMIT;
  const allUnits: Unit[] = [];
  const makeUnit = (row: OperationRow, parent: Unit | null, topIndex: number, ancestors: ReadonlySet<string>): Unit => {
    unitBudget--;
    const noteId = row.noteId;
    const depth = parent ? parent.depth + 1 : 0;
    const key = parent ? `${parent.key}${KEY_SEP}${noteId ?? rowStepId(row)}` : noteId!;
    const entry = noteId ? entryOf(noteId) : undefined;
    // 一番上の層は、行の状態にかかわらず手順を描く（今までどおり）。下の層の、ゴミ箱・アーカイブ・
    // 同名衝突の行は、工程グラフと同じく中を辿らない
    const traversable = !!noteId && (!parent || !row.state) && !ancestors.has(noteId);
    const ownSteps = traversable ? ownStepsOf(entry) : [];
    let kind: Unit["kind"] = "empty";
    let childRows: OperationRow[] = [];
    if (ownSteps.length > 0) {
      kind = "leaf";
    } else if (traversable && !row.state && depth < PLAN_FLOW_MAX_DEPTH && unitBudget > 0 && index) {
      const childDoc = docs.get(noteId!);
      if (childDoc && isPlanNote(index.notes.find((n) => n.noteId === noteId))) {
        childRows = collectOperationRows(childDoc, index);
        if (childRows.length > 0) kind = "plan";
      }
    }
    const unit: Unit = {
      key,
      noteId,
      name: stripAt(row.name),
      row,
      parent,
      depth,
      topIndex,
      kind,
      entry,
      ownSteps,
      allRows: childRows,
      children: [],
      open: !parent || (parent.open && (kind === "leaf" || kind === "plan") && opened.has(key)),
      group: null,
      cardId: null,
      placeholderId: null,
      partEntities: [],
      partEdges: [],
    };
    allUnits.push(unit);
    if (kind === "plan") {
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(noteId!);
      // 子の表で同じノートが 2 行にあれば、最初の行だけ（上の層の工程と同じ扱い）
      const seenChildren = new Set<string>();
      for (const cr of childRows) {
        const ck = rowStepId(cr);
        if (seenChildren.has(ck)) continue;
        seenChildren.add(ck);
        if (unitBudget <= 0) break;
        unit.children.push(makeUnit(cr, unit, topIndex, nextAncestors));
      }
    }
    return unit;
  };
  const topUnits = rows.map((row, i) => makeUnit(row, null, i, new Set([planId])));
  // 手で並べた配置は、開いた工程の組ごとに保存する。何も開いていない図は今までの保存先。
  // 同じ保存先を使うと、開いて増えたノードが「保存に無い新しいノード」として図の下に
  // 仮置きされ、帯が縦に伸びて隣の帯に重なる。組ごとなら、初めての組は自動で並ぶ
  const openedKeys = allUnits.filter((u) => u.parent && u.open).map((u) => u.key).sort();
  const layoutScope =
    openedKeys.length > 0 ? `${procedureFlowScope(planId)}|open:${openedKeys.join("|")}` : procedureFlowScope(planId);

  // ── 2. 描く ──
  const steps: FlowStep[] = [];
  const entities: FlowEntity[] = [];
  const edges: FlowEdge[] = [];
  const edgeIds = new Set<string>();
  const pushEdge = (e: FlowEdge) => {
    if (edgeIds.has(e.id)) return;
    edgeIds.add(e.id);
    edges.push(e);
  };
  const placedEntityIds = new Set<string>();
  const pushEntity = (e: FlowEntity) => {
    if (placedEntityIds.has(e.id)) return;
    placedEntityIds.add(e.id);
    entities.push(e);
  };
  const unopenable = (noteId: string | null, state: OperationRow["state"]) =>
    !noteId || state === "trashed" || state === "archived" || (!ownGet(stack.nodes, noteId) && !docs.has(noteId));

  // 帯と札のボタンの行番号。一番上の層は工程の並び順（今までどおり）、下の層は表の行
  const refRowIndex = (u: Unit) => (u.parent ? u.row.rowIndex : u.topIndex);

  const drawOpen = (u: Unit) => {
    const isTop = !u.parent;
    const isHere = isTop && u.noteId === currentId;
    const isFocus = isTop && u.noteId === focusOperationId;
    const group: FlowGroup = {
      id: u.key,
      label: isHere ? `${u.name} · ${labels.here}` : u.name,
      index: u.topIndex,
      ...(isHere ? { highlight: "here" as const } : isFocus ? { highlight: "focus" as const } : {}),
      // 帯のラベルの右の「ノートを開く」（工程は帯なので、工程ノートを開く口はここ）
      ...(u.noteId ? { openRef: { noteId: u.noteId, tableBlockId: "lineage", rowIndex: refRowIndex(u), action: "open" as const } } : {}),
      ...(u.parent
        ? {
            parent: u.parent.group!,
            depth: u.depth,
            // その場で開いた帯は、同じ鍵で畳める
            collapseRef: { noteId: u.noteId, tableBlockId: "lineage", rowIndex: refRowIndex(u), inline: u.key },
          }
        : {}),
    };
    u.group = group;

    if (u.kind === "leaf") {
      const entry = u.entry!;
      const stepIds = new Set(u.ownSteps.map((st) => st.id));
      for (const st of u.ownSteps) steps.push({ ...st, id: pid(u.key, st.id), group });
      const entityIds = new Set(entry.graph.entities.map((e) => e.id));
      for (const e of entry.graph.entities) {
        u.partEntities.push(e);
        pushEntity({ ...e, id: pid(u.key, e.id), group });
      }
      for (const e of entry.graph.edges) {
        const ok = (id: string) => stepIds.has(id) || entityIds.has(id);
        if (!ok(e.source) || !ok(e.target)) continue;
        u.partEdges.push(e);
        pushEdge({ ...e, id: pid(u.key, e.id), source: pid(u.key, e.source), target: pid(u.key, e.target) });
      }
      return;
    }

    if (u.kind === "plan") {
      for (const c of u.children) {
        if (c.open) drawOpen(c);
        else drawCard(c);
      }
      // 閉じた札の出力（工程グラフと同じもの）。開いた工程は帯の中に本物の出力がある
      const pg = buildPlanFlowGraph({ rows: u.allRows, index, processIndex });
      const closedByStepId = new Map(u.children.filter((c) => !c.open).map((c) => [rowStepId(c.row), c]));
      const producerOf = new Map<string, string>();
      for (const e of pg.graph.edges) if (e.kind === "generates") producerOf.set(e.target, e.source);
      for (const e of pg.graph.entities) {
        const owner = producerOf.get(e.id);
        const card = owner ? closedByStepId.get(owner) : undefined;
        if (!card?.cardId) continue;
        const id = pid(u.key, e.id);
        pushEntity({ ...e, id, group });
        pushEdge({ id: `generates:${id}`, kind: "generates", source: card.cardId, target: id });
      }
      return;
    }

    // 手順も工程も無い工程は、工程ノート自身の札 1 つ
    const placeholderId = pid(u.key, `note:${u.noteId}`);
    u.placeholderId = placeholderId;
    steps.push({
      id: placeholderId,
      name: u.name,
      params: [{ label: labels.noSteps }],
      noteRef: { noteId: u.noteId, tableBlockId: "lineage", rowIndex: refRowIndex(u), action: "open" },
      group,
    });
  };

  function drawCard(u: Unit) {
    const parent = u.parent!;
    const r = u.row;
    const cardId = pid(parent.key, rowStepId(r));
    u.cardId = cardId;
    const inline = u.kind === "leaf" || u.kind === "plan";
    // 開ける工程は「ここに開く」。開けない工程は、ノートを開く（1 段目の派生ノートは今までどおり下に展開）
    const action: FlowNoteRef["action"] = inline
      ? "expand"
      : u.noteId && u.depth === 1
        ? noteActionOf(actionCtx, u.noteId)
        : "open";
    steps.push({
      id: cardId,
      name: u.name,
      params: r.attrs,
      noteRef: {
        noteId: u.noteId,
        tableBlockId: r.tableBlockId,
        rowIndex: r.rowIndex,
        ...(r.state ? { state: r.state } : {}),
        ...(r.rowId ? { rowId: r.rowId } : {}),
        action,
        ...(inline ? { inline: u.key } : u.noteId && u.depth === 1 && action === "expand" ? { via: parent.noteId! } : {}),
        ...(unopenable(u.noteId, r.state) ? { readOnly: true } : {}),
      },
      group: parent.group!,
    });
  }

  for (const u of topUnits) drawOpen(u);

  // ── 3. 実際の受け渡し ──
  /** 祖先から自分までの並び */
  const chainOf = (u: Unit): Unit[] => {
    const chain: Unit[] = [];
    for (let x: Unit | null = u; x; x = x.parent) chain.unshift(x);
    return chain;
  };
  /** 見えている一番奥のもの: 祖先から辿って最初の閉じた工程（札）。全部開いていれば自分（帯） */
  const seatOf = (u: Unit): Unit => chainOf(u).find((x) => !x.open) ?? u;
  const leavesByNote = new Map<string, Unit[]>();
  for (const u of allUnits) {
    if (u.kind !== "leaf" || !u.noteId) continue;
    const list = leavesByNote.get(u.noteId);
    if (list) list.push(u);
    else leavesByNote.set(u.noteId, [u]);
  }
  // 実際の受け渡しがあった、同じ計画の工程どうしの組（"渡す側の鍵->受け取る側の鍵"）
  const handedOver = new Set<string>();
  const resolve = createCrossNoteOutputResolver(processIndex);
  const identityOf = (e: FlowEntity) => e.rowIdentity ?? e.entityId ?? e.id;

  /** 渡す側の線の始点。開いた帯は出力そのもの、閉じた札は札にぶら下げた出力（無ければ足す） */
  const sourceNodeOf = (seat: Unit, producer: Unit, resolved: CrossNoteOutputOccurrence): string | null => {
    if (seat.open) {
      const out = seat.partEntities.find((e) => identityOf(e) === resolved.entityIdentity);
      return out ? pid(seat.key, out.id) : null;
    }
    const original = producer.entry?.graph.entities.find((e) => identityOf(e) === resolved.entityIdentity);
    const id = pid(seat.parent!.key, `note:${seat.noteId}#${original?.id ?? resolved.entityIdentity}`);
    pushEntity({ id, label: original?.label ?? resolved.label, kind: "output", attrs: original?.attrs ?? [], group: seat.parent!.group! });
    pushEdge({ id: `generates:${id}`, kind: "generates", source: seat.cardId!, target: id });
    return id;
  };
  /** 受け取る側の線の終点。開いた帯は受け取る材料か手順、閉じた札は札そのもの */
  const targetNodeOf = (seat: Unit, link: { sourceEntityId?: string; sourceBlockId?: string }): string | null => {
    if (!seat.open) return seat.cardId;
    const local = link.sourceEntityId
      ? seat.partEntities.find((e) => e.entityId === link.sourceEntityId || e.rowIdentity === link.sourceEntityId)
      : undefined;
    if (local) return pid(seat.key, local.id);
    if (link.sourceBlockId && seat.ownSteps.some((st) => st.id === link.sourceBlockId)) return pid(seat.key, link.sourceBlockId);
    return null;
  };

  for (const [consumerNoteId, consumers] of leavesByNote) {
    const consumerEntry = entryOf(consumerNoteId);
    for (const link of consumerEntry?.crossNoteLinks ?? []) {
      if (link.type !== "informed_by" || !link.targetNoteId || !link.targetEntityId) continue;
      const producers = leavesByNote.get(link.targetNoteId);
      if (!producers) continue;
      const resolved = resolve({
        noteId: link.targetNoteId,
        sourceModifiedAt: link.targetSourceModifiedAt,
        stepId: link.targetBlockId,
        entityIdentity: link.targetEntityId,
        identityStable: link.targetEntityStable,
        outputIndex: link.targetEntityIndex,
        outputCount: link.targetEntityCount,
      });
      if (!resolved) continue;
      for (const c of consumers) {
        const cChain = chainOf(c);
        for (const p of producers) {
          // 同じ計画の工程どうしの組に印を付ける（予定の線を描かないため。見えていない層も含む）。
          // 線を引けた受け渡しだけ数える — 古い記録で材料・出力が見つからず線を引けないのに
          // 予定の線まで消すと、2 つの工程の間に線が 1 本も無くなる
          const markHandedOver = () => {
            for (const a of chainOf(p)) {
              for (const b of cChain) {
                if (a !== b && a.parent === b.parent) handedOver.add(`${a.key}->${b.key}`);
              }
            }
          };
          const ps = seatOf(p);
          const cs = seatOf(c);
          // 同じ札の中・同じ帯の中の受け渡しは、外から見えない／帯の中の手順の辺が描いている
          if (ps === cs) {
            markHandedOver();
            continue;
          }
          const target = targetNodeOf(cs, link);
          if (!target) continue;
          const source = sourceNodeOf(ps, p, resolved);
          if (!source) continue;
          pushEdge({ id: `procedure-used:${source}->${target}`, kind: "used", source, target });
          markHandedOver();
        }
      }
    }
  }

  // ── 4. 予定の線（入力元列）。同じ計画の工程どうしで、実際の受け渡しが 1 本も無い組だけ ──
  type Context = { units: Unit[]; rows: OperationRow[] };
  const contexts: Context[] = [{ units: topUnits, rows: allRows }];
  for (const u of allUnits) if (u.open && u.kind === "plan") contexts.push({ units: u.children, rows: u.allRows });
  const unitOfRow = (ctx: Context, row: OperationRow) =>
    ctx.units.find((x) => (row.noteId ? x.noteId === row.noteId : x.row === row));
  // 同じ計画の中の流れ（予定・実績）。帯の中の最初／最後の工程を選ぶのに使う
  const flowPairs: { ctx: Context; producer: Unit; consumer: Unit; label?: string }[] = [];
  for (const ctx of contexts) {
    for (const consumer of ctx.units) {
      for (const name of consumer.row.plannedFrom) {
        const prodRow = resolvePlannedRow(ctx.rows, name);
        if (!prodRow) continue;
        const producer = unitOfRow(ctx, prodRow);
        if (!producer || producer === consumer) continue;
        const label = ownGet(consumer.row.inputLabels, normalizeOperationName(prodRow.name));
        flowPairs.push({ ctx, producer, consumer, ...(label ? { label } : {}) });
      }
    }
  }
  const linkedOut = (u: Unit, siblings: Unit[]) =>
    siblings.some((s) => s !== u && (handedOver.has(`${u.key}->${s.key}`) || flowPairs.some((f) => f.producer === u && f.consumer === s)));
  const linkedIn = (u: Unit, siblings: Unit[]) =>
    siblings.some((s) => s !== u && (handedOver.has(`${s.key}->${u.key}`) || flowPairs.some((f) => f.producer === s && f.consumer === u)));

  // 工程の最初／最後の見えているもの（札・手順・帯の中の工程）
  const lastNodeOf = (u: Unit): string | null => {
    if (!u.open) return u.cardId;
    if (u.placeholderId) return u.placeholderId;
    if (u.kind === "plan") {
      const tail = [...u.children].reverse().find((c) => !linkedOut(c, u.children)) ?? u.children[u.children.length - 1];
      return tail ? lastNodeOf(tail) : null;
    }
    const ids = u.ownSteps.map((st) => st.id);
    const outgoing = new Set(u.partEdges.filter((e) => e.kind === "orderOnly" || e.kind === "used").map((e) => e.source));
    const last = ids.filter((id) => !outgoing.has(id));
    const pick = last.length > 0 ? last[last.length - 1] : ids[ids.length - 1];
    return pick ? pid(u.key, pick) : null;
  };
  const firstNodeOf = (u: Unit): string | null => {
    if (!u.open) return u.cardId;
    if (u.placeholderId) return u.placeholderId;
    if (u.kind === "plan") {
      const head = u.children.find((c) => !linkedIn(c, u.children)) ?? u.children[0];
      return head ? firstNodeOf(head) : null;
    }
    const ids = u.ownSteps.map((st) => st.id);
    const incoming = new Set(u.partEdges.filter((e) => e.kind === "orderOnly").map((e) => e.target));
    const first = ids.filter((id) => !incoming.has(id));
    const pick = first.length > 0 ? first[0] : ids[0];
    return pick ? pid(u.key, pick) : null;
  };

  for (const f of flowPairs) {
    if (handedOver.has(`${f.producer.key}->${f.consumer.key}`)) continue;
    const source = lastNodeOf(f.producer);
    const target = firstNodeOf(f.consumer);
    if (!source || !target) continue;
    pushEdge({
      id: `procedure-planned:${f.producer.key}->${f.consumer.key}`,
      kind: "planned",
      source,
      target,
      ...(f.label ? { userLabel: f.label } : {}),
    });
  }

  // ── 5. 派生ノート: 一番上の層の工程の子を、その工程の帯に noteRef ノードで足す ──
  const opSet = new Set(operationIds);
  let left = LEVEL_FLOW_NODE_LIMIT;
  const known = new Set(steps.map((st) => st.id));
  for (const top of topUnits) {
    const opNode = ownGet(stack.nodes, top.noteId!)!;
    if (!opNode || !top.group) continue;
    // 入れ子の工程として図にあるノートは、派生ノートとしては足さない（開いた帯と重ならないように）
    const inside = new Set(allUnits.filter((x) => x !== top && x.key.startsWith(`${top.key}${KEY_SEP}`)).map((x) => x.noteId));
    const childIds: Item[] = [];
    for (const g of opNode.groups) {
      for (const id of g.children) childIds.push({ id, title: ownGet(stack.nodes, id)?.title ?? docs.get(id)?.title ?? id });
      for (const h of g.hidden ?? []) childIds.push({ id: h.id, title: h.title });
    }
    const ownStepIds = new Set(top.ownSteps.map((st) => st.id));
    let ci = 0;
    for (const item of childIds) {
      if (left <= 0) break;
      if (opSet.has(item.id) || inside.has(item.id)) continue;
      const nodeId = pid(top.key, `note:${item.id}`);
      if (known.has(nodeId)) continue;
      known.add(nodeId);
      left--;
      steps.push({
        ...noteRefStep(item, ci++, top.group, { action: noteActionOf(actionCtx, item.id), via: top.noteId! }),
        id: nodeId,
      });
      const from = docs.get(item.id)?.derivedFromBlockId;
      if (from && ownStepIds.has(from)) {
        pushEdge({
          id: `lineage-derived:${pid(top.key, from)}->${item.id}`,
          kind: "derived",
          source: pid(top.key, from),
          target: nodeId,
        });
      }
    }
  }

  return { graph: { steps, entities, edges }, layoutScope, operationIds };
}
