// 固定値: 8 近傍グラフ・全体グラフ（network-graph/graph-builder.ts）
//
// 本番の呼び出し元:
//   - 近傍グラフ buildNoteGraph: use-file-manager.ts:868 / :887。collectGraphSources が作る
//     files（ゴミ箱を除いたノートとナレッジ）・docs（素の id → 移行済みの文書）・素材の索引を渡す
//   - 全体グラフ buildGlobalGraph（アプリ）: note-app.tsx:11610。fm.noteIndex（ゴミ箱・アーカイブを除いた索引）・
//     素材の索引・claimTopicMetas（知見の topicIds の写し。wikiMetas から作る）を渡し、結果に
//     applyMemoTitles（:11623。メモの題を本文の先頭 1 行にする）を通す
//   - 近傍グラフのメモ: note-app.tsx:2242（NoteGraphTabPanel）。buildNoteGraph の結果に
//     buildMemoQuoteGraph（引用ブロック・メモの付け先）→ mergeMemoQuoteGraph → applyMemoTitles を通す
//   - 全体グラフ buildGlobalGraph（MCP）: mcp/graph-views.ts:273 の buildKnowledgeAppPayload。
//     一時フォルダの索引・素材の索引・readClaimTopicMetas（知見のファイルを読む）を渡す
// 近傍グラフはアプリだけ（MCP は組まない）。

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildGlobalGraph, buildNoteGraph, limitGraphHops } from "../../../features/network-graph/graph-builder";
import { collectQuoteBlockIds } from "../../../features/memo-quote/memo-quote";
import {
  applyMemoTitles,
  assetFileIdOfNode,
  buildMemoQuoteGraph,
  mergeMemoQuoteGraph,
} from "../../../features/memo-quote/memo-quote-graph";
import { t } from "../../../i18n";
import { buildKnowledgeAppPayload } from "../../../mcp/graph-views";
import type { GraphiumDocument } from "../../../lib/document-types";
import { buildCorpus, fileOf } from "../corpus";
import { capture, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";
import { openVault, type Vault } from "./vault";

useFixedClock();
const corpus = buildCorpus();
let vault: Vault;
beforeAll(async () => {
  vault = await openVault(corpus);
});
afterAll(async () => {
  await vault.close();
});

const trashed = new Set(corpus.noteIndex.notes.filter((n) => n.deletedAt).map((n) => n.noteId));
const visible = corpus.migrated.filter((c) => !trashed.has(c.id));
const files = visible.map((c) => fileOf(c.id, c.doc));
const docs = new Map<string, GraphiumDocument>(visible.map((c) => [c.id, c.doc]));

/** note-app.tsx:11593 の claimTopicMetas の写し（知見のうち topicIds があるもの） */
function claimTopicMetas() {
  const map = new Map<string, { kind: "claim"; topicIds: string[] }>();
  for (const c of corpus.migrated) {
    const wm = c.doc.wikiMeta;
    if (wm?.kind !== "claim" || !wm.topicIds?.length) continue;
    map.set(c.id, { kind: "claim", topicIds: wm.topicIds });
  }
  return map;
}

describe("固定値: 近傍グラフ（アプリ）", () => {
  it.each(corpus.migrated.map((c) => [c.id] as const))("%s", async (id) => {
    const doc = corpus.migrated.find((x) => x.id === id)!.doc;
    // note-app.tsx:2205-2242 の NoteGraphTabPanel（共有由来のノードは足さない = 共有ライブラリが空の場合）
    const memoGraph = () => {
      const shaped = buildNoteGraph(id, files, docs, corpus.mediaIndex);
      const currentId = shaped.nodes.find((n) => n.isCurrent)?.id;
      if (!currentId) return shaped;
      const page = doc.pages?.[0];
      const quotes = new Map(Object.entries(page?.memoQuotes ?? {}));
      const assetNodes = [];
      for (const n of shaped.nodes) {
        const fid = assetFileIdOfNode(n.id);
        if (!fid) continue;
        const entry = corpus.mediaIndex.media.find((m) => m.fileId === fid);
        if (entry) assetNodes.push({ nodeId: n.id, entry });
      }
      const extra = buildMemoQuoteGraph(
        {
          memoQuotes: quotes,
          liveBlockIds: collectQuoteBlockIds(page?.blocks ?? []),
          captureIndex: corpus.captureIndex,
          noteFileId: id,
          assetNodes,
          groupLabel: (count) => t("graph.memoGroup", { count: String(count) }),
        },
        currentId,
      );
      return applyMemoTitles(mergeMemoQuoteGraph(shaped, extra), corpus.captureIndex);
    };
    await expectGolden("graph-builder", id, {
      noteGraph: capture(() => buildNoteGraph(id, files, docs, corpus.mediaIndex)),
      noteGraphWithMemos: capture(memoGraph),
      oneHop: capture(() => limitGraphHops(buildNoteGraph(id, files, docs, corpus.mediaIndex), 1)),
    });
  });
});

describe("固定値: 全体グラフ", () => {
  it("アプリ: buildGlobalGraph(索引, 素材の索引, claimTopicMetas)", async () => {
    const base = buildGlobalGraph(corpus.visibleNoteIndex, corpus.mediaIndex, claimTopicMetas());
    await expectGolden("graph-builder", "_global-app", { base, withMemoTitles: applyMemoTitles(base, corpus.captureIndex) });
  });

  it("MCP: buildKnowledgeAppPayload（フォルダの絞りなし・計画フォルダで絞る）", async () => {
    const all = buildKnowledgeAppPayload({}, vault.root);
    const scoped = buildKnowledgeAppPayload({ folder: "計画" }, vault.root);
    expect(all).not.toBeNull();
    await expectGolden("graph-builder", "_global-mcp", { all, scoped }, { [vault.root]: "<root>" });
  });
});

registerGoldenFileCheck(["graph-builder"]);
