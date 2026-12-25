// ステップの一覧を「流れ」ごとにまとめる。
//
// 1 つの流れは複数のノートにまたがる（続きを別のノートに書く・計画の行からノートを作る・
// 別ノートのアウトプットを受け取る）。ノートごとに並べるとそのつながりが見えないので、
// 続きを元の下に置いた木にする。索引にある情報だけで決め、ノートの中身は読まない。
//
// 親の決め方（1 つのノートに親は 1 つ。だから必ず木になる）:
//   1. 派生元（derivedFromNoteId）を上へたどり、最初に当たるステップのあるノートか計画ノート
//   2. 1 が無いか計画ノートのとき、受け取っている元のノートが 1 つだけなら、そのノート
// ステップの無いふつうのノートは束ねる役にしない（研究テーマのまとめノートから作った
// 無関係なノートが、1 つの流れに見えてしまうため）。コピーして作ったノートも続きではない。

import { isPlanNote } from "../note-context/reserved-folders";
import type { GraphiumIndex } from "../navigation/index-file";
import type { ProcessIndexEntry } from "./process-index";

export type LineageNode = {
  noteId: string;
  title: string;
  /** ステップのあるノートの索引。計画ノートで、ステップが無いときは null */
  process: ProcessIndexEntry | null;
  children: LineageNode[];
};

export type LineageGroup = {
  root: LineageNode;
  /** この流れのうち、ステップのあるノートの数 */
  noteCount: number;
  stepCount: number;
  /** いちばん新しい更新日時（ISO） */
  modifiedAt: string;
};

export function buildStepLineage(
  processes: readonly ProcessIndexEntry[],
  noteIndex: GraphiumIndex | null,
): LineageGroup[] {
  const processOf = new Map(processes.map((p) => [p.noteId, p]));
  const noteOf = new Map((noteIndex?.notes ?? []).filter((n) => !n.deletedAt).map((n) => [n.noteId, n]));
  const isPlan = (id: string) => isPlanNote(noteOf.get(id));

  const parentOf = new Map<string, string>();
  const derivedParent = (id: string): string | null => {
    const seen = new Set([id]);
    let current = id;
    for (;;) {
      // コピーは続きではない（元の下に置かず、独立した流れとして出す）
      const up = processOf.get(current)?.forkedFrom ? undefined : noteOf.get(current)?.derivedFromNoteId;
      if (!up || seen.has(up)) return null;
      if (processOf.has(up) || isPlan(up)) return up;
      seen.add(up);
      current = up;
    }
  };
  const receivedParent = (p: ProcessIndexEntry): string | null => {
    const sources = new Set<string>();
    for (const link of p.crossNoteLinks ?? []) {
      if (link.type === "informed_by" && link.targetNoteId && link.targetNoteId !== p.noteId) {
        sources.add(link.targetNoteId);
      }
    }
    if (sources.size !== 1) return null;
    const [only] = sources;
    return processOf.has(only) ? only : null;
  };
  /** id の親を parent にすると輪になるか */
  const wouldLoop = (id: string, parent: string): boolean => {
    for (let at: string | undefined = parent; at; at = parentOf.get(at)) if (at === id) return true;
    return false;
  };
  const attach = (id: string, parent: string | null) => {
    if (parent && !wouldLoop(id, parent)) parentOf.set(id, parent);
  };

  for (const p of processes) attach(p.noteId, derivedParent(p.noteId));
  // 計画ノート自身も、別の計画から作られていれば（計画の計画）その下に置く
  for (const plan of [...new Set(parentOf.values())]) {
    for (let at: string | null = plan; at && !processOf.has(at) && !parentOf.has(at); ) {
      const up = derivedParent(at);
      attach(at, up);
      at = up;
    }
  }
  for (const p of processes) {
    const parent = parentOf.get(p.noteId);
    if (parent && !isPlan(parent)) continue;
    const received = receivedParent(p);
    if (received && received !== parent && !wouldLoop(p.noteId, received)) parentOf.set(p.noteId, received);
  }

  const nodes = new Map<string, LineageNode>();
  const nodeFor = (id: string): LineageNode => {
    let node = nodes.get(id);
    if (!node) {
      const process = processOf.get(id) ?? null;
      node = { noteId: id, title: process?.title ?? noteOf.get(id)?.title ?? "", process, children: [] };
      nodes.set(id, node);
    }
    return node;
  };
  for (const p of processes) nodeFor(p.noteId);
  for (const [id, parent] of parentOf) nodeFor(parent).children.push(nodeFor(id));

  // 続きは作った順（索引に無ければ更新順）。書き直しても並びが動かない
  const order = (n: LineageNode) => noteOf.get(n.noteId)?.createdAt ?? n.process?.sourceModifiedAt ?? "";
  for (const node of nodes.values()) node.children.sort((a, b) => order(a).localeCompare(order(b)));

  // 受け取りで付け替えた結果、下に何も無くなった計画ノートは出さない
  return [...nodes.values()]
    .filter((node) => !parentOf.has(node.noteId) && (node.process || node.children.length > 0))
    .map((root) => {
      const members = flattenLineage(root).flatMap(({ node }) => (node.process ? [node.process] : []));
      return {
        root,
        noteCount: members.length,
        stepCount: members.reduce((sum, p) => sum + p.summary.stepCount, 0),
        modifiedAt: members.reduce((max, p) => (p.sourceModifiedAt > max ? p.sourceModifiedAt : max), ""),
      };
    });
}

/** 木を上から順に並べる。depth は字下げの段。続きが何千枚も 1 列に並んでも落ちないよう、再帰しない */
export function flattenLineage(root: LineageNode): { node: LineageNode; depth: number }[] {
  const rows: { node: LineageNode; depth: number }[] = [];
  const rest = [{ node: root, depth: 0 }];
  for (let row = rest.pop(); row; row = rest.pop()) {
    rows.push(row);
    const { node, depth } = row;
    for (let i = node.children.length - 1; i >= 0; i--) rest.push({ node: node.children[i], depth: depth + 1 });
  }
  return rows;
}
