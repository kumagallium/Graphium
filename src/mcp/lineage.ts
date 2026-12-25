// ノート間の来歴（MCP 用の包み）。本体は features/prov-graph/lineage.ts。
// vault のファイルを読む reader を作って本体に渡すだけ。意味論の説明は本体の冒頭を参照。

import type { NoteIndexEntry } from "../features/navigation/index-file";
import type { ProvGraphReader } from "../features/prov-graph/reader";
import * as core from "../features/prov-graph/lineage";
import type { GraphiumDocument } from "../lib/document-types";
import { allEntries } from "./search";
import { describeSource } from "./sources";
import { hiddenRefs, withoutHiddenRefs } from "./trashed-links";
import { isNoteTrashed, readNote, resolveGraphiumRoot } from "./vault";

export type { LineageEdge, LineageLayer, LineageNode, LineageResult } from "../features/prov-graph/lineage";

/**
 * vault を読む reader。返す本体と索引の行は、ゴミ箱と「参照しない」の相手を指す欄を落とした写しにする
 *（線を集める前に落とすので、題・手順名・ID が上流・下流・つながりのどこにも出ない）。
 * 読んだものは持ち回るので、呼び出しのたびに作り直す
 */
export function vaultReader(root = resolveGraphiumRoot()): ProvGraphReader {
  const hidden = hiddenRefs(root);
  const docs = new Map<string, GraphiumDocument | null>();
  let entries: NoteIndexEntry[] | null = null;

  const visibleEntries = (): NoteIndexEntry[] => {
    const all = allEntries(root);
    const ids = new Set(all.filter((e) => !isNoteTrashed(e.noteId, root)).map((e) => e.noteId));
    const gone = (id: string) => !ids.has(id) && hidden.ref(id);
    return all
      .filter((e) => ids.has(e.noteId))
      .map((e) => ({
        ...e,
        outgoingLinks: (e.outgoingLinks ?? []).filter((l) => !gone(l.targetNoteId)),
        ...(e.derivedFromNoteId && gone(e.derivedFromNoteId) ? { derivedFromNoteId: undefined } : {}),
      }));
  };

  return {
    entries: () => (entries ??= visibleEntries()),
    readNote: (id) => {
      let doc = docs.get(id);
      if (doc === undefined) {
        const raw = readNote(id, root);
        doc = raw ? withoutHiddenRefs(raw, root, hidden) : null;
        docs.set(id, doc);
      }
      return doc;
    },
    sourceTitle: (id, titles) => describeSource(id, root, titles).title,
  };
}

/** ゴミ箱と「参照しない」は、つながりの先としても出さない（ID も題も） */
const live = <T extends { noteId: string }>(list: T[], root: string): T[] => {
  const hidden = hiddenRefs(root);
  return list.filter((n) => !hidden.ref(n.noteId));
};

/** 起点がゴミ箱か「参照しない」か。道具は「見つからない」と答える */
export const isHiddenOrigin = (id: string, root = resolveGraphiumRoot()): boolean => hiddenRefs(root).ref(id);

export const upstreamOf = (noteId: string, root = resolveGraphiumRoot()) =>
  live(core.upstreamOf(noteId, vaultReader(root)), root);
export const downstreamOf = (noteId: string, root = resolveGraphiumRoot()) =>
  live(core.downstreamOf(noteId, vaultReader(root)), root);
export const connectionsOf = (noteId: string, root = resolveGraphiumRoot()) =>
  live(core.connectionsOf(noteId, vaultReader(root)), root);
export const upstreamKnowledgeOf = (noteId: string, root = resolveGraphiumRoot()) =>
  live(core.upstreamKnowledgeOf(noteId, vaultReader(root)), root);
export const downstreamKnowledgeOf = (noteId: string, root = resolveGraphiumRoot()) =>
  live(core.downstreamKnowledgeOf(noteId, vaultReader(root)), root);

export function traceLineage(
  noteId: string,
  options: { direction?: "upstream" | "downstream" | "both"; depth?: number } = {},
  root = resolveGraphiumRoot(),
): core.LineageResult {
  const result = core.traceLineage(noteId, options, vaultReader(root));
  return {
    ...result,
    upstream: live(result.upstream, root),
    downstream: live(result.downstream, root),
    connections: live(result.connections, root),
  };
}
