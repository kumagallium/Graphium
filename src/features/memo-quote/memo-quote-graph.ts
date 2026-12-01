// 近傍グラフ（右パネル「グラフ」→「近傍」）に、このノートが引用しているメモを足す純関数。
//
// ノードは既存の `memo:<captureId>`（external: "memo"、🗒️、クリックでメモのピーク）を使い、
// 線は `memo:<id>` → いまのノート（used）。note-shared-graph.ts と同じく、buildNoteGraph の結果へ
// 呼び出し側（NoteGraphTabPanel）が合成する。rebuildGraph の依存に captureIndex を入れずに済み、
// メモが増減しても即反映される。全体グラフ（buildGlobalGraph）は触らない。
//
// 入力は「いまのノートの memoQuotes（本文が正）」と captureIndex。
// - 本文にブロックが無い紐づけは出さない
// - ゴミ箱・完全削除のメモは出さない（アーカイブしたメモは参照が残るので出す）
// - 題はメモ本文の先頭 1 行を 40 字（buildMemoPeekEntry と同じ規則）

import type { MemoQuoteRef } from "../../lib/document-types";
import type { NoteEdge, NoteGraphData, NoteNode } from "../network-graph/graph-builder";
import type { CaptureEntry, CaptureIndex } from "../mobile-capture/capture-store";
import { buildMemoPeekEntry, type MediaIndexEntry } from "../asset-browser/media-index";
import { filterMemosByNote } from "../asset-browser/NoteMemosSection";
import { filterMemosByAsset } from "../asset-browser/AssetMemosSection";
import { findQuoteMemo, liveMemoQuoteEntries } from "./memo-quote";

export type MemoQuoteGraphInput = {
  /** いまのノートの紐づけ（blockId → 値） */
  memoQuotes: Record<string, MemoQuoteRef> | Map<string, MemoQuoteRef> | undefined | null;
  /** 本文にあるブロックの ID（無いブロックの紐づけを除くため） */
  liveBlockIds: ReadonlySet<string>;
  captureIndex: CaptureIndex | null | undefined;
  /** このノートの fileId。指定すると、ノート・ブロック・つながりに付けたメモを細く薄い実線で足す */
  noteFileId?: string | null;
  /** ノートに出ている素材ノード（ID と、MediaIndex の entry）。付いたメモを細く薄い実線で足す */
  assetNodes?: readonly { nodeId: string; entry: MediaIndexEntry }[];
  /** 付いたメモ（付けた分）がこの件数を超えたら 1 ノードにまとめる。既定 5 */
  groupThreshold?: number;
  /** まとめノードの題（i18n は呼び出し側）。未指定なら "Memos <n>" */
  groupLabel?: (count: number) => string;
};

/** 付いたメモ（細く薄い実線）をまとめるしきい値の既定 */
export const MEMO_GROUP_THRESHOLD = 5;

/** まとめノードの ID（`memos:<相手のノード ID>`） */
export function memoGroupNodeId(targetNodeId: string): string {
  return `memos:${targetNodeId}`;
}

/** 素材ノードの ID から MediaIndex の fileId を取る。素材でなければ null */
export function assetFileIdOfNode(nodeId: string): string | null {
  if (nodeId.startsWith("url:")) return nodeId; // URL 素材の fileId は "url:<生URL>"
  for (const p of ["media:", "pdf:", "document:", "conversation:", "data:"]) {
    if (nodeId.startsWith(p)) return nodeId.slice(p.length) || null;
  }
  return null;
}

/** メモのノード ID（graph-builder の既存規約 `memo:<captureId>`） */
export function memoNodeId(captureId: string): string {
  return `memo:${captureId}`;
}

