// 会話の中に描くグラフ（MCP Apps の graph-view）に渡すデータを組む。
//
// 3 種類を同じ形（GraphPayload）にそろえ、画面は 1 つで描く:
//   - flow      : ノート 1 件の手順の流れ（材料・道具 → 手順 → 生成物）。get_note_steps の mermaid と同じ投影
//                 （generateProvDocument → provDocToFlowGraph）。独自に手順の関係を推論しない
//   - lineage   : 来歴（trace_lineage と同じ traceLineage の結果）
//   - knowledge : 全体グラフ（アプリの全体グラフと同じ buildGlobalGraph）。フォルダの外は薄く描く
//
// 画面向けのデータは結果の _meta に載せる（モデルの文脈には入れない。app-tools.ts と同じ方針）。

import type { GraphiumDocument } from "../lib/document-types";
import { syncLocale } from "../i18n";
import { generateProvDocument } from "../features/prov-generator/generator";
import { pageToGeneratorInput } from "../features/prov-generator/page-input";
import { provDocToFlowGraph, type FlowGraphData } from "../features/network-graph/activity-graph-adapter";
import { buildGlobalGraph, type NoteGraphData } from "../features/network-graph/graph-builder";
import { readFeatureFlags } from "./feature-flags";
import { kindOf, type GraphKind } from "../features/network-graph/graph-kind";
import { collectFolderScopeIds, normalizeFolderScope } from "../features/note-context/folder-scope";
import type { MediaIndex } from "../features/asset-browser/media-index";
import type { LineageResult } from "./lineage";
import { describeSource, isExternalSourceId } from "./sources";
import { allEntries } from "./search";
import { excludedSets, TrustFileUnreadableError } from "./trust";
import { hiddenRefs, readNoteForOutput, withoutHiddenEntryRefs } from "./trashed-links";
import { appDataDir, readNote, readNoteIndex, resolveGraphiumRoot } from "./vault";
import type { GraphiumIndex } from "../features/navigation/index-file";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** 結果の structuredContent に「何を描くか」の参照を載せるキー（画面はこれを graph_payload に渡す） */
export const GRAPH_REF_KEY = "graphiumGraph";

/** 何を描くか（道具の名前と引数）。どの MCP プロセスでも vault から同じ図を組み直せる */
export type GraphRef =
  | { tool: "show_steps"; noteId: string }
  | { tool: "show_lineage"; noteId: string; direction?: "upstream" | "downstream" | "both"; depth?: number }
  | { tool: "show_knowledge_graph"; folder?: string; noteId?: undefined; direction?: undefined; depth?: undefined };

export type GraphNodeKind =
  // flow
  | "step"
  | "material"
  | "tool"
  | "output"
  | "entity"
  // lineage / knowledge
  | "note"
  | "claim"
  | "topic"
  | "answer"
  | "atom"
  | "summary"
  | "source";

export type GraphNode = {
  id: string;
  label: string;
  kind: GraphNodeKind;
  /** 手順の条件など、ラベルの下に小さく出す 1 行 */
  sub?: string;
  /** 起点（来歴の始まり・手順ノートそのもの）。枠を太くする */
  focus?: boolean;
  /** フォルダの範囲の外（薄く描く） */
  out?: boolean;
  /** 来歴の段（上流は負、下流は正、起点 0）。来歴の配置に使う */
  rank?: number;
  /** アプリの全体グラフの種類（knowledge / lineage）。色・形・大きさをアプリと同じ関数で決めるのに使う */
  graphKind?: GraphKind;
};

export type GraphEdgeKind = "used" | "generates" | "order" | "derived" | "reference" | "prov" | "knowledge" | "connection";

export type GraphEdge = {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
};

export type GraphPayload = {
  mode: "flow" | "lineage" | "knowledge";
  title: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** 描いたノードの数と、上限で切る前の数（切ったときだけ） */
  truncated?: { shown: number; total: number };
  /** knowledge: 範囲にしたフォルダ */
  folder?: string;
  /** knowledge: 画面が graph_activity で触れたものを光らせるか */
  live?: boolean;
};

// ── flow ─────────────────────────────────────────────────────

/** 描く手順の上限（get_note_steps の mermaid と同じ）。超えた分は描かない */
export const MAX_FLOW_STEPS_VIEW = 80;

function flowOf(doc: GraphiumDocument): FlowGraphData {
  const page = doc.pages?.[0];
  if (!page) return { steps: [], entities: [], edges: [] };
  syncLocale("ja");
  try {
    return provDocToFlowGraph(generateProvDocument(pageToGeneratorInput(page)));
  } catch {
    return { steps: [], entities: [], edges: [] };
  }
}

