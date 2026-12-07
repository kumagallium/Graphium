// 固定値: 7 来歴（チャットの道具・MCP。prov-graph/lineage.ts の export 全部）
//
// 読み口（ProvGraphReader）は呼び出し元ごとに違うので、2 通りを固定する:
//   - app: チャットの道具。note-app.tsx:15741 が setProvGraphData に渡す読み口を
//     appGraphReader（ai-assistant/prov-graph-tools.ts:76）に通したもの。entries は fm.noteIndex
//     （ゴミ箱・アーカイブを除いた索引。use-file-manager.ts:305）、本体は doc キャッシュ（移行済み。ナレッジは wiki:<id>）
//   - mcp: src/mcp/lineage.ts の vaultReader。一時フォルダの保存されたままのノートを読む
// 出力: upstreamOf / downstreamOf / connectionsOf / upstreamKnowledgeOf / downstreamKnowledgeOf と
//   traceLineage（direction: both・depth: 2 と 3）

import { afterAll, beforeAll, describe, it } from "vitest";
import { appGraphReader } from "../../../features/ai-assistant/prov-graph-tools";
import * as core from "../../../features/prov-graph/lineage";
import type { ProvGraphReader } from "../../../features/prov-graph/reader";
import { vaultReader } from "../../../mcp/lineage";
import { buildCorpus } from "../corpus";
import { byRoute, capture, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";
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

function appReader(): ProvGraphReader {
  const cache = new Map(corpus.migrated.map((c) => [c.dir === "wiki" ? `wiki:${c.id}` : c.id, c.doc]));
  return appGraphReader({
    entries: () => corpus.visibleNoteIndex.notes,
    getCachedDoc: (key) => cache.get(key),
    media: () => corpus.mediaIndex.media,
  });
}

function all(id: string, r: ProvGraphReader) {
  return {
    upstreamOf: core.upstreamOf(id, r),
    downstreamOf: core.downstreamOf(id, r),
    connectionsOf: core.connectionsOf(id, r),
    upstreamKnowledgeOf: core.upstreamKnowledgeOf(id, r),
    downstreamKnowledgeOf: core.downstreamKnowledgeOf(id, r),
    traceLineage: core.traceLineage(id, { direction: "both", depth: 2 }, r),
    traceLineageDeep: core.traceLineage(id, { direction: "both", depth: 3 }, r),
  };
}

describe("固定値: 来歴（prov-graph/lineage.ts）", () => {
  it.each(corpus.migrated.map((c) => [c.id] as const))("%s", async (id) => {
    await expectGolden(
      "lineage",
      id,
      byRoute(
        capture(() => all(id, appReader())),
        capture(() => all(id, vaultReader(vault.root))),
      ),
      { [vault.root]: "<root>" },
    );
  });
});

registerGoldenFileCheck(["lineage"]);
