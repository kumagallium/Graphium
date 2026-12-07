// 固定値: 3 一括の書き出し（prov-export/bulk-export.ts の buildProvZipFiles）
//
// 本番の呼び出し元: export-bundle/download.ts の exportBundle（download.ts:145）。
// 読み込みは provider.loadFile（ストレージが移行を通した文書）。文脈は索引・メモ・素材の索引・書き出す人。
// 来歴だけを書き出す（prov: true）。Markdown と素材の実体は固定の対象外（関係でなく本文・バイト列の写しのため）。
// 出力ファイルごとに 1 つの固定値（index.jsonld・各ノートの .jsonld・計画の .plan.jsonld）。

import { describe, it } from "vitest";
import { buildProvZipFiles } from "../../../features/prov-export/bulk-export";
import type { GraphiumDocument } from "../../../lib/document-types";
import { buildCorpus } from "../corpus";
import { IDENTITY } from "./app-inputs";
import { expectGolden, FIXED_NOW, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();
const byId = new Map(corpus.migrated.map((c) => [c.id, c.doc]));
// provider.listFiles() が返すのはノート（ナレッジのページは別の置き場）
const noteIds = corpus.migrated.filter((c) => c.dir === "notes").map((c) => c.id);

async function run() {
  return buildProvZipFiles(
    noteIds,
    async (id) => JSON.parse(JSON.stringify(byId.get(id))) as GraphiumDocument,
    {
      noteIndex: corpus.noteIndex,
      captureIndex: corpus.captureIndex,
      mediaIndex: corpus.mediaIndex.media,
      identity: IDENTITY,
    },
    new Date(FIXED_NOW),
    { prov: true },
  );
}

// ファイルごとに 1 つのテストにする（最初の差で止まらず、差のあるファイルが全部分かる）
const result = await run();
const paths = [...result.files.keys()];

describe("固定値: 一括の書き出し", () => {
  it("件数と、書き出すファイルの一覧", async () => {
    await expectGolden("bulk-export", "_summary", {
      files: paths,
      materials: result.materials,
      skippedMaterials: result.skippedMaterials,
      exported: result.exported,
      failed: result.failed,
      plans: result.plans,
    });
  });

  it.each(paths.map((p) => [p] as const))("%s", async (path) => {
    await expectGolden("bulk-export", path.replace(/\//g, "__"), JSON.parse(result.files.get(path)!));
  });
});

registerGoldenFileCheck(["bulk-export"]);
