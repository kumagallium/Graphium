// ナレッジの本文を AI が書き直しても、この版が知らないものは消さない
//
// 知らない欄・2 ページ目以降・新しい版の番号を持つ見本（lib/document-unknown-fields.test-helpers）を
// 経路ごとに通し、書いたあとも残ることを固定する。本文（先頭ページ）を作り直す関数は 3 つで、
// アプリの操作と MCP の道具は、どれもこの 3 つを通る:
//
//   mergeIntoWikiDocument           既存の知見への書き足し（書き直しに失敗したときの追記。
//                                   MCP: submit_claims の書き足し）
//   buildRewrittenPages             既存の知見の書き直し（rewriteAndMerge・併記の節型。
//                                   MCP: submit_rewrite）
//   rebuildSourceBackedWikiDocument 資料つきのページの作り直し（取り込み後の改訂・統合の残す側・
//                                   再生成・併記。MCP: revise_topic・merge_topics・submit_topic_page）
//
// 今の版が作るナレッジは 1 ページだけ。2 ページ目以降があるのは、この版より新しい版のアプリや
// ほかの道具が足したとき。本文を書き直す経路を足したら、ここに 1 件足す。

import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphiumDocument, WikiKind } from "../../lib/document-types";
import { LATEST_DOCUMENT_VERSION } from "../../lib/document-migration";
import { lostFutureFields, withFutureFields } from "../../lib/document-unknown-fields.test-helpers";
import type { IngesterOutput } from "../../server/services/wiki-ingester";
import {
  buildRewrittenPages,
  buildSourceBackedWikiDocument,
  mergeIntoWikiDocument,
  rebuildSourceBackedWikiDocument,
  rebuildSourceTopicDocument,
  rewriteAndMerge,
} from "./wiki-service";

const heading = (id: string, text: string) => ({
  id,
  type: "heading",
  props: { level: 2 },
  content: [{ type: "text", text, styles: {} }],
  children: [],
});
const paragraph = (id: string, text: string) => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

