import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../lib/document-version";
import { describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { saveTopicTypeChange, withTopicType, type TopicTypeChangeDeps } from "./topic-type-change";

const paragraph = (id: string, text: string) => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text, styles: {} }],
  children: [],
});

function topicDoc(body: string, extra: Record<string, unknown> = {}): GraphiumDocument {
  return {
    version: 6,
    title: "一次発酵の温度と時間",
    pages: [
      {
        id: "main",
        title: "一次発酵の温度と時間",
        blocks: [paragraph("b1", body)],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    source: "ai",
    wikiMeta: {
      kind: "topic",
      derivedFromNotes: ["n1"],
      derivedFromChats: [],
      derivedFromClaims: [],
      topicMarkdown: body,
    },
    createdAt: "2026-12-01T00:00:00.000Z",
    modifiedAt: "2026-12-01T00:00:00.000Z",
    ...extra,
  } as unknown as GraphiumDocument;
}

const bodyOf = (doc: GraphiumDocument | undefined): string =>
  ((doc?.pages[0]?.blocks[0] as { content?: { text?: string }[] } | undefined)?.content ?? [])
    .map((c) => c.text ?? "")
    .join("");

/**
 * 保存の口と、最後に保存した文書の置き場。
 * 最初の busyTimes 回は「ほかの保存の最中」として false を返し、そのあとは書く
 */
function makeDeps(start: GraphiumDocument, busyTimes = 0) {
  const store = new Map<string, GraphiumDocument>([["wiki:t1", start]]);
  const writes: GraphiumDocument[] = [];
  let busy = busyTimes;
  const deps: TopicTypeChangeDeps = {
    loadLatestDoc: (key) => store.get(key) ?? null,
    saveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
      if (busy > 0) {
        busy -= 1;
        return false;
      }
      store.set(`wiki:${wikiId}`, doc);
      writes.push(doc);
      return true;
    }),
    retryDelayMs: 0,
  };
  return { deps, store, writes };
}

describe("withTopicType", () => {
  it("種類だけを差し替え、本文とほかの欄はそのまま返す", () => {
    const doc = topicDoc("28 度で 60 分が目安。");
    const next = withTopicType(doc, "method");
    expect(next?.wikiMeta?.topicType).toBe("method");
    expect(next?.pages).toBe(doc.pages);
    expect(next?.wikiMeta?.derivedFromNotes).toEqual(["n1"]);
    expect(next?.modifiedAt).toBe(doc.modifiedAt);
    // 渡した文書は書き換えない
    expect(doc.wikiMeta?.topicType).toBeUndefined();
  });

  it("null は未分類に戻す（欄ごと外す）", () => {
    const doc = withTopicType(topicDoc("本文"), "material")!;
    const next = withTopicType(doc, null);
    expect(next?.wikiMeta).toBeDefined();
    expect("topicType" in next!.wikiMeta!).toBe(false);
  });

  it("このアプリが知らない欄と 2 ページ目以降も、そのまま残す", () => {
    const secondPage = { id: "p2", title: "2 ページ目", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] };
    const base = topicDoc("本文", { version: 6, futureField: { a: 1 } });
    const doc = {
      ...base,
      pages: [{ ...base.pages[0], futurePageField: "x" }, secondPage],
      wikiMeta: { ...base.wikiMeta, futureMeta: [1, 2] },
    } as unknown as GraphiumDocument;
    const next = withTopicType(doc, "concept") as unknown as Record<string, unknown> & GraphiumDocument;
    expect(next.version).toBe(6);
    expect(next.futureField).toEqual({ a: 1 });
    expect((next.pages[0] as unknown as Record<string, unknown>).futurePageField).toBe("x");
    expect(next.pages[1]).toBe(secondPage);
    expect((next.wikiMeta as unknown as Record<string, unknown>).futureMeta).toEqual([1, 2]);
  });

  it("新しい版のアプリが保存したページには書かない（関所）", () => {
    expect(withTopicType(topicDoc("本文", { version: MAX_DOCUMENT_VERSION + 1 }), "concept")).toBeNull();
    expect(withTopicType(topicDoc("本文", { version: 6 }), "concept")).not.toBeNull();
  });

  it("トピックでないページには書かない", () => {
    const claim = { ...topicDoc("本文"), wikiMeta: { kind: "claim", derivedFromNotes: [], derivedFromChats: [] } };
    expect(withTopicType(claim as unknown as GraphiumDocument, "method")).toBeNull();
    const note = { ...topicDoc("本文"), wikiMeta: undefined };
    expect(withTopicType(note as unknown as GraphiumDocument, "method")).toBeNull();
  });
});

