// 固定値: 6 素材の使用先（asset-browser/media-index.ts）
//
// 本番の呼び出し元: use-file-manager.ts:1510-1529（保存のたび）ほか 7 か所。
//   extractMediaFromBlocks（先頭ページの blocks）と collectSourceAssetFileIdsFromDoc(doc) を作って
//   syncUsedIn に渡し、素材の索引の usedIn を更新する。文書はストレージが移行を通したもの
//   （ナレッジのページの noteId は "wiki:<id>"）。
// 文書ごとに、(a) 関数ごとの出力、(b) その文書だけを足したときに usedIn に載る素材、を固定する。
// 全文書を足し終わった素材の索引は _corpus に固定する。

import { describe, it } from "vitest";
import {
  collectChartAssetFileIdsFromBlocks,
  collectDataTableAssetFileIdsFromBlocks,
  collectInlineImageFileIdsFromBlocks,
  collectMcpAppSnapshotFileIdsFromBlocks,
  collectMeetingTranscriptFileIdsFromBlocks,
  collectPdfFileIdsFromDoc,
  collectSourceAssetFileIdsFromDoc,
  extractMediaFromBlocks,
  syncUsedIn,
} from "../../../features/asset-browser/media-index";
import { baseMediaIndex } from "../media-captures";
import { buildCorpus, docsOf } from "../corpus";
import { byRoute, capture, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();
const app = docsOf(corpus, "app");
const raw = docsOf(corpus, "raw");

type Doc = (typeof app)[number]["doc"];

function readers(doc: Doc) {
  const blocks = doc.pages?.[0]?.blocks ?? [];
  const allBlocks = (doc.pages ?? []).flatMap((p) => p?.blocks ?? []);
  return {
    sourceAssetFileIds: collectSourceAssetFileIdsFromDoc(doc as never),
    pdfFileIds: collectPdfFileIdsFromDoc(doc as never),
    mediaByUrl: extractMediaFromBlocks(blocks),
    inlineImages: collectInlineImageFileIdsFromBlocks(allBlocks),
    dataTables: collectDataTableAssetFileIdsFromBlocks(allBlocks),
    meetingTranscripts: collectMeetingTranscriptFileIdsFromBlocks(allBlocks),
    charts: collectChartAssetFileIdsFromBlocks(allBlocks),
    mcpAppSnapshots: collectMcpAppSnapshotFileIdsFromBlocks(allBlocks),
  };
}

/** この文書だけを足したときに、使用先に載る素材（fileId → blockId） */
function usedInOf(id: string, dir: string, doc: Doc) {
  const page = doc.pages?.[0];
  if (!page) return {};
  const noteId = dir === "wiki" ? `wiki:${id}` : id;
  const updated = syncUsedIn(
    baseMediaIndex(),
    noteId,
    doc.title,
    extractMediaFromBlocks(page.blocks ?? []),
    collectSourceAssetFileIdsFromDoc(doc as never),
  );
  const out: Record<string, string> = {};
  for (const m of updated.media) {
    const u = m.usedIn.find((x) => x.noteId === noteId);
    if (u) out[m.fileId] = u.blockId;
  }
  return out;
}

describe("固定値: 素材の使用先", () => {
  it.each(app.map((c, i) => [c.id, i] as const))("%s", async (id, i) => {
    await expectGolden("media-usage", id, {
      readers: byRoute(
        capture(() => readers(app[i].doc)),
        capture(() => readers(raw[i].doc)),
      ),
      usedIn: capture(() => usedInOf(id, app[i].dir, app[i].doc)),
    });
  });

  it("全文書を足し終わった素材の索引（使用先）", async () => {
    await expectGolden(
      "media-usage",
      "_corpus",
      Object.fromEntries(corpus.mediaIndex.media.map((m) => [m.fileId, m.usedIn.map((u) => `${u.noteId} @ ${u.blockId}`)])),
    );
  });
});

registerGoldenFileCheck(["media-usage"]);