/** 1 ページの知見（今の版が作る形） */
function claimDoc(): GraphiumDocument {
  return {
    version: LATEST_DOCUMENT_VERSION,
    title: "知見",
    pages: [
      {
        id: "main",
        title: "知見",
        blocks: [heading("h1", "節1"), paragraph("p1", "もとの内容。")],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    source: "ai",
    wikiMeta: {
      kind: "claim",
      derivedFromNotes: ["note-1"],
      derivedFromChats: [],
      generatedAt: "2026-12-01T00:00:00.000Z",
      generatedBy: { model: "m", version: "1.0.0" },
    },
    createdAt: "2026-12-01T00:00:00.000Z",
    modifiedAt: "2026-12-01T00:00:00.000Z",
  } as unknown as GraphiumDocument;
}

const ingesterOutput: IngesterOutput = {
  kind: "claim",
  title: "知見",
  sections: [{ heading: "節2", content: "足す内容。" }],
  suggestedAction: "merge",
  confidence: 0.9,
  relatedClaims: [],
  externalReferences: [],
};

const bodyText = (doc: GraphiumDocument) => JSON.stringify(doc.pages[0].blocks);

describe("ナレッジの本文を書き直しても、この版が知らないものは残る", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("既存の知見への書き足し（mergeIntoWikiDocument）", () => {
    const existing = withFutureFields(claimDoc());
    const next = mergeIntoWikiDocument(existing, ingesterOutput, "note-2", "m2");

    expect(lostFutureFields(next, existing)).toEqual([]);
    // 書き足しそのものは効いている
    expect(bodyText(next)).toContain("もとの内容。");
    expect(bodyText(next)).toContain("足す内容。");
    expect(next.wikiMeta?.derivedFromNotes).toEqual(["note-1", "note-2"]);
  });

  it("既存の知見の書き直し（rewriteAndMerge）", async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ sections: [{ heading: "節1", content: "書き直した内容。" }] }),
    })) as unknown as typeof fetch;
    const existing = withFutureFields(claimDoc());
    const next = await rewriteAndMerge(existing, ingesterOutput, "note-2", "m2");

    expect(lostFutureFields(next, existing)).toEqual([]);
    expect(bodyText(next)).toContain("書き直した内容。");
    expect(bodyText(next)).not.toContain("もとの内容。");
  });

  it("書き直しに失敗したときの追記（rewriteAndMerge のフォールバック）", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const existing = withFutureFields(claimDoc());
    const next = await rewriteAndMerge(existing, ingesterOutput, "note-2", "m2");

    expect(lostFutureFields(next, existing)).toEqual([]);
    expect(bodyText(next)).toContain("足す内容。");
  });

  it("書き直した節でページを組む（buildRewrittenPages。併記の節型と MCP の submit_rewrite も通る）", () => {
    const existing = withFutureFields(claimDoc());
    const pages = buildRewrittenPages(existing, [{ heading: "節1", content: "書き直した内容。" }], []);

    expect(lostFutureFields({ ...existing, pages }, existing)).toEqual([]);
    expect(JSON.stringify(pages[0].blocks)).toContain("書き直した内容。");
    // 先頭ページの ID は変えない（2 ページ目以降が、先頭ページを ID で指していることがある）
    expect(pages[0].id).toBe(existing.pages[0].id);
  });

  it.each<WikiKind>(["topic", "answer", "summary"])(
    "資料つきのページの作り直し（rebuildSourceBackedWikiDocument・%s）",
    (kind) => {
      const sources = [{ id: "note-a", title: "資料A" }];
      const existing = withFutureFields(
        buildSourceBackedWikiDocument(kind, "題", "## 定義\nもとの本文。", sources, "m"),
      );
      const next = rebuildSourceBackedWikiDocument(existing, "## 定義\n書き直した本文。", sources, "m2");

      expect(lostFutureFields(next, existing)).toEqual([]);
      expect(next.wikiMeta?.kind).toBe(kind);
      expect(next.wikiMeta?.topicMarkdown).toBe("## 定義\n書き直した本文。");
      expect(bodyText(next)).not.toContain("もとの本文。");
      expect(next.pages[0].id).toBe(existing.pages[0].id);
    },
  );

  it("トピック専用の包み（rebuildSourceTopicDocument）も同じ", () => {
    const sources = [{ id: "note-a", title: "資料A" }];
    const existing = withFutureFields(
      buildSourceBackedWikiDocument("topic", "題", "## 定義\nもとの本文。", sources, "m"),
    );
    const next = rebuildSourceTopicDocument(existing, "## 定義\n書き直した本文。", sources, "m2");

    expect(lostFutureFields(next, existing)).toEqual([]);
  });

  it("1 ページのページは、今までどおり 1 ページのまま（ページを足さない）", async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ sections: [{ heading: "節1", content: "書き直した内容。" }] }),
    })) as unknown as typeof fetch;
    const sources = [{ id: "note-a", title: "資料A" }];
    const topic = buildSourceBackedWikiDocument("topic", "題", "## 定義\nもとの本文。", sources, "m");

    expect(mergeIntoWikiDocument(claimDoc(), ingesterOutput, "note-2", "m2").pages).toHaveLength(1);
    expect((await rewriteAndMerge(claimDoc(), ingesterOutput, "note-2", "m2")).pages).toHaveLength(1);
    expect(buildRewrittenPages(claimDoc(), [{ heading: "節1", content: "書き直し。" }], [])).toHaveLength(1);
    expect(rebuildSourceBackedWikiDocument(topic, "## 定義\n書き直し。", sources, "m2").pages).toHaveLength(1);
  });

  it("入力の文書を書き換えない（2 ページ目以降は、写さずにそのまま渡す）", async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ sections: [{ heading: "節1", content: "書き直した内容。" }] }),
    })) as unknown as typeof fetch;
    const claim = withFutureFields(claimDoc());
    const claimBefore = JSON.stringify(claim);
    mergeIntoWikiDocument(claim, ingesterOutput, "note-2", "m2");
    buildRewrittenPages(claim, [{ heading: "節1", content: "書き直し。" }], []);
    await rewriteAndMerge(claim, ingesterOutput, "note-2", "m2");
    expect(JSON.stringify(claim)).toBe(claimBefore);

    const sources = [{ id: "note-a", title: "資料A" }];
    const topic = withFutureFields(
      buildSourceBackedWikiDocument("topic", "題", "## 定義\nもとの本文。", sources, "m"),
    );
    const topicBefore = JSON.stringify(topic);
    rebuildSourceBackedWikiDocument(topic, "## 定義\n書き直した本文。", sources, "m2");
    expect(JSON.stringify(topic)).toBe(topicBefore);
  });
});