/** 条件を「キー: 値」で短く 1 行にする */
function paramsLine(params: { key?: string | null; value?: string }[] | undefined, max = 3): string | undefined {
  if (!params || params.length === 0) return undefined;
  const parts = params.slice(0, max).map((p) => (p.key ? `${p.key}: ${p.value ?? ""}` : (p.value ?? ""))).filter(Boolean);
  if (parts.length === 0) return undefined;
  return parts.join(" · ") + (params.length > max ? " …" : "");
}

export function buildFlowPayload(doc: GraphiumDocument): GraphPayload | null {
  const flow = flowOf(doc);
  if (flow.steps.length === 0) return null;
  const steps = flow.steps.slice(0, MAX_FLOW_STEPS_VIEW);
  const stepIds = new Set(steps.map((s) => s.id));
  const nodes: GraphNode[] = steps.map((s) => ({
    id: s.id,
    label: s.name,
    kind: "step",
    ...(paramsLine(s.params as never) ? { sub: paramsLine(s.params as never) } : {}),
  }));
  const entityKind = (k: string): GraphNodeKind =>
    k === "material" || k === "tool" || k === "output" ? k : "entity";
  const entityIds = new Set<string>();
  for (const e of flow.entities) {
    entityIds.add(e.id);
    nodes.push({
      id: e.id,
      label: e.label,
      kind: entityKind(e.kind),
      ...(paramsLine(e.attrs as never) ? { sub: paramsLine(e.attrs as never) } : {}),
    });
  }
  const known = new Set([...stepIds, ...entityIds]);
  const edges: GraphEdge[] = [];
  for (const e of flow.edges) {
    if (!known.has(e.source) || !known.has(e.target)) continue;
    const kind: GraphEdgeKind = e.kind === "used" ? "used" : e.kind === "generates" ? "generates" : e.kind === "orderOnly" ? "order" : "derived";
    edges.push({ id: e.id, source: e.source, target: e.target, kind });
  }
  // 手順に 1 本も線がつながらない実体（手順の上限で切った側だけにいたもの）は落とす
  const touched = new Set(edges.flatMap((e) => [e.source, e.target]));
  const kept = nodes.filter((n) => n.kind === "step" || touched.has(n.id));
  return {
    mode: "flow",
    title: doc.title ?? "",
    nodes: kept,
    edges,
    ...(flow.steps.length > steps.length ? { truncated: { shown: steps.length, total: flow.steps.length } } : {}),
  };
}

// ── lineage ──────────────────────────────────────────────────

/** 来歴・全体グラフのノードの種類 → アプリの全体グラフの種類 */
export function graphKindOf(kind: GraphNodeKind): GraphKind {
  if (kind === "source") return "external";
  if (kind === "claim" || kind === "topic" || kind === "answer" || kind === "atom" || kind === "summary") return kind;
  return "note";
}

/**
 * 来歴の図を組む。root は vault の場所（テストは一時 vault を渡す。既定の vault を引かないように）。
 * 索引は 1 回だけ引いて表にする（ノードごとに索引を探し直さない）
 */
export function buildLineagePayload(result: LineageResult, startTitle: string, root = resolveGraphiumRoot()): GraphPayload {
  const entries = new Map(allEntries(root).map((e) => [e.noteId, e]));
  const kindOfNoteId = (id: string): GraphNodeKind => {
    if (isExternalSourceId(id)) return "source";
    const k = entries.get(id)?.wikiKind;
    if (k === "claim" || k === "topic" || k === "answer" || k === "atom" || k === "summary") return k;
    return "note";
  };
  const labelOf = (id: string, fallback?: string): string => {
    if (isExternalSourceId(id)) return describeSource(id, root).title;
    return fallback || entries.get(id)?.title || id;
  };
  const nodes = new Map<string, GraphNode>();
  const startKind = kindOfNoteId(result.noteId);
  nodes.set(result.noteId, { id: result.noteId, label: startTitle, kind: startKind, graphKind: graphKindOf(startKind), focus: true, rank: 0 });
  const edges = new Map<string, GraphEdge>();
  const add = (list: LineageResult["upstream"], sign: -1 | 1 | 0) => {
    for (const n of list) {
      if (!nodes.has(n.noteId)) {
        const kind = kindOfNoteId(n.noteId);
        nodes.set(n.noteId, {
          id: n.noteId,
          label: labelOf(n.noteId, n.title),
          kind,
          graphKind: graphKindOf(kind),
          rank: sign === 0 ? 0 : sign * n.depth,
        });
      }
      const from = n.fromId ?? result.noteId;
      // 線は「元 → 派生」の向きにそろえる（上流をたどったときは相手が元）
      const [source, target] = sign < 0 ? [n.noteId, from] : [from, n.noteId];
      const layer = n.via?.layer ?? "prov";
      const kind: GraphEdgeKind = layer === "knowledge" ? "knowledge" : layer === "connection" ? "connection" : "prov";
      const id = `${source}->${target}`;
      if (!edges.has(id)) edges.set(id, { id, source, target, kind });
    }
  };
  add(result.upstream, -1);
  add(result.downstream, 1);
  add(result.connections, 0);
  return { mode: "lineage", title: startTitle, nodes: [...nodes.values()], edges: [...edges.values()] };
}

