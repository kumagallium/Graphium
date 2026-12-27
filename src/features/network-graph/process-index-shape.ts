// 工程の索引（process-index）の中身を型どおりに整える。
// 投影するとき（buildProcessEntry）と、控えを読むとき（readProcessIndex）の両方で通す。

import {
  arrayOf,
  bool,
  nonEmptyStr,
  num,
  objectOf,
  oneOf,
  str,
  type Shaper,
} from "../../lib/shape";
import type { BlockLink, CreatedBy, LinkLayer, LinkType } from "../../lib/block-link-types";
import type {
  ActivityParam,
  ExternalFlowOrigin,
  FlowEdge,
  FlowEdgeKind,
  FlowEntity,
  FlowGraphData,
  FlowGroup,
  FlowNoteRef,
  FlowStep,
} from "./activity-graph-adapter";
import type { ProcessForkOrigin, ProcessIndex, ProcessIndexEntry, ProcessSummary } from "./process-index";

type Attr = NonNullable<ExternalFlowOrigin["attrs"]>[number];

// ── 列挙の値の一覧 ──

const ENTITY_KINDS: Record<FlowEntity["kind"], true> = { material: true, tool: true, output: true, block: true };
const EDGE_KINDS: Record<FlowEdgeKind, true> = {
  used: true,
  generates: true,
  orderOnly: true,
  external: true,
  derived: true,
  planned: true,
};
const PLANS: Record<NonNullable<FlowEdge["plan"]>, true> = { asPlanned: true, unplanned: true };
const HIGHLIGHTS: Record<NonNullable<FlowGroup["highlight"]>, true> = { focus: true, here: true };
const NOTE_STATES: Record<NonNullable<FlowNoteRef["state"]>, true> = {
  unlinked: true,
  duplicateName: true,
  trashed: true,
  archived: true,
};
const ACTIONS: Record<NonNullable<FlowNoteRef["action"]>, true> = { open: true, expand: true };
const LINK_TYPES: Record<LinkType, true> = {
  derived_from: true,
  used: true,
  generated: true,
  reproduction_of: true,
  informed_by: true,
  reference: true,
};
const LINK_LAYERS: Record<LinkLayer, true> = { prov: true, knowledge: true };
const CREATORS: Record<CreatedBy, true> = { human: true, ai: true, system: true };
const LINK_VIAS: Record<NonNullable<BlockLink["via"]>, true> = { "title-mention": true };
const ANSWER_KINDS: Record<NonNullable<BlockLink["fromAnswer"]>, true> = { knowledge: true, record: true };

// ── グラフ ──

const param = objectOf<ActivityParam>({ label: str, entityId: str, stage: num }, { label: null });

const attr = objectOf<Attr>(
  { key: (v) => (v === null || typeof v === "string" ? v : undefined), value: str },
  { key: () => null, value: () => "" },
);

const externalOrigin = objectOf<ExternalFlowOrigin>(
  {
    noteId: str,
    noteTitle: str,
    stepId: str,
    stepTitle: str,
    outputLabel: str,
    broken: bool,
    attrs: arrayOf(attr),
  },
  {
    noteId: () => "",
    noteTitle: () => "",
    stepId: () => "",
    stepTitle: () => "",
    outputLabel: () => "",
    broken: () => false,
  },
);

const noteRef = objectOf<FlowNoteRef>(
  {
    readOnly: bool,
    noteId: (v) => (v === null || typeof v === "string" ? v : undefined),
    tableBlockId: str,
    rowIndex: num,
    rowId: str,
    state: oneOf(NOTE_STATES),
    action: oneOf(ACTIONS),
    via: str,
    inline: str,
    highlight: oneOf(HIGHLIGHTS),
  },
  { noteId: () => null, tableBlockId: null, rowIndex: null },
);

// 帯は外側の帯（parent）を入れ子に持つので、自分自身を後から参照する
const group: Shaper<FlowGroup> = (v) => groupObject(v);
const groupObject = objectOf<FlowGroup>(
  {
    id: str,
    label: str,
    index: num,
    highlight: oneOf(HIGHLIGHTS),
    openRef: noteRef,
    parent: group,
    depth: num,
    collapseRef: noteRef,
  },
  { id: null, label: () => "", index: () => 0 },
);

