// 一覧の索引（note-index）の中身を型どおりに整える。
// 索引を作るとき（buildIndexEntry）と、控えを読むとき（readIndexFile）の両方で通す。

import {
  arrayOf,
  literalTrue,
  nonEmptyStr,
  num,
  objectOf,
  oneOf,
  str,
  strArray,
  bool,
} from "../../lib/shape";
import {
  ATOM_RELATION_TYPE_VALUES,
  type AtomRelation,
  type AtomRelationType,
  type AtomType,
  type BackingEntry,
  type ClaimRole,
  type EpistemicStatus,
  type HypothesisStatus,
  type ModalQualifier,
  type SynthesisMode,
  type WikiKind,
} from "../../lib/document-types";
import { SOURCE_DATE_KINDS } from "../../lib/source-date";
import type { GraphiumIndex, NoteIndexEntry } from "./index-file";

type Item<K extends keyof NoteIndexEntry> = NonNullable<NoteIndexEntry[K]> extends (infer U)[] ? U : never;

// ── 列挙の値の一覧（Record なので、型と食い違うと型エラーになる） ──

const INLINE_LABELS: Record<Item<"inlineLabels">["label"], true> = {
  material: true,
  tool: true,
  attribute: true,
  output: true,
};
const SOURCES: Record<NonNullable<NoteIndexEntry["source"]>, true> = { human: true, ai: true, skill: true };
const WIKI_KINDS: Record<WikiKind, true> = {
  summary: true,
  claim: true,
  atom: true,
  synthesis: true,
  topic: true,
  answer: true,
};
const NOTE_KINDS: Record<NonNullable<NoteIndexEntry["kind"]>, true> = { plan: true, note: true };
const TEMPLATE_KINDS: Record<NonNullable<NoteIndexEntry["templateFrom"]>["kind"], true> = {
  official: true,
  user: true,
  shared: true,
};
const LAYERS: Record<Item<"outgoingLinks">["layer"], true> = { prov: true, knowledge: true };
const VIAS: Record<NonNullable<Item<"outgoingLinks">["via"]>, true> = { noteLink: true };
const SOURCE_DATE_KIND_TABLE = Object.fromEntries(SOURCE_DATE_KINDS.map((k) => [k, true])) as Record<
  (typeof SOURCE_DATE_KINDS)[number],
  true
>;
const CLAIM_ROLES: Record<ClaimRole, true> = {
  finding: true,
  decision: true,
  anomaly: true,
  question: true,
  setup: true,
  interpretation: true,
  issue: true,
};
const ATOM_TYPES: Record<AtomType, true> = {
  causal: true,
  correlational: true,
  mechanistic: true,
  conditional: true,
  definitional: true,
  methodological: true,
  observational: true,
  boundary: true,
};
const SYNTHESIS_MODES: Record<SynthesisMode, true> = {
  deductive: true,
  abductive: true,
  analogical: true,
  dialectic: true,
};
const HYPOTHESIS_STATUSES: Record<HypothesisStatus, true> = {
  speculative: true,
  tested: true,
  confirmed: true,
  refuted: true,
};
const EPISTEMIC_STATUSES: Record<EpistemicStatus, true> = {
  speculation: true,
  interpretation: true,
  observation: true,
  established: true,
};
const MODAL_QUALIFIERS: Record<ModalQualifier, true> = {
  necessarily: true,
  probably: true,
  possibly: true,
  rarely: true,
};
const ATOM_RELATION_TYPES = Object.fromEntries(ATOM_RELATION_TYPE_VALUES.map((k) => [k, true])) as Record<
  AtomRelationType,
  true
>;

// ── 入れ子の形 ──

// blockId が無い・文字列でないブロック（アプリの外で id 無しで書いたノート）は "" にする。
// 項目ごと捨てると、見出し・ステップ・チェックリストが索引から消える
const noBlockId = () => "";