// ── knowledge ───────────────────────────────────────────────


function readMediaIndexRaw(root: string): MediaIndex | null {
  const path = join(appDataDir(root), "media-index.json");
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as MediaIndex;
    if (!raw || !Array.isArray(raw.media)) return null;
    // 「参照しない」の素材は全体グラフの点にしない
    const excluded = excludedSets(root).mediaIds;
    return excluded.size === 0 ? raw : { ...raw, media: raw.media.filter((m) => !excluded.has(m.fileId)) };
  } catch (e) {
    // 印のファイルが壊れているときは、握りつぶさず道具のエラーにする
    if (e instanceof TrustFileUnreadableError) throw e;
    return null;
  }
}

/**
 * 全体グラフ（会話の中の全体グラフの画面に渡す）。アプリの全体グラフと同じ buildGlobalGraph の結果を
 * そのまま渡し、画面はアプリの GlobalGraphView で描く（島の配置・印・光り方はアプリの部品のもの）。
 * scopeIds はフォルダの範囲（アプリのチャットの横と同じ collectFolderScopeIds）。null なら全体
 */
export type KnowledgeAppPayload = {
  mode: "knowledge-app";
  data: NoteGraphData;
  scopeIds: string[] | null;
  insightsEnabled: boolean;
};

/**
 * 知見 → トピックの参照線に使う topicIds の写し（アプリの note-app.tsx の claimTopicMetas と同じ形）。
 * 索引には topicIds が無いので、アプリは wikiMetas から作る。MCP は知見（wikiKind === "claim"）の
 * ファイルだけを読んで作る（全ナレッジは読まない）。読めないファイルは飛ばす。
 */
export function readClaimTopicMetas(
  index: GraphiumIndex,
  root: string,
): Map<string, { kind: "claim"; topicIds: string[] }> {
  const map = new Map<string, { kind: "claim"; topicIds: string[] }>();
  const hidden = hiddenRefs(root);
  for (const e of index.notes) {
    if (e.wikiKind !== "claim" || e.deletedAt || e.archivedAt) continue;
    let topicIds: unknown;
    try {
      topicIds = readNote(e.noteId, root)?.wikiMeta?.topicIds;
    } catch {
      continue;
    }
    if (!Array.isArray(topicIds)) continue;
    const ids = topicIds.filter((t): t is string => typeof t === "string" && !hidden.ref(t));
    if (ids.length) map.set(e.noteId, { kind: "claim", topicIds: ids });
  }
  return map;
}

export function buildKnowledgeAppPayload(
  options: { folder?: string } = {},
  root = resolveGraphiumRoot(),
): KnowledgeAppPayload | null {
  const index = readNoteIndex(root);
  if (!index) return null;
  syncLocale("ja");
  // standIns / standInByTitle（チャットの横のグラフ用の Map）は JSON に載らないので渡さない
  // 知見を使わない設定なら、アプリの全体グラフと同じく知見を点にしない（読めないときは見せる）
  const flags = readFeatureFlags(root);
  const hiddenKinds = flags.ok && !flags.flags.claims ? new Set(["claim"]) : null;
  // ゴミ箱と「参照しない」は点にも線の先にもしない（題・ファイル名・ID が点の名前になる）
  const hidden = hiddenRefs(root);
  const shown = { ...index, notes: withoutHiddenEntryRefs(index.notes, root, hidden) };
  const media = readMediaIndexRaw(root);
  const shownMedia = media && { ...media, media: media.media.filter((m) => !hidden.media(m.fileId)) };
  const { nodes, edges } = buildGlobalGraph(shown, shownMedia, readClaimTopicMetas(shown, root), hiddenKinds);
  const data = { nodes, edges };
  const folder = normalizeFolderScope(options.folder);
  const scope = folder ? collectFolderScopeIds(allEntries(root), folder) : null;
  return {
    mode: "knowledge-app",
    data,
    scopeIds: scope ? [...scope] : null,
    // 洞察を使わない設定なら、アプリの全体グラフと同じく洞察を隠す（読めないときは見せる）
    insightsEnabled: flags.ok ? flags.flags.insights : true,
  };
}