const step = objectOf<FlowStep>(
  { id: str, name: str, params: arrayOf(param), stageCount: num, externalOrigin, noteRef, group },
  { id: null, name: () => "", params: () => [] },
);

const entity = objectOf<FlowEntity>(
  {
    id: str,
    label: str,
    kind: oneOf(ENTITY_KINDS),
    entityId: str,
    tableRef: objectOf<NonNullable<FlowEntity["tableRef"]>>(
      { blockId: str, rowName: str },
      { blockId: null, rowName: null },
    ),
    rowIdentity: str,
    attrs: arrayOf(param),
    mediaUrl: str,
    mediaType: str,
    externalOrigin,
    group,
  },
  { id: null, label: () => "", kind: () => "block", attrs: () => [] },
);

const edge = objectOf<FlowEdge>(
  {
    id: str,
    kind: oneOf(EDGE_KINDS),
    source: str,
    target: str,
    deletable: bool,
    plan: oneOf(PLANS),
    linkType: str,
    broken: bool,
    pair: objectOf<NonNullable<FlowEdge["pair"]>>({ from: str, to: str }, { from: null, to: null }),
    userLabel: str,
  },
  { id: null, kind: null, source: null, target: null },
);

const emptyGraph = (): FlowGraphData => ({ steps: [], entities: [], edges: [] });

const graph = objectOf<FlowGraphData>(
  { steps: arrayOf(step), entities: arrayOf(entity), edges: arrayOf(edge) },
  { steps: () => [], entities: () => [], edges: () => [] },
);

// ── リンク・1 件・全体 ──

const blockLink = objectOf<BlockLink>(
  {
    id: str,
    sourceBlockId: str,
    targetBlockId: str,
    type: oneOf(LINK_TYPES),
    layer: oneOf(LINK_LAYERS),
    createdBy: oneOf(CREATORS),
    fromAnswer: oneOf(ANSWER_KINDS),
    targetPageId: str,
    targetNoteId: str,
    targetEntityId: str,
    targetEntityIndex: num,
    targetEntityCount: num,
    targetEntityStable: bool,
    via: oneOf(LINK_VIAS),
    targetSourceModifiedAt: str,
    sourceEntityId: str,
    sourceRowIdentity: str,
    targetEntityLabel: str,
    targetNoteTitle: str,
    targetStepTitle: str,
    targetQuote: str,
    repaired: objectOf<NonNullable<BlockLink["repaired"]>>(
      { before: str, after: str },
      { before: null, after: null },
    ),
  },
  { id: null, sourceBlockId: null, targetBlockId: null, type: null, layer: null, createdBy: null },
);

const emptySummary = (): ProcessSummary => ({
  stepCount: 0,
  materialCount: 0,
  toolCount: 0,
  outputCount: 0,
  branching: false,
});

const summary = objectOf<ProcessSummary>(
  { stepCount: num, materialCount: num, toolCount: num, outputCount: num, branching: bool },
  {
    stepCount: () => 0,
    materialCount: () => 0,
    toolCount: () => 0,
    outputCount: () => 0,
    branching: () => false,
  },
);

const forkedFrom = objectOf<ProcessForkOrigin>(
  { noteId: str, title: str, forkedAt: str },
  { noteId: null, title: () => "", forkedAt: () => "" },
);

const entry = objectOf<ProcessIndexEntry>(
  {
    noteId: nonEmptyStr,
    title: str,
    sourceModifiedAt: str,
    fileModifiedAt: str,
    projectedAt: str,
    graph,
    crossNoteLinks: arrayOf(blockLink),
    summary,
    forkedFrom,
  },
  {
    noteId: null,
    title: () => "",
    sourceModifiedAt: () => "",
    projectedAt: () => "",
    graph: emptyGraph,
    summary: emptySummary,
  },
);

const index = objectOf<ProcessIndex>(
  { version: num, updatedAt: str, processes: arrayOf(entry) },
  { version: () => 0, updatedAt: () => "", processes: () => [] },
);

/** 工程の索引の 1 件を整える。noteId が空でない文字列でなければ null */
export function shapeProcessEntry(raw: unknown): ProcessIndexEntry | null {
  return entry(raw) ?? null;
}

/** 工程の索引の全体を整える。オブジェクトでなければ null */
export function shapeProcessIndex(raw: unknown): ProcessIndex | null {
  return index(raw) ?? null;
}