/** 同じメモを複数のブロックで引用していても 1 ノードにまとめる。引用の新しい順は問わない */
export function buildMemoQuoteGraph(
  input: MemoQuoteGraphInput,
  noteNodeId: string,
): NoteGraphData {
  const nodes: NoteNode[] = [];
  const edges: NoteEdge[] = [];
  const seen = new Set<string>();
  const edgeKeys = new Set<string>();
  const addEdge = (source: string, target: string, weak: boolean) => {
    const key = `${source}\u0000${target}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push(weak ? { source, target, relation: "used", weak: true } : { source, target, relation: "used" });
  };
  const nodeIds = new Set<string>();
  const addMemoNode = (memo: CaptureEntry): string => {
    const id = memoNodeId(memo.id);
    if (!nodeIds.has(id)) {
      nodeIds.add(id);
      nodes.push({
        id,
        title: buildMemoPeekEntry(memo).name,
        isCurrent: false,
        hop: 1,
        external: "memo",
      });
    }
    return id;
  };
  for (const [, ref] of liveMemoQuoteEntries(input.memoQuotes, input.liveBlockIds)) {
    if (seen.has(ref.captureId)) continue;
    const memo = findQuoteMemo(input.captureIndex, ref.captureId);
    if (!memo || memo.deletedAt) continue;
    seen.add(ref.captureId);
    const id = addMemoNode(memo);
    addEdge(id, noteNodeId, false);
  }

  // 付いたメモ（注釈。細く薄い実線）。相手ごとに集め、多ければ 1 ノードにまとめる
  const targets: { nodeId: string; memos: CaptureEntry[] }[] = [];
  if (input.noteFileId) {
    // 引用済みのメモはノートへ実線がある。同じ相手へ付けたメモの線は重ねない
    targets.push({
      nodeId: noteNodeId,
      memos: filterMemosByNote(input.captureIndex, input.noteFileId).filter((m) => !seen.has(m.id)),
    });
  }
  const seenAssets = new Set<string>();
  for (const a of input.assetNodes ?? []) {
    if (seenAssets.has(a.nodeId)) continue;
    seenAssets.add(a.nodeId);
    targets.push({ nodeId: a.nodeId, memos: filterMemosByAsset(input.captureIndex, a.entry) });
  }
  const threshold = input.groupThreshold ?? MEMO_GROUP_THRESHOLD;
  for (const t of targets) {
    if (t.memos.length === 0) continue;
    if (t.memos.length > threshold) {
      const gid = memoGroupNodeId(t.nodeId);
      nodes.push({
        id: gid,
        title: input.groupLabel ? input.groupLabel(t.memos.length) : `Memos ${t.memos.length}`,
        isCurrent: false,
        hop: 1,
        external: "memo",
      });
      addEdge(gid, t.nodeId, true);
      continue;
    }
    for (const m of t.memos) addEdge(addMemoNode(m), t.nodeId, true);
  }
  return { nodes, edges };
}

/**
 * buildNoteGraph の結果へメモの引用を足す。
 * - 既に同じ `memo:<id>` のノードがあれば（ナレッジ化の派生元など）増やさない。固定の仮の題
 *   "Memo" だけは実際の題に置き換える
 * - 同じ 2 点の線が既にあれば（グラフは向きを畳んで 1 本にする）足さない
 * - 足すものが無ければ data をそのまま返す（参照が変わらない）
 */
export function mergeMemoQuoteGraph(
  data: NoteGraphData,
  extra: NoteGraphData,
): NoteGraphData {
  if (extra.nodes.length === 0) return data;
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const addNodes: NoteNode[] = [];
  const retitle = new Map<string, string>();
  for (const node of extra.nodes) {
    const existing = byId.get(node.id);
    if (!existing) addNodes.push(node);
    else if (existing.title === "Memo" && node.title !== "Memo") retitle.set(node.id, node.title);
  }
  const pairKey = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
  const existingPairs = new Set(data.edges.map((e) => pairKey(e.source, e.target)));
  const addEdges = extra.edges.filter((e) => !existingPairs.has(pairKey(e.source, e.target)));
  if (addNodes.length === 0 && addEdges.length === 0 && retitle.size === 0) return data;
  return {
    nodes: [
      ...data.nodes.map((n) => (retitle.has(n.id) ? { ...n, title: retitle.get(n.id)! } : n)),
      ...addNodes,
    ],
    edges: [...data.edges, ...addEdges],
  };
}

/**
 * グラフのメモのノード（`memo:<captureId>`）の題を、メモ本文の先頭 1 行にする。
 *
 * graph-builder は索引しか持たず、メモの題を固定の "Memo" で組む。そのままだと
 * どのメモか見分けられないので、captureIndex を持つ呼び出し側（全体グラフ・近傍グラフ）が
 * この関数で差し替える。題の規則は buildMemoPeekEntry と同じ（先頭 1 行を 40 字）。
 * 見つからないメモ（完全削除）・本文が空のメモは "Memo" のまま。
 * 差し替えが無ければ同じ data を返す（グラフの組み直しを起こさない）。
 */
export function applyMemoTitles(
  data: NoteGraphData,
  captureIndex: CaptureIndex | null | undefined,
): NoteGraphData {
  const captures = captureIndex?.captures;
  if (!captures || captures.length === 0) return data;
  let byId: Map<string, CaptureEntry> | null = null;
  let changed = false;
  const nodes = data.nodes.map((n) => {
    if (n.external !== "memo" || !n.id.startsWith("memo:")) return n;
    byId ??= new Map(captures.map((c) => [c.id, c]));
    const memo = byId.get(n.id.slice("memo:".length));
    if (!memo) return n;
    const title = buildMemoPeekEntry(memo).name;
    if (title === n.title) return n;
    changed = true;
    return { ...n, title };
  });
  return changed ? { ...data, nodes } : data;
}

/** グラフに出ているメモの題の署名。題が変わったときだけグラフを組み直すために使う */
export function memoTitleSignature(
  data: NoteGraphData,
  captureIndex: CaptureIndex | null | undefined,
): string {
  const captures = captureIndex?.captures;
  if (!captures || captures.length === 0) return "";
  const wanted = new Set<string>();
  for (const n of data.nodes) {
    if (n.external === "memo" && n.id.startsWith("memo:")) wanted.add(n.id.slice("memo:".length));
  }
  if (wanted.size === 0) return "";
  const parts: string[] = [];
  for (const c of captures) {
    if (wanted.has(c.id)) parts.push(`${c.id}\u0000${buildMemoPeekEntry(c).name}`);
  }
  return parts.sort().join("\u0001");
}