const heading = objectOf<Item<"headings">>(
  { blockId: str, text: str, level: (v) => (v === 2 || v === 3 ? v : undefined) },
  { blockId: noBlockId, text: null, level: null },
);
const step = objectOf<Item<"steps">>({ blockId: str, text: str }, { blockId: noBlockId, text: null });
const checklistItem = objectOf<Item<"checklist">>(
  { blockId: str, text: str, checked: bool, links: strArray },
  { blockId: noBlockId, text: null, checked: () => false },
);
const label = objectOf<Item<"labels">>(
  { blockId: str, label: str, preview: str },
  { blockId: null, label: null, preview: () => "" },
);
const outgoingLink = objectOf<Item<"outgoingLinks">>(
  { targetNoteId: str, targetBlockId: str, layer: oneOf(LAYERS), via: oneOf(VIAS) },
  { targetNoteId: null, layer: null },
);
const inlineLabel = objectOf<Item<"inlineLabels">>(
  { blockId: str, label: oneOf(INLINE_LABELS), text: str, entityId: str },
  { blockId: null, label: null, text: null, entityId: null },
);
const calcValue = objectOf<Item<"calcValues">>(
  { blockId: str, name: str, label: str, entityId: str },
  { blockId: null, name: null, entityId: null },
);
const templateFrom = objectOf<NonNullable<NoteIndexEntry["templateFrom"]>>(
  { kind: oneOf(TEMPLATE_KINDS), id: str },
  { kind: null, id: null },
);
const backing = objectOf<BackingEntry>(
  { source: str, citation: str, url: str, internalClaimId: str },
  { source: null, citation: null },
);
const relatedAtom = objectOf<AtomRelation>(
  { atomId: str, relationType: oneOf(ATOM_RELATION_TYPES), citation: str },
  { atomId: null, relationType: null, citation: () => "" },
);

// ── 1 件と全体 ──

const entry = objectOf<NoteIndexEntry>(
  {
    noteId: nonEmptyStr,
    title: str,
    modifiedAt: str,
    fileModifiedAt: str,
    createdAt: str,
    editedAt: strArray,
    headings: arrayOf(heading),
    steps: arrayOf(step),
    checklist: arrayOf(checklistItem),
    labels: arrayOf(label),
    outgoingLinks: arrayOf(outgoingLink),
    derivedFromNoteId: str,
    templateFrom,
    hasRecording: literalTrue,
    source: oneOf(SOURCES),
    wikiKind: oneOf(WIKI_KINDS),
    author: str,
    model: str,
    derivedFromNotes: strArray,
    derivedFromClaims: strArray,
    inlineLabels: arrayOf(inlineLabel),
    calcValues: arrayOf(calcValue),
    deletedAt: str,
    archivedAt: str,
    importSourceHash: str,
    claimRole: arrayOf(oneOf(CLAIM_ROLES)),
    atomType: oneOf(ATOM_TYPES),
    synthesisMode: oneOf(SYNTHESIS_MODES),
    hypothesisStatus: oneOf(HYPOTHESIS_STATUSES),
    theme: str,
    noteContexts: strArray,
    kind: oneOf(NOTE_KINDS),
    sourceDate: str,
    sourceDateKind: oneOf(SOURCE_DATE_KIND_TABLE),
    sharedEntryId: str,
    epistemicStatus: oneOf(EPISTEMIC_STATUSES),
    rebuttalConditions: strArray,
    backing: arrayOf(backing),
    modalQualifier: oneOf(MODAL_QUALIFIERS),
    relatedAtoms: arrayOf(relatedAtom),
    ocrText: str,
    ocrAltText: str,
    annotationText: str,
  },
  {
    noteId: null,
    title: () => "",
    modifiedAt: () => "",
    createdAt: () => "",
    headings: () => [],
    labels: () => [],
    outgoingLinks: () => [],
  },
);

const index = objectOf<GraphiumIndex>(
  { version: num, updatedAt: str, notes: arrayOf(entry) },
  { version: () => 0, updatedAt: () => "", notes: () => [] },
);

/** 索引の 1 件を整える。noteId が空でない文字列でなければ null */
export function shapeIndexEntry(raw: unknown): NoteIndexEntry | null {
  return entry(raw) ?? null;
}

/** 索引の全体を整える。オブジェクトでなければ null */
export function shapeIndex(raw: unknown): GraphiumIndex | null {
  return index(raw) ?? null;
}