describe("saveTopicTypeChange", () => {
  it("最後に保存した文書を土台にするので、開いたあとに保存した本文を戻さない", async () => {
    // 開いた時点の本文は「元の本文」。そのあとエディタが追記して保存し、置き場は追記ありになっている
    const { deps, store, writes } = makeDeps(topicDoc("元の本文。追記した。"));
    const outcome = await saveTopicTypeChange("t1", "method", deps);
    expect(outcome).toBe("saved");
    expect(writes).toHaveLength(1);
    expect(bodyOf(writes[0])).toBe("元の本文。追記した。");
    expect(store.get("wiki:t1")?.wikiMeta?.topicType).toBe("method");
  });

  it("ほかの保存の最中で断られても、待ってやり直して種類を残す", async () => {
    const { deps, store } = makeDeps(topicDoc("本文"), 2);
    const outcome = await saveTopicTypeChange("t1", "material", deps);
    expect(outcome).toBe("saved");
    expect(deps.saveWikiFile).toHaveBeenCalledTimes(3);
    expect(store.get("wiki:t1")?.wikiMeta?.topicType).toBe("material");
  });

  it("やり直すたびに最新の文書から作るので、待つあいだのエディタの保存を巻き戻さない", async () => {
    const { deps, store, writes } = makeDeps(topicDoc("古い本文"));
    const save = deps.saveWikiFile;
    let first = true;
    deps.saveWikiFile = async (wikiId, doc) => {
      if (first) {
        first = false;
        // 断られたあいだに、エディタの保存が新しい本文を書いた
        store.set("wiki:t1", topicDoc("新しい本文"));
        return false;
      }
      return save(wikiId, doc);
    };
    const outcome = await saveTopicTypeChange("t1", "method", deps);
    expect(outcome).toBe("saved");
    expect(bodyOf(writes[0])).toBe("新しい本文");
    expect(writes[0].wikiMeta?.topicType).toBe("method");
  });

  it("続けて選び直したら、あとの選択が最後に書かれる（先の選択が、あとから書かれて勝たない）", async () => {
    // 先の呼び出しは 1 回断られてやり直す。並べずに走らせると、あとの呼び出しが先に書き、
    // 先の呼び出しのやり直しがあとから書いて、古い選択が残る
    const { deps, store, writes } = makeDeps(topicDoc("本文"), 1);
    const first = saveTopicTypeChange("t1", "material", deps);
    const second = saveTopicTypeChange("t1", "method", deps);
    expect(await first).toBe("saved");
    expect(await second).toBe("saved");
    expect(writes.map((w) => w.wikiMeta?.topicType)).toEqual(["material", "method"]);
    expect(store.get("wiki:t1")?.wikiMeta?.topicType).toBe("method");
  });

  it("前の書き込みが例外で終わっても、次の選択は書く", async () => {
    const { deps, store } = makeDeps(topicDoc("本文"));
    const save = deps.saveWikiFile;
    let first = true;
    deps.saveWikiFile = async (wikiId, doc) => {
      if (first) {
        first = false;
        throw new Error("disk is gone");
      }
      return save(wikiId, doc);
    };
    const failing = saveTopicTypeChange("t1", "material", deps);
    const next = saveTopicTypeChange("t1", "method", deps);
    await expect(failing).rejects.toThrow("disk is gone");
    expect(await next).toBe("saved");
    expect(store.get("wiki:t1")?.wikiMeta?.topicType).toBe("method");
  });

  it("別のページへの書き込みは、互いを待たない", async () => {
    const start = topicDoc("本文");
    const store = new Map<string, GraphiumDocument>([
      ["wiki:t1", start],
      ["wiki:t2", start],
    ]);
    const order: string[] = [];
    let releaseT1: () => void = () => {};
    const t1Blocked = new Promise<void>((resolve) => {
      releaseT1 = resolve;
    });
    const deps: TopicTypeChangeDeps = {
      loadLatestDoc: (key) => store.get(key) ?? null,
      saveWikiFile: async (wikiId, doc) => {
        if (wikiId === "t1") await t1Blocked;
        store.set(`wiki:${wikiId}`, doc);
        order.push(wikiId);
        return true;
      },
      retryDelayMs: 0,
    };
    const t1 = saveTopicTypeChange("t1", "material", deps);
    const t2 = saveTopicTypeChange("t2", "method", deps);
    expect(await t2).toBe("saved");
    expect(order).toEqual(["t2"]);
    releaseT1();
    expect(await t1).toBe("saved");
    expect(order).toEqual(["t2", "t1"]);
  });

  it("最後まで断られたら failed を返し、何も書かない", async () => {
    const { deps, writes } = makeDeps(topicDoc("本文"), 100);
    const outcome = await saveTopicTypeChange("t1", "method", deps);
    expect(outcome).toBe("failed");
    expect(writes).toHaveLength(0);
  });

  it("文書を読めないときは skipped を返し、保存を呼ばない", async () => {
    const { deps } = makeDeps(topicDoc("本文"));
    deps.loadLatestDoc = async () => null;
    const outcome = await saveTopicTypeChange("t1", "method", deps);
    expect(outcome).toBe("skipped");
    expect(deps.saveWikiFile).not.toHaveBeenCalled();
  });
});
