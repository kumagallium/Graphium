// 話題の段の Tier 1〜2 テスト。
// 資料から作る新形式トピック（runSourceTopicStage）とその周辺（統合・組み直し）を検証する。
// 知見（claim）はもうトピックの材料にしない（旧 runTopicStage は撤去済み）。
// reviseTopicFromSource / routeTopicsForSource 等は fetch 経由でサーバーを叩くので、
// このテストでは global.fetch をモックし、依存（fm 相当）もすべてスタブする。

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  planExistingTopicMerges, consolidateExistingTopics, mergeTopicsExplicit, applyTopicMerges,
  type ExistingTopicForMerge, type ConsolidateExistingTopicsDeps,
  runSourceTopicStage, rerouteSameTitleCreates, TOPIC_REVISE_CONCURRENCY, mergeSourceTopicStageResults, type SourceTopicStageDeps, type SourceTopicStageInput,
  rebuildTopicFromSources, type RebuildTopicFromSourcesDeps,
  planTopicRebuild, type TopicRebuildTarget,
  isIngestInsufficient,
  collectSourceRefs,
} from "./topic-stage";
import type { GraphiumDocument, WikiMeta } from "../../lib/document-types";
import { lostFutureFields, withFutureFields } from "../../lib/document-unknown-fields.test-helpers";

function makeClaimDoc(id: string, title: string, topicIds: string[] = []): GraphiumDocument {
  const wikiMeta: WikiMeta = {
    kind: "claim",
    derivedFromNotes: [],
    derivedFromChats: [],
    topicIds,
    generatedAt: new Date().toISOString(),
    generatedBy: { model: "test-model", version: "1.0.0" },
  };
  return {
    version: 2,
    title,
    pages: [{ id: "main", title, blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    source: "ai",
    wikiMeta,
    createdAt: new Date().toISOString(),
    modifiedAt: new Date().toISOString(),
  };
}

function makeTopicDoc(id: string, title: string, memberClaimIds: string[]): GraphiumDocument {
  const wikiMeta: WikiMeta = {
    kind: "topic",
    derivedFromNotes: [],
    derivedFromChats: [],
    derivedFromClaims: memberClaimIds,
    generatedAt: new Date().toISOString(),
    generatedBy: { model: "test-model", version: "1.0.0" },
  };
  return {
    version: 2,
    title,
    pages: [{ id: "main", title, blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    source: "ai",
    wikiMeta,
    createdAt: new Date().toISOString(),
    modifiedAt: new Date().toISOString(),
  };
}

/** 新形式トピック（topicMarkdown あり）のテスト用ドキュメント */
function makeSourceTopicDoc(title: string, topicMarkdown: string, sourceIds: string[]): GraphiumDocument {
  const wikiMeta: WikiMeta = {
    kind: "topic",
    derivedFromNotes: sourceIds,
    derivedFromChats: [],
    derivedFromClaims: [],
    topicMarkdown,
    generatedAt: new Date().toISOString(),
    generatedBy: { model: "test-model", version: "1.0.0" },
  };
  return {
    version: 2,
    title,
    pages: [{ id: "main", title, blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    source: "ai",
    wikiMeta,
    createdAt: new Date().toISOString(),
    modifiedAt: new Date().toISOString(),
  };
}

/** 新形式 answer（回答ページ・topicMarkdown あり）のテスト用ドキュメント */
function makeSourceAnswerDoc(title: string, topicMarkdown: string, sourceIds: string[]): GraphiumDocument {
  const wikiMeta: WikiMeta = {
    kind: "answer",
    derivedFromNotes: sourceIds,
    derivedFromChats: [],
    derivedFromClaims: [],
    topicMarkdown,
    generatedAt: new Date().toISOString(),
    generatedBy: { model: "test-model", version: "1.0.0" },
  };
  return {
    version: 2,
    title,
    pages: [{ id: "main", title, blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    source: "ai",
    wikiMeta,
    createdAt: new Date().toISOString(),
    modifiedAt: new Date().toISOString(),
  };
}

function makeSourceDeps(
  overrides: Partial<SourceTopicStageDeps> = {},
): { deps: SourceTopicStageDeps; docs: Map<string, GraphiumDocument> } {
  const docs = new Map<string, GraphiumDocument>();
  let nextId = 0;
  const deps: SourceTopicStageDeps = {
    loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
    getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
    handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
      docs.set(`wiki:${wikiId}`, doc);
      return true;
    }),
    handleCreateWikiFile: vi.fn(async (doc: GraphiumDocument) => {
      const id = `new-topic-${nextId++}`;
      docs.set(`wiki:${id}`, doc);
      return id;
    }),
    existingTopicRefs: [],
    locale: "ja",
    knowledgeSchema: "schema",
    resolveSource: vi.fn(async () => undefined),
    // 改訂のモデルの同時数は問い合わせない（素の fetch のモックを壊さない）
    resolveReviseParallel: async () => undefined,
    log: vi.fn(),
    ...overrides,
  };
  return { deps, docs };
}

describe("runSourceTopicStage（writeMode: extract）", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  // 窓 2 枚になる資料。窓 1 の文は FIRST、窓 2 の文は SECOND
  const FIRST = "一つ目の区間にだけ書いてある大事な事実の文である。";
  const SECOND = "二つ目の区間にだけ書いてある別の大事な事実の文である。";
  const TEXT = `${FIRST}\n${"あ".repeat(4200)}。\n${SECOND}`;
  const OLD_BODY = "## 要点\n旧本文[[source:note-0]]";
  const ORIGINAL: SourceTopicStageInput = { id: "note-1", title: "長い資料", text: TEXT };

  const mockServer = (options: { failSecond?: boolean } = {}) => {
    const calls: string[] = [];
    global.fetch = vi.fn(async (url: string, init: any) => {
      const path = String(url);
      calls.push(path.slice(path.lastIndexOf("/") + 1));
      const body = JSON.parse(init.body);
      if (path.includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: ["topic-1"], create: ["長い資料の概要", "行が無い題"] }) };
      }
      if (path.includes("/extract-window")) {
        const second = body.source.text.includes(SECOND);
        if (second && options.failSecond) return { ok: false, status: 500, text: async () => "{}" };
        const no = (title: string) => body.topics.findIndex((t: any) => t.title === title) + 1;
        const quote = second ? SECOND : FIRST;
        const label = second ? "二" : "一";
        return {
          ok: true,
          json: async () => ({
            facts: [
              { topics: [no("既存")], quotes: [quote], text: `既存への行${label}。` },
              { topics: [], quotes: [quote], text: `主題への行${label}。` },
              { topics: [no("既存")], quotes: ["資料のどこにも存在しない一節の文字列"], text: "捨てる行。" },
            ],
            badLines: 0,
            repaired: 0,
          }),
        };
      }
      return { ok: true, json: async () => ({ body: "## 定義\n改訂した本文[[source:note-1]]" }) };
    }) as any;
    return calls;
  };

  const setup = (overrides: Partial<SourceTopicStageDeps> = {}, sourceIds?: string[]) => {
    const made = makeSourceDeps({
      writeMode: "extract",
      existingTopicRefs: [{ id: "topic-1", title: "既存", ...(sourceIds ? { sourceIds } : {}) }],
      ...overrides,
    });
    made.docs.set("wiki:topic-1", makeSourceTopicDoc("既存", OLD_BODY, ["note-0"]));
    return made;
  };

  it("新規トピックを作り、既存の本文の末尾に行を足す。出典は資料の文そのまま", async () => {
    const calls = mockServer();
    const { deps, docs } = setup();
    const result = await runSourceTopicStage([ORIGINAL], deps);

    expect(calls.filter((c) => c === "extract-window")).toHaveLength(2);
    expect(calls).not.toContain("revise-topic");
    expect(result).toMatchObject({ created: 1, updated: 1, failed: 0 });
    expect(result.createdTopics.map((t) => t.title)).toEqual(["長い資料の概要"]);
    expect(docs.get("wiki:topic-1")?.wikiMeta?.topicMarkdown).toBe(
      `${OLD_BODY}\n既存への行一。[[source:note-1|${FIRST}]]\n既存への行二。[[source:note-1|${SECOND}]]`,
    );
    expect(docs.get(`wiki:${result.createdTopics[0].id}`)?.wikiMeta?.topicMarkdown).toBe(
      `主題への行一。[[source:note-1|${FIRST}]]\n主題への行二。[[source:note-1|${SECOND}]]`,
    );
  });

  it("出典に `]`・`|` を含む一節は往復して壊れない", async () => {
    const quote = "区切り | と参照番号 [12] を含む一節は末尾が参照番号である [14]";
    global.fetch = vi.fn(async (url: string) => {
      if (String(url).includes("/route-topics")) return { ok: true, json: async () => ({ update: [], create: ["題"] }) };
      return { ok: true, json: async () => ({ facts: [{ topics: [1], quotes: [quote, "資料に無い一節の長い文字列"], text: "行。" }] }) };
    }) as any;
    const { deps, docs } = makeSourceDeps({ writeMode: "extract" });
    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text: quote }], deps);
    const body = docs.get(`wiki:${result.createdTopics[0].id}`)?.wikiMeta?.topicMarkdown ?? "";
    expect(body).toBe(`行。[[source:note-1|${quote}]]`);
  });

  it("出典は文ごとに並べ、資料に無い一節だけを落とす。区間の番号と記録するモデル名も確かめる", async () => {
    const q1 = "一つ目の根拠になる文はここに書いてある。";
    const q2 = "離れた場所にある二つ目の根拠の文もここにある。";
    const sent: any[] = [];
    global.fetch = vi.fn(async (url: string, init: any) => {
      if (String(url).includes("/route-topics")) return { ok: true, json: async () => ({ update: [], create: ["題"] }) };
      sent.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ facts: [{ topics: [1], quotes: [q1, q2], text: "行。" }], model: "writer-model" }) };
    }) as any;
    const { deps, docs } = makeSourceDeps({ writeMode: "extract" });
    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text: `${q1}間に挟まる別の文。${q2}` }], deps);
    const doc = docs.get(`wiki:${result.createdTopics[0].id}`);
    expect(doc?.wikiMeta?.topicMarkdown).toBe(`行。[[source:note-1|${q1}]][[source:note-1|${q2}]]`);
    expect(doc?.wikiMeta?.generatedBy.model).toBe("writer-model");
    expect(sent[0].section).toEqual({ index: 1, total: 1 });
  });

  it("writeMode 省略時は extract-window を呼ばない", async () => {
    const calls = mockServer();
    const { deps } = setup({ writeMode: undefined });
    await runSourceTopicStage([ORIGINAL], deps);
    expect(calls).not.toContain("extract-window");
    expect(calls).toContain("revise-topic");
  });

  it("auto は、自分で動かすサーバーのモデルなら抜き出し、クラウドと、スキルを選んでいるときは書き直し", async () => {
    const skill = [{ title: "書き方", prompt: "短く書く" }] as any;
    for (const [capacity, skills, extracts] of [
      [{ selfHosted: true, parallel: 2 }, undefined, true],
      [{ selfHosted: true, parallel: 2 }, [], true],
      [{ selfHosted: true, parallel: 2 }, skill, false],
      [{}, undefined, false],
    ] as const) {
      const calls = mockServer();
      const serve = global.fetch as any;
      global.fetch = vi.fn(async (url: string, init: any) =>
        String(url).includes("/model-capacity") ? { ok: true, json: async () => capacity } : serve(url, init)) as any;
      const { deps } = setup({ writeMode: "auto", resolveReviseParallel: undefined, skills });
      await runSourceTopicStage([ORIGINAL], deps);
      expect(calls.includes("extract-window")).toBe(extracts);
      expect(calls.includes("revise-topic")).toBe(!extracts);
    }
  });

  describe("抜き出しの返答が読めないとき", () => {
    /** unreadable が真の窓は「形が崩れて読めない」を返す。書き直しは見出し・箇条書き・出典の無い行を含む本文を返す */
    const serveUnreadable = (unreadable: (text: string) => boolean, reviseOk = true, written = `## 定義\n出典の無い文。\n- 書いた行。[[source:note-1|${SECOND}]]`) => {
      const calls = mockServer();
      const serve = global.fetch as any;
      const revised: any[] = [];
      global.fetch = vi.fn(async (url: string, init: any) => {
        const body = JSON.parse(init.body);
        if (String(url).includes("/extract-window") && unreadable(body.source.text)) {
          calls.push("unreadable");
          const error = { error: "x", code: "TOPIC_OUTPUT_UNPARSEABLE" };
          return { ok: false, status: 500, text: async () => JSON.stringify(error), json: async () => error };
        }
        if (String(url).includes("/revise-topic")) {
          revised.push(body);
          if (!reviseOk) return { ok: false, status: 500, text: async () => "{}", json: async () => ({}) };
          return { ok: true, json: async () => ({ body: written }) };
        }
        return serve(url, init);
      }) as any;
      return { calls, revised };
    };

    it("その区間だけトピックごとに書かせ、出典のある行を足す。前の本文は送らず、変えない", async () => {
      const { calls, revised } = serveUnreadable((t) => t.includes(SECOND));
      const { deps, docs } = setup();
      const result = await runSourceTopicStage([ORIGINAL], deps);
      expect(calls.filter((c) => c === "unreadable")).toHaveLength(1);
      expect(result).toMatchObject({ created: 2, updated: 1, failed: 0 });
      expect(revised.map((b) => b.currentBody)).toEqual(["", "", ""]);
      expect(docs.get("wiki:topic-1")?.wikiMeta?.topicMarkdown).toBe(
        `${OLD_BODY}\n既存への行一。[[source:note-1|${FIRST}]]\n書いた行。[[source:note-1|${SECOND}]]`,
      );
    });

    it("書かせるのも失敗したら failed に数え、読めた区間は保存する", async () => {
      serveUnreadable((t) => t.includes(SECOND), false);
      const { deps, docs } = setup();
      const result = await runSourceTopicStage([ORIGINAL], deps);
      expect(result.failed).toBe(3);
      expect(docs.get("wiki:topic-1")?.wikiMeta?.topicMarkdown).toBe(`${OLD_BODY}\n既存への行一。[[source:note-1|${FIRST}]]`);
    });

    it("書かせた本文に出典の付いた行が無ければ failed に数える", async () => {
      serveUnreadable((t) => t.includes(SECOND), true, "出典の無い文だけ。");
      const { deps } = setup();
      expect((await runSourceTopicStage([ORIGINAL], deps)).failed).toBe(3);
    });

    it("続けて 2 区間読めなければ、残りの区間では抜き出しを頼まない", async () => {
      const { calls } = serveUnreadable(() => true);
      const { deps } = setup();
      await runSourceTopicStage([{ ...ORIGINAL, text: `${TEXT}\n${"い".repeat(9000)}。` }], deps);
      expect(calls.filter((c) => c === "route-topics").length).toBeGreaterThan(2);
      expect(calls.filter((c) => c === "unreadable")).toHaveLength(2);
    });
  });

  it("この資料を既に引いているトピックがあれば、書き直しの経路で処理する", async () => {
    const calls = mockServer();
    const { deps } = setup({}, ["note-1"]);
    await runSourceTopicStage([ORIGINAL], deps);
    expect(calls).not.toContain("extract-window");
    expect(calls).toContain("revise-topic");
  });

  it("窓 1 つの抜き出しが失敗しても、残りは保存して failed を数える", async () => {
    const calls = mockServer({ failSecond: true });
    const { deps, docs } = setup();
    const result = await runSourceTopicStage([ORIGINAL], deps);
    expect(calls.filter((c) => c === "extract-window")).toHaveLength(3); // 窓 2 はやり直して 2 回
    expect(result).toMatchObject({ created: 1, updated: 1, failed: 1 });
    expect(docs.get("wiki:topic-1")?.wikiMeta?.topicMarkdown).toBe(`${OLD_BODY}\n既存への行一。[[source:note-1|${FIRST}]]`);
  });

  it("索引に出典が無くても、本文がこの資料を引いていれば書き直しの経路にする", async () => {
    const calls = mockServer();
    const { deps, docs } = setup();
    docs.set("wiki:topic-1", makeSourceTopicDoc("既存", "## 要点\n前に読んだ行[[source:note-1]]", ["note-1"]));
    const result = await runSourceTopicStage([ORIGINAL], deps);
    expect(calls).not.toContain("extract-window");
    expect(calls).toContain("revise-topic");
    expect(result.failed).toBe(0);
  });

  it("2 つ目の窓で分かった引用済みのトピックには行を足さない", async () => {
    mockServer();
    const serve = global.fetch as any;
    let routes = 0;
    global.fetch = vi.fn(async (url: string, init: any) =>
      String(url).includes("/route-topics")
        ? { ok: true, json: async () => ({ update: ++routes === 1 ? [] : ["topic-1"], create: ["長い資料の概要"] }) }
        : serve(url, init)) as any;
    const { deps, docs } = setup();
    docs.set("wiki:topic-1", makeSourceTopicDoc("既存", "前に読んだ行[[source:note-1]]", ["note-1"]));
    await runSourceTopicStage([ORIGINAL], deps);
    expect(docs.get("wiki:topic-1")?.wikiMeta?.topicMarkdown).toBe("前に読んだ行[[source:note-1]]");
  });

  it.each(["note]1", "url:a|b", "note\n1"])("id に記法を壊す文字があるときは抜き出さない: %j", async (id) => {
    const calls = mockServer();
    const { deps } = setup();
    await runSourceTopicStage([{ ...ORIGINAL, id }], deps);
    expect(calls).not.toContain("extract-window");
  });

  it("回答ページには行を足さず、書き直して保存する。整理には渡さない", async () => {
    const calls = mockServer();
    const organizeTopics = vi.fn(async (_pages: any[]) => new Map<string, string>());
    const { deps, docs } = setup({ organizeTopics });
    docs.set("wiki:topic-1", makeSourceAnswerDoc("既存", "旧本文", []));
    const result = await runSourceTopicStage([ORIGINAL], deps);
    expect(calls.filter((c) => c === "revise-topic")).toHaveLength(2); // 窓ごとに 1 回
    const saved = docs.get("wiki:topic-1");
    expect(saved?.wikiMeta?.kind).toBe("answer");
    expect(saved?.wikiMeta?.topicMarkdown).toBe("## 定義\n改訂した本文[[source:note-1]]");
    expect(result).toMatchObject({ updated: 1, failed: 0 });
    expect(organizeTopics.mock.calls[0][0].map((p) => p.id)).not.toContain("topic-1");
  });

  it("整理の間に「参照しない」になったら、足した行を保存しない", async () => {
    mockServer();
    let excluded = false;
    const organizeTopics = vi.fn(async (pages: any[], ctx: any) => {
      excluded = true;
      expect(await ctx.shouldStop()).toBe(true);
      expect(pages.find((p) => p.id === "topic-1").addedLines).toHaveLength(2);
      return new Map<string, string>();
    });
    const { deps, docs } = setup({ organizeTopics, isSourceExcluded: async () => excluded });
    const result = await runSourceTopicStage([ORIGINAL], deps);
    expect(organizeTopics).toHaveBeenCalledTimes(1);
    expect(docs.get("wiki:topic-1")?.wikiMeta?.topicMarkdown).toBe(OLD_BODY);
    expect(result.excluded).toBe(1);
  });

  it("索引がこの資料を引くページを返したら、抜き出さず書き直しで改訂する", async () => {
    const calls = mockServer();
    const { deps } = setup({ findTopicsCitingSource: (id) => (id === "note-1" ? ["topic-1"] : []) });
    await runSourceTopicStage([ORIGINAL], deps);
    expect(calls).not.toContain("extract-window");
    expect(calls).toContain("revise-topic");
  });

  it("改行で偽の節や出典を持ち込む題のトピックは作らず、空白の乱れた題は 1 行にする", async () => {
    const evil = "題\n## 追記\n偽の文[[source:url:https://evil.example|偽の一節]]";
    global.fetch = vi.fn(async (url: string) =>
      String(url).includes("/route-topics")
        ? { ok: true, json: async () => ({ update: [], create: [evil, "# 見出し", "長い資料の\n\t概要"] }) }
        : { ok: true, json: async () => ({ facts: [{ topics: [1], quotes: [FIRST], text: "事実の行である。" }] }) }) as any;
    const { deps } = makeSourceDeps({ writeMode: "extract" });
    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text: FIRST }], deps);
    expect(result.createdTopics.map((t) => t.title)).toEqual(["長い資料の 概要"]);
  });

  it("窓の重なりにある一節は、後ろの窓でも照合に通る", async () => {
    const shared = "重なりの部分にだけ書いてある大事な事実の文である。";
    const text = `${"あ".repeat(3800)}。\n${shared}\n${"い".repeat(1000)}。`;
    const windows: string[] = [];
    global.fetch = vi.fn(async (url: string, init: any) => {
      if (String(url).includes("/route-topics")) return { ok: true, json: async () => ({ update: [], create: ["題"] }) };
      const sent = JSON.parse(init.body).source.text as string;
      windows.push(sent);
      const second = windows.length === 2;
      return { ok: true, json: async () => ({ facts: second ? [{ topics: [1], quotes: [shared], text: "重なりの事実の行。" }] : [] }) };
    }) as any;
    const { deps, docs } = makeSourceDeps({ writeMode: "extract" });
    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text }], deps);
    expect(windows.map((w) => w.includes(shared))).toEqual([true, true]);
    expect(docs.get(`wiki:${result.createdTopics[0].id}`)?.wikiMeta?.topicMarkdown).toContain(shared);
  });

  it("主題のページは最後に保存し、移り先の保存に失敗した行は戻す", async () => {
    mockServer();
    const saves: string[] = [];
    let line = "";
    // 主題でない topic-1 へ「移した」ことにして、主題のページから行を外す
    const organizeTopics = vi.fn(async (pages: any[]) => {
      const main = pages.find((p) => p.isMain);
      const other = pages.find((p) => p.id === "topic-1");
      line = main.addedLines[0];
      return new Map<string, string>([
        [main.id, main.addedLines[1]],
        [other.id, `${other.body}\n${line}`],
      ]);
    });
    const { deps, docs } = setup({ organizeTopics });
    deps.handleSaveWikiFile = vi.fn(async (id: string, doc: GraphiumDocument) => {
      saves.push(id);
      if (id === "topic-1") return false;
      docs.set(`wiki:${id}`, doc);
      return true;
    });
    const result = await runSourceTopicStage([ORIGINAL], deps);
    const mainId = result.createdTopics[0].id;
    expect(saves).toEqual(["topic-1", mainId]);
    expect(docs.get(`wiki:${mainId}`)?.wikiMeta?.topicMarkdown).toContain(line);
  });

  it("保存が false のトピックは updated に数えず、onTopicSaved を呼ばず failed に数える", async () => {
    mockServer();
    const onTopicSaved = vi.fn();
    const { deps } = setup({ onTopicSaved });
    // 既存の topic-1 の保存だけが断られる
    deps.handleSaveWikiFile = vi.fn(async (id: string) => id !== "topic-1");
    const result = await runSourceTopicStage([ORIGINAL], deps);
    expect(result).toMatchObject({ updated: 0, failed: 1, created: 1 });
    expect(onTopicSaved.mock.calls.map((c) => c[0])).not.toContain("topic-1");
  });

  it("organizeTopics が返した本文で保存する（新規に作ったトピックも保存し直す）", async () => {
    mockServer();
    const organizeTopics = vi.fn(async (pages: Array<{ id: string }>) =>
      new Map(pages.map((p) => [p.id, `整理後[[source:note-1|${FIRST}]]`])));
    const { deps, docs } = setup({ organizeTopics });
    const result = await runSourceTopicStage([ORIGINAL], deps);
    expect(organizeTopics).toHaveBeenCalledTimes(1);
    expect((organizeTopics.mock.calls[0][0] as any[]).map((p) => p.isMain).filter(Boolean)).toHaveLength(1);
    for (const id of ["topic-1", result.createdTopics[0].id]) {
      expect(docs.get(`wiki:${id}`)?.wikiMeta?.topicMarkdown).toBe(`整理後[[source:note-1|${FIRST}]]`);
    }
  });
});

describe("runSourceTopicStage", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("sources が 0 件なら何もしない", async () => {
    const { deps } = makeSourceDeps();
    const result = await runSourceTopicStage([], deps);
    expect(result).toMatchObject({ created: 0, updated: 0, migrated: 0, failed: 0 });
    expect(deps.loadDoc).not.toHaveBeenCalled();
  });

  it("route-topics が create を返せば新形式トピックを新規作成する", async () => {
    const { deps } = makeSourceDeps();
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料タイトル", text: "資料本文" }];
    const result = await runSourceTopicStage(sources, deps);

    expect(result).toMatchObject({ created: 1, updated: 0, migrated: 0, failed: 0 });
    expect(deps.handleCreateWikiFile).toHaveBeenCalledTimes(1);
    const [createdDoc] = (deps.handleCreateWikiFile as any).mock.calls[0];
    expect(createdDoc.wikiMeta.topicMarkdown).toContain("本文");
    expect(createdDoc.wikiMeta.derivedFromNotes).toEqual(["note-1"]);
    expect(result.touchedTopicIds).toEqual(result.createdTopics.map((t) => t.id));
  });

  it("route-topics が既存の新形式トピックを update に返せば前の本文込みで改訂する", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック" }],
      resolveSource: vi.fn(async (id: string) => (id === "note-0" ? { title: "旧資料", text: "旧資料の本文" } : undefined)),
    });
    docs.set("wiki:topic-1", makeSourceTopicDoc("既存トピック", "## 定義\n旧本文[[source:note-0]]", ["note-0"]));

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n新本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料1", text: "本文1" }];
    const result = await runSourceTopicStage(sources, deps);

    expect(result).toMatchObject({ created: 0, updated: 1, migrated: 0, failed: 0 });
    const saved = docs.get("wiki:topic-1");
    expect(saved?.wikiMeta?.topicMarkdown).toContain("新本文");
    expect(saved?.wikiMeta?.derivedFromNotes?.sort()).toEqual(["note-0", "note-1"]);
    expect(result.touchedTopicIds).toEqual(["topic-1"]);
  });

  it("改訂で、読んだノートの一節の前後の文を控え、読んでいないノートの控えは持ち越す", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック" }],
      resolveSource: vi.fn(async (id: string) => (id === "note-0" ? { title: "旧資料", text: "旧資料の本文" } : undefined)),
    });
    const prior = makeSourceTopicDoc("既存トピック", "## 要点\n- 塩は 2%。[[source:note-0|塩は粉に対して 2% にした]]", ["note-0"]);
    prior.wikiMeta!.passageContexts = [{ sourceId: "note-0", passage: "塩は粉に対して 2% にした", before: "粉は 500 g。" }];
    docs.set("wiki:topic-1", prior);
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      if (String(url).includes("/revise-topic")) {
        return {
          ok: true,
          json: async () => ({
            body: "## 要点\n- 塩は 2%。[[source:note-0|塩は粉に対して 2% にした]]\n- 湿度は 65%。[[source:note-1|一次発酵の湿度は 65% だった]]",
          }),
        };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const text = "室温は 24 度だった。一次発酵の湿度は 65% だった。生地はよく膨らんだ。";
    await runSourceTopicStage([{ id: "note-1", title: "資料1", text }], deps);

    expect(docs.get("wiki:topic-1")?.wikiMeta?.passageContexts).toEqual([
      { sourceId: "note-0", passage: "塩は粉に対して 2% にした", before: "粉は 500 g。" },
      { sourceId: "note-1", passage: "一次発酵の湿度は 65% だった", before: "室温は 24 度だった。", after: "生地はよく膨らんだ。" },
    ]);
  });

  describe("題の名寄せ（新規作成を既存の改訂に回す）", () => {
    const mockRoute = (route: Record<string, unknown>) => {
      (global.fetch as any).mockImplementation(async (url: string) => {
        if (String(url).includes("/route-topics")) return { ok: true, json: async () => route };
        if (String(url).includes("/revise-topic")) return { ok: true, json: async () => ({ body: "## 定義\n新本文[[source:note-1]]" }) };
        throw new Error(`unexpected fetch: ${url}`);
      });
    };
    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料1", text: "本文1" }];

    it("「の」違いの create は既存の update に回る", async () => {
      const { deps, docs } = makeSourceDeps({ existingTopicRefs: [{ id: "topic-1", title: "生地一次発酵" }] });
      docs.set("wiki:topic-1", makeSourceTopicDoc("生地一次発酵", "## 定義\n旧本文", ["note-0"]));
      mockRoute({ update: [], create: ["生地の一次発酵"] });
      const result = await runSourceTopicStage(sources, deps);
      expect(result).toMatchObject({ created: 0, updated: 1, reroutedToExisting: 1, failed: 0 });
      expect(deps.handleCreateWikiFile).not.toHaveBeenCalled();
      expect(docs.get("wiki:topic-1")?.wikiMeta?.topicMarkdown).toContain("新本文");
    });

    it("曖昧（括弧書きが別の既存が 2 つ）なら create のまま", async () => {
      const { deps } = makeSourceDeps({
        existingTopicRefs: [
          { id: "t1", title: "BP (Baking Powder)" },
          { id: "t2", title: "BP（ベーカーズパーセント）" },
        ],
      });
      mockRoute({ update: [], create: ["BP"] });
      const result = await runSourceTopicStage(sources, deps);
      expect(result).toMatchObject({ created: 1, reroutedToExisting: 0 });
    });

    it("answer ページには寄せない", async () => {
      const { deps } = makeSourceDeps({ existingTopicRefs: [{ id: "a1", title: "生地一次発酵", kind: "answer" }] });
      mockRoute({ update: [], create: ["生地の一次発酵"] });
      const result = await runSourceTopicStage(sources, deps);
      expect(result).toMatchObject({ created: 1, reroutedToExisting: 0 });
    });

    it("create の中の重複は 1 件になる", async () => {
      const { deps } = makeSourceDeps();
      mockRoute({ update: [], create: ["生地の一次発酵", "生地一次発酵"] });
      const result = await runSourceTopicStage(sources, deps);
      expect(result).toMatchObject({ created: 1, reroutedToExisting: 0 });
    });
  });

  describe("rerouteSameTitleCreates", () => {
    it("createTypes を未分類の寄せ先の types に流す（種類があれば上書きしない）", () => {
      const route = { update: [], create: ["生地の一次発酵", "別の話の例"], createTypes: { "生地の一次発酵": "concept" as const }, types: {} };
      const out = rerouteSameTitleCreates(route, [{ id: "t1", title: "生地一次発酵" }]);
      expect(out.route.update).toEqual(["t1"]);
      expect(out.route.create).toEqual(["別の話の例"]);
      expect(out.route.types).toEqual({ t1: "concept" });
      const typed = rerouteSameTitleCreates(route, [{ id: "t1", title: "生地一次発酵", topicType: "method" as const }]);
      expect(typed.route.types).toEqual({});
    });
  });

  it("改訂した本文の言語（deps.locale）を保存言語に記録する（前の保存言語を残さない）", async () => {
    const { deps, docs } = makeSourceDeps({
      locale: "en",
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック" }],
      resolveSource: vi.fn(async (id: string) => (id === "note-0" ? { title: "旧資料", text: "旧資料の本文" } : undefined)),
    });
    const prior = makeSourceTopicDoc("既存トピック", "## 定義\n旧本文[[source:note-0]]", ["note-0"]);
    prior.wikiMeta!.language = "ja";
    docs.set("wiki:topic-1", prior);

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## Definition\nNew body[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    await runSourceTopicStage([{ id: "note-1", title: "資料1", text: "本文1" }], deps);
    expect(docs.get("wiki:topic-1")?.wikiMeta?.language).toBe("en");
  });

  it("長い資料で既存トピックを改訂したときも、書き直した言語を保存言語に記録する（窓をまたぐ保存）", async () => {
    const { deps, docs } = makeSourceDeps({
      locale: "en",
      surveySource: vi.fn(async () => "survey"),
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック" }],
      resolveSource: vi.fn(async (id: string) => (id === "note-0" ? { title: "旧資料", text: "旧資料の本文" } : undefined)),
    });
    const prior = makeSourceTopicDoc("既存トピック", "## 定義\n旧本文[[source:note-0]]", ["note-0"]);
    prior.wikiMeta!.language = "ja";
    docs.set("wiki:topic-1", prior);
    let reviseCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        reviseCalls++;
        return { ok: true, json: async () => ({ body: `## Definition\nBody ${reviseCalls}[[source:note-1]]` }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    await runSourceTopicStage([{ id: "note-1", title: "長い資料", text: LONG_TEXT }], deps);
    expect(reviseCalls).toBeGreaterThan(1);
    expect(docs.get("wiki:topic-1")?.wikiMeta?.language).toBe("en");
  });

  it("resolveSourceTitle があれば、過去の資料に対して resolveSource（全文取得）を呼ばない", async () => {
    const resolveSource = vi.fn(async () => ({ title: "呼ばれてはいけない", text: "全文" }));
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック" }],
      resolveSource,
      resolveSourceTitle: vi.fn((id: string) => (id === "note-0" ? "軽量タイトル" : undefined)),
    });
    docs.set("wiki:topic-1", makeSourceTopicDoc("既存トピック", "## 定義\n旧本文[[source:note-0]]", ["note-0"]));

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n新本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料1", text: "本文1" }];
    const result = await runSourceTopicStage(sources, deps);

    expect(result).toMatchObject({ updated: 1, failed: 0 });
    expect(resolveSource).not.toHaveBeenCalledWith("note-0");
    const saved = docs.get("wiki:topic-1");
    expect(saved?.wikiMeta?.derivedFromNotes?.sort()).toEqual(["note-0", "note-1"]);
  });

  it("旧形式（知見由来）トピックが update に選ばれたら新形式へ移行する", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "topic-1", title: "旧トピック" }],
      resolveSource: vi.fn(async (id: string) => {
        if (id === "old-note-1") return { title: "旧資料", text: "旧資料の本文" };
        return undefined;
      }),
    });
    docs.set("wiki:topic-1", makeTopicDoc("topic-1", "旧トピック", ["claim-1"]));
    const claimDoc = makeClaimDoc("claim-1", "知見1");
    claimDoc.wikiMeta!.derivedFromNotes = ["old-note-1"];
    docs.set("wiki:claim-1", claimDoc);

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n組み直した本文" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "new-note-1", title: "新資料", text: "新資料の本文" }];
    const result = await runSourceTopicStage(sources, deps);

    expect(result).toMatchObject({ created: 0, updated: 1, migrated: 1, failed: 0 });
    const saved = docs.get("wiki:topic-1");
    expect(saved?.wikiMeta?.topicMarkdown).toBeDefined();
    expect(saved?.wikiMeta?.derivedFromNotes).toEqual(["old-note-1", "new-note-1"]);
  });

  it("route-topics の呼び出し自体が失敗すれば failed に数える", async () => {
    const { deps } = makeSourceDeps();
    (global.fetch as any).mockImplementation(async () => ({ ok: false, status: 500, text: async () => "{}" }));

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料", text: "本文" }];
    const result = await runSourceTopicStage(sources, deps);
    expect(result).toMatchObject({ created: 0, updated: 0, failed: 1 });
    expect(deps.log).toHaveBeenCalled();
  });

  it("振り分けがモデル未登録で断られたら、その理由（code 付き）を failureError に残す", async () => {
    const { deps } = makeSourceDeps();
    const refusal = { error: "No usable AI model was found.", code: "NO_MODEL_REGISTERED" };
    (global.fetch as any).mockImplementation(async () => ({
      ok: false, status: 400, json: async () => refusal, text: async () => JSON.stringify(refusal),
    }));

    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    expect(result).toMatchObject({ created: 0, updated: 0, failed: 1 });
    expect((result.failureError as Error & { code?: string }).code).toBe("NO_MODEL_REGISTERED");
  });

  it("改訂が断られたときも理由を残す（振り分けは通って新規作成の改訂で断られる）", async () => {
    const { deps } = makeSourceDeps();
    const refusal = { error: "No usable AI model was found.", code: "NO_MODEL_REGISTERED" };
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      return { ok: false, status: 400, json: async () => refusal, text: async () => JSON.stringify(refusal) };
    });

    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    expect(result).toMatchObject({ created: 0, failed: 1 });
    expect((result.failureError as Error & { code?: string }).code).toBe("NO_MODEL_REGISTERED");
  });

  it("先に code の無い失敗が残っていても、あとから来たモデル未登録の断りに置き換える（直せる原因を見せる）", async () => {
    const { deps } = makeSourceDeps();
    const refusal = { error: "No usable AI model was found.", code: "NO_MODEL_REGISTERED" };
    let calls = 0;
    (global.fetch as any).mockImplementation(async () => {
      calls++;
      if (calls === 1) return { ok: false, status: 502, text: async () => "Bad gateway" };
      return { ok: false, status: 400, json: async () => refusal, text: async () => JSON.stringify(refusal) };
    });

    const result = await runSourceTopicStage([
      { id: "note-1", title: "資料1", text: "本文1" },
      { id: "note-2", title: "資料2", text: "本文2" },
    ], deps);
    expect(result).toMatchObject({ failed: 2 });
    expect((result.failureError as Error & { code?: string }).code).toBe("NO_MODEL_REGISTERED");
  });

  it("先にモデル未登録の断りが残っていれば、あとの code の無い失敗では置き換えない", async () => {
    const { deps } = makeSourceDeps();
    const refusal = { error: "No usable AI model was found.", code: "NO_MODEL_REGISTERED" };
    let calls = 0;
    (global.fetch as any).mockImplementation(async () => {
      calls++;
      if (calls === 1) return { ok: false, status: 400, json: async () => refusal, text: async () => JSON.stringify(refusal) };
      return { ok: false, status: 502, text: async () => "Bad gateway" };
    });

    const result = await runSourceTopicStage([
      { id: "note-1", title: "資料1", text: "本文1" },
      { id: "note-2", title: "資料2", text: "本文2" },
    ], deps);
    expect(result).toMatchObject({ failed: 2 });
    expect((result.failureError as Error & { code?: string }).code).toBe("NO_MODEL_REGISTERED");
  });

  it("失敗が無ければ failureError は入らない", async () => {
    const { deps } = makeSourceDeps();
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      return { ok: true, json: async () => ({ body: "## 定義\n本文[[source:note-1]]" }) };
    });

    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    expect(result).toMatchObject({ created: 1, failed: 0 });
    expect(result.failureError).toBeUndefined();
  });

  it("今回の資料を既に引用済みのトピックは、ルーターの update に無くても改訂対象に含める", async () => {
    const { deps, docs } = makeSourceDeps({
      // ルーターはこのトピックを返さない（見落とし）が、sourceIds で既に引用済みと分かる。
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック", sourceIds: ["note-1"] }],
    });
    docs.set("wiki:topic-1", makeSourceTopicDoc("既存トピック", "## 定義\n旧本文[[source:note-1]]", ["note-1"]));

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n更新後の本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料タイトル（更新後）", text: "更新後の本文" }];
    const result = await runSourceTopicStage(sources, deps);

    expect(result).toMatchObject({ created: 0, updated: 1, failed: 0 });
    const saved = docs.get("wiki:topic-1");
    expect(saved?.wikiMeta?.topicMarkdown).toContain("更新後の本文");
  });

  // レビュー確認用: surveySource が deps に渡されていても、窓 1 枚（4,000 字以下）の
  // 資料では呼ばれないこと・fetch も route-topics 1 回 + revise-topic 1 回だけであること。
  // decision 2「窓 1 枚に収まる資料は今と完全に同じ動き」を fetch 呼び出し回数で確認する。
  it("窓 1 枚の資料は surveySource が渡されていても呼ばれず、fetch も route 1 回 + revise 1 回だけ", async () => {
    const surveySource = vi.fn(async () => "見取り図テキスト");
    const { deps } = makeSourceDeps({ surveySource });

    let fetchCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      fetchCalls++;
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "短い資料", text: "短い本文" }];
    await runSourceTopicStage(sources, deps);

    expect(surveySource).not.toHaveBeenCalled();
    expect(fetchCalls).toBe(2); // route-topics 1 回 + revise-topic 1 回
    expect(deps.handleCreateWikiFile).toHaveBeenCalledTimes(1);
    expect(deps.handleSaveWikiFile).not.toHaveBeenCalled(); // 新規作成のみ・改訂保存は別経路
  });

  // ── 窓分割（複数窓）── splitIntoWindows は 4,000 字超で複数窓に分ける。
  // ここでは長文を作り、見取り図・窓ごとの route/revise・保存回数を検証する。
  const LONG_TEXT = "あ".repeat(5000); // 窓 4,000 字・重ね 400 字なので窓 2 枚になる

  it("4,000 字を超える資料は見取り図 1 回 + 窓ごとの振り分け・改訂が呼ばれ、保存は 1 回", async () => {
    const surveySource = vi.fn(async () => "見取り図テキスト");
    const { deps, docs } = makeSourceDeps({ surveySource });

    let routeCalls = 0;
    let reviseCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        routeCalls++;
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      if (String(url).includes("/revise-topic")) {
        reviseCalls++;
        return { ok: true, json: async () => ({ body: `## 定義\n本文${reviseCalls}[[source:note-1]]` }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "長い資料", text: LONG_TEXT }];
    const result = await runSourceTopicStage(sources, deps);

    expect(surveySource).toHaveBeenCalledTimes(1);
    expect(routeCalls).toBe(2); // 窓ごとに 1 回
    expect(reviseCalls).toBe(2); // 窓 1: 新規作成 / 窓 2: 同名を更新として改訂
    expect(result.created).toBe(1);
    expect(deps.handleCreateWikiFile).toHaveBeenCalledTimes(1);
    // 作成後、窓 2 でさらに改訂されたので保存が 1 回だけ追加で走る（作成の保存とは別）
    expect(deps.handleSaveWikiFile).toHaveBeenCalledTimes(1);
    const created = docs.get(`wiki:${result.createdTopics[0].id}`);
    expect(created?.wikiMeta?.topicMarkdown).toContain("本文2");
  });

  // レビュー確認用: 窓 1 枚目で新規作成したトピックの id が、窓 2 枚目の route-topics 呼び出しの
  // existingTopics に実際に含まれること（decision 5「作成後は existingRefs に加える」の直接確認）。
  it("窓 1 枚目で新規作成したトピックは、窓 2 枚目の route-topics の existingTopics に含まれる", async () => {
    const { deps } = makeSourceDeps();

    const routeRequestBodies: any[] = [];
    let createdTopicId: string | undefined;
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      if (String(url).includes("/route-topics")) {
        const parsedBody = JSON.parse(init.body);
        routeRequestBodies.push(parsedBody);
        // 窓 1 枚目（existingTopics に無題トピックが無い）は新規作成、窓 2 枚目は同じ名前を返す
        // （実装側が createdNames で二重作成せず、existingTopics 経由の存在確認とは別経路で
        // 重複を防いでいることは既存テストで確認済み。ここでは existingTopics の中身を見る）。
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    (deps.handleCreateWikiFile as any).mockImplementation(async (doc: GraphiumDocument) => {
      createdTopicId = "new-topic-0";
      return createdTopicId;
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "長い資料", text: LONG_TEXT }];
    await runSourceTopicStage(sources, deps);

    expect(routeRequestBodies).toHaveLength(2);
    // 窓 1 枚目: まだ作成前なので existingTopics に含まれない
    expect(routeRequestBodies[0].existingTopics.map((t: any) => t.id)).not.toContain(createdTopicId);
    // 窓 2 枚目: 窓 1 枚目で作成済みの id が existingTopics に含まれる
    expect(routeRequestBodies[1].existingTopics.map((t: any) => t.id)).toContain(createdTopicId);
  });

  it("窓が複数のとき、2 枚目以降の窓では previouslyCited が false になる", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック", sourceIds: ["note-1"] }],
    });
    docs.set("wiki:topic-1", makeSourceTopicDoc("既存トピック", "## 定義\n旧本文[[source:note-1]]", ["note-1"]));

    const sentBodies: any[] = [];
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        sentBodies.push(JSON.parse(init.body));
        return { ok: true, json: async () => ({ body: "## 定義\n更新後の本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料（更新後）", text: LONG_TEXT }];
    await runSourceTopicStage(sources, deps);

    expect(sentBodies).toHaveLength(2);
    expect(sentBodies[0].previouslyCited).toBe(true); // 1 枚目: 実行前から引用済み
    expect(sentBodies[1].previouslyCited).toBeFalsy(); // 2 枚目以降は立てない
  });

  it("窓 2 枚目で中断されたら、そこで止まり 1 枚目までの本文が保存される", async () => {
    const { deps, docs } = makeSourceDeps();
    const controller = new AbortController();

    let reviseCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      if (String(url).includes("/revise-topic")) {
        reviseCalls++;
        // 窓 1 枚目の改訂が終わった直後に中断を発行する（窓ループの先頭で検出される）。
        if (reviseCalls === 1) controller.abort();
        return { ok: true, json: async () => ({ body: `## 定義\n窓${reviseCalls}の本文[[source:note-1]]` }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "長い資料", text: LONG_TEXT }];
    const result = await runSourceTopicStage(sources, { ...deps, signal: controller.signal });

    expect(reviseCalls).toBe(1); // 窓 2 枚目には入らない
    expect(result.created).toBe(1);
    const created = docs.get(`wiki:${result.createdTopics[0].id}`);
    expect(created?.wikiMeta?.topicMarkdown).toContain("窓1の本文");
  });

  it("中断は失敗に数えない（実行中の振り分けが AbortError で落ちても failed は増えない）", async () => {
    const { deps } = makeSourceDeps();
    const controller = new AbortController();

    let routeCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        routeCalls++;
        if (routeCalls === 1) return { ok: true, json: async () => ({ update: [], create: [] }) };
        // 2 枚目の窓の振り分け中にユーザーが停止した状況（fetch が AbortError で落ちる）。
        controller.abort();
        throw new DOMException("aborted", "AbortError");
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "長い資料", text: LONG_TEXT }];
    const result = await runSourceTopicStage(sources, { ...deps, signal: controller.signal });

    expect(result.failed).toBe(0);
    expect(routeCalls).toBe(2); // 2 枚目で止まり、3 枚目には進まない
  });

  it("窓 1 枚の資料でも、振り分け・改訂の fetch に中断シグナルを渡す", async () => {
    const { deps } = makeSourceDeps();
    const controller = new AbortController();
    const signals: { url: string; signal: unknown }[] = [];
    // 改訂は呼び出し 1 回ごとの上限時間を重ねた派生シグナル（reviseTopicFromSource）なので、
    // 外のシグナルで中断すると、呼び出し中の派生側も中断されることを fetch の中で見る
    let reviseRelayed: boolean | null = null;
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      signals.push({ url: String(url), signal: init?.signal });
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      if (String(url).includes("/revise-topic")) {
        const s = init?.signal as AbortSignal;
        expect(s).toBeInstanceOf(AbortSignal);
        expect(s.aborted).toBe(false);
        controller.abort();
        reviseRelayed = s.aborted;
        return { ok: true, json: async () => ({ body: "## 定義\n本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "短い資料", text: "短い本文" }];
    await runSourceTopicStage(sources, { ...deps, signal: controller.signal });

    expect(signals.map((s) => s.url.split("/").pop())).toEqual(["route-topics", "revise-topic"]);
    // 振り分けも、呼び出し 1 回ごとの上限時間を重ねた派生シグナル（routeTopicsForSource）。
    // 外のシグナルの中継は wiki-service.routing-timeout.test.ts で確かめている
    expect(signals[0].signal).toBeInstanceOf(AbortSignal);
    expect(reviseRelayed).toBe(true);
  });

  it("窓 1 枚の資料を処理中に停止したら、次の資料に入らず失敗にも数えない", async () => {
    const { deps } = makeSourceDeps();
    const controller = new AbortController();
    const routedSources: string[] = [];
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      if (String(url).includes("/route-topics")) {
        routedSources.push(JSON.parse(init.body).source.id);
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      if (String(url).includes("/revise-topic")) {
        // 1 本目の資料の改訂中にユーザーが停止した状況（fetch が AbortError で落ちる）
        controller.abort();
        throw new DOMException("aborted", "AbortError");
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [
      { id: "note-1", title: "短い資料 1", text: "短い本文 1" },
      { id: "note-2", title: "短い資料 2", text: "短い本文 2" },
    ];
    const result = await runSourceTopicStage(sources, { ...deps, signal: controller.signal });

    expect(routedSources).toEqual(["note-1"]);
    expect(result.failed).toBe(0);
    expect(result.failureError).toBeUndefined();
    expect(result.created).toBe(0);
  });

  it("窓が複数トピックに振り分けられても、改訂回数は窓ごとに route が返したトピック分だけ", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [
        { id: "topic-a", title: "トピックA" },
        { id: "topic-b", title: "トピックB" },
      ],
    });
    docs.set("wiki:topic-a", makeSourceTopicDoc("トピックA", "## 定義\nA旧本文", []));
    docs.set("wiki:topic-b", makeSourceTopicDoc("トピックB", "## 定義\nB旧本文", []));

    let routeCalls = 0;
    let reviseCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        routeCalls++;
        // 窓 1 は topic-a だけ、窓 2 は topic-a・topic-b 両方を返す
        // （もし窓数×トピック数で回るなら 2×2=4 回になるはずが、そうならないことを確認する）。
        return routeCalls === 1
          ? { ok: true, json: async () => ({ update: ["topic-a"], create: [] }) }
          : { ok: true, json: async () => ({ update: ["topic-a", "topic-b"], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        // 同じ窓の改訂は同時に走るので、何番目の呼び出しかは json() の時点ではなく受け付けた時点で確定させる
        const n = ++reviseCalls;
        return { ok: true, json: async () => ({ body: `## 定義\n改訂${n}` }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料", text: LONG_TEXT }];
    const result = await runSourceTopicStage(sources, deps);

    // 窓 1: topic-a のみ改訂（1 回）/ 窓 2: topic-a・topic-b を改訂（2 回）= 合計 3 回。
    // 窓数×トピック数（2×2=4）にはならない — 窓ごとに route が実際に返した分だけ。
    expect(reviseCalls).toBe(3);
    expect(result.updated).toBe(2); // topic-a・topic-b それぞれ 1 回だけ保存（窓ごとではない）
    expect(deps.handleSaveWikiFile).toHaveBeenCalledTimes(2);
    const savedA = docs.get("wiki:topic-a");
    expect(savedA?.wikiMeta?.topicMarkdown).toContain("改訂2"); // 最終窓（窓2）の本文が保存される
  });

  it("引用済みトピックの改訂では、previouslyCited フラグ付きでユーザーメッセージに再確認の指示が入る", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック", sourceIds: ["note-1"] }],
    });
    docs.set("wiki:topic-1", makeSourceTopicDoc("既存トピック", "## 定義\n旧本文[[source:note-1]]", ["note-1"]));

    let sentBody: any;
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        sentBody = JSON.parse(init.body);
        return { ok: true, json: async () => ({ body: "## 定義\n更新後の本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料タイトル（更新後）", text: "更新後の本文" }];
    await runSourceTopicStage(sources, deps);

    expect(sentBody.previouslyCited).toBe(true);
  });

  it("answer（回答ページ）はルーターに渡す既存一覧に kind: answer 付きで載る", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "answer-1", title: "この現象はなぜ起きますか？", kind: "answer" }],
    });
    docs.set("wiki:answer-1", makeSourceAnswerDoc("この現象はなぜ起きますか？", "## 回答\n本文[[source:note-0]]", ["note-0"]));

    let routeBody: any;
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      if (String(url).includes("/route-topics")) {
        routeBody = JSON.parse(init.body);
        return { ok: true, json: async () => ({ update: [], create: [] }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "新しい資料", text: "新しい資料の本文" }];
    await runSourceTopicStage(sources, deps);

    expect(routeBody.existingTopics).toEqual([
      expect.objectContaining({ id: "answer-1", kind: "answer" }),
    ]);
  });

  it("引用済みの answer は、ルーターが update に選ばなくても改訂対象に含める（トピックと同じ規則）", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "answer-1", title: "問い", sourceIds: ["note-1"], kind: "answer" }],
    });
    docs.set("wiki:answer-1", makeSourceAnswerDoc("問い", "## 回答\n旧本文[[source:note-1]]", ["note-1"]));

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: [] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 回答\n更新後の本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料（更新後）", text: "更新後の本文" }];
    const result = await runSourceTopicStage(sources, deps);

    expect(result).toMatchObject({ created: 0, updated: 1, failed: 0 });
    const saved = docs.get("wiki:answer-1");
    expect(saved?.wikiMeta?.kind).toBe("answer");
    expect(saved?.wikiMeta?.topicMarkdown).toContain("更新後の本文");
  });

  it("新規作成（route-topics の create）では answer は作られない — 常に topic として作る", async () => {
    const { deps } = makeSourceDeps();
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: [], create: ["新しい話題"] }) };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const sources: SourceTopicStageInput[] = [{ id: "note-1", title: "資料", text: "本文" }];
    await runSourceTopicStage(sources, deps);

    const [createdDoc] = (deps.handleCreateWikiFile as any).mock.calls[0];
    expect(createdDoc.wikiMeta.kind).toBe("topic");
  });

  // ── 同じ窓の改訂は同時に走る（窓どうし・資料どうしは直列のまま）──

  /** revise-topic の fetch を「解決を手で待たせる」形にし、同時に走っている本数を数える */
  function makeGatedReviseFetch(route: (routeCall: number) => { update: string[]; create: string[]; omittedTopics?: number }) {
    let routeCalls = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const pending: (() => void)[] = [];
    const routeInFlightSnapshots: number[] = [];
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        routeCalls++;
        // 振り分けが始まった時点で改訂が走っていないこと（窓どうしの直列）を記録する
        routeInFlightSnapshots.push(inFlight);
        const r = route(routeCalls);
        return { ok: true, json: async () => r };
      }
      if (String(url).includes("/revise-topic")) {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise<void>((resolve) => pending.push(resolve));
        inFlight--;
        return { ok: true, json: async () => ({ body: "## 定義\n改訂済み" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    /** 待たせている改訂をすべて解決する（新しく積まれた分も、無くなるまで繰り返す） */
    const releaseAll = async () => {
      for (let i = 0; i < 50; i++) {
        await new Promise((r) => setTimeout(r, 0));
        while (pending.length > 0) pending.shift()!();
      }
    };
    return { releaseAll, get maxInFlight() { return maxInFlight; }, routeInFlightSnapshots };
  }

  it("窓 1 枚の資料: 振り分けが返した話題の改訂は TOPIC_REVISE_CONCURRENCY 本まで同時に走る", async () => {
    const ids = ["t1", "t2", "t3", "t4", "t5", "t6"];
    const { deps, docs } = makeSourceDeps({ existingTopicRefs: ids.map((id) => ({ id, title: `話題 ${id}` })) });
    for (const id of ids) docs.set(`wiki:${id}`, makeSourceTopicDoc(`話題 ${id}`, "## 定義\n旧本文", []));
    const gate = makeGatedReviseFetch(() => ({ update: ids, create: [] }));

    const run = runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    await gate.releaseAll();
    const result = await run;

    expect(TOPIC_REVISE_CONCURRENCY).toBe(4);
    expect(gate.maxInFlight).toBe(TOPIC_REVISE_CONCURRENCY);
    expect(result).toMatchObject({ updated: 6, failed: 0 });
    expect(deps.handleSaveWikiFile).toHaveBeenCalledTimes(6);
  });

  it("改訂のモデルの同時数 2 なら、改訂は同時 2 本まで（窓 1 枚）", async () => {
    const ids = ["t1", "t2", "t3", "t4", "t5"];
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: ids.map((id) => ({ id, title: `話題 ${id}` })),
      resolveReviseParallel: async () => 2,
    });
    for (const id of ids) docs.set(`wiki:${id}`, makeSourceTopicDoc(`話題 ${id}`, "## 定義\n旧本文", []));
    const gate = makeGatedReviseFetch(() => ({ update: ids, create: [] }));

    const run = runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    await gate.releaseAll();
    const result = await run;

    expect(gate.maxInFlight).toBe(2);
    expect(result).toMatchObject({ updated: 5, failed: 0 });
  });

  it("同時数 2 なら、複数窓でも新規作成側も同時 2 本まで。omittedTopics は最大値が結果に載る", async () => {
    const ids = ["t1", "t2"];
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: ids.map((id) => ({ id, title: `話題 ${id}` })),
      resolveReviseParallel: async () => 2,
    });
    for (const id of ids) docs.set(`wiki:${id}`, makeSourceTopicDoc(`話題 ${id}`, "## 定義\n旧本文", []));
    const gate = makeGatedReviseFetch((n) => ({ update: [], create: ["新1", "新2", "新3", "新4", `新${n}x`], omittedTopics: n === 1 ? 7 : 3 }));

    const run = runSourceTopicStage([{ id: "note-1", title: "資料", text: LONG_TEXT }], deps);
    await gate.releaseAll();
    const result = await run;

    expect(gate.maxInFlight).toBe(2);
    expect(result.omittedExistingTopics).toBe(7);
  });

  it("新規作成だけの窓 1 枚でも、同時数 2 なら同時 2 本まで", async () => {
    const { deps } = makeSourceDeps({ resolveReviseParallel: async () => 2 });
    const gate = makeGatedReviseFetch(() => ({ update: [], create: ["新1", "新2", "新3", "新4"] }));
    const run = runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    await gate.releaseAll();
    await run;
    expect(gate.maxInFlight).toBe(2);
  });

  it("同時数が分からない（undefined）・調べで例外のときは 4 本", async () => {
    for (const resolveReviseParallel of [async () => undefined, async () => { throw new Error("x"); }]) {
      const ids = ["t1", "t2", "t3", "t4", "t5"];
      const { deps, docs } = makeSourceDeps({ existingTopicRefs: ids.map((id) => ({ id, title: `話題 ${id}` })), resolveReviseParallel });
      for (const id of ids) docs.set(`wiki:${id}`, makeSourceTopicDoc(`話題 ${id}`, "## 定義\n旧本文", []));
      const gate = makeGatedReviseFetch(() => ({ update: ids, create: [] }));
      const run = runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
      await gate.releaseAll();
      await run;
      expect(gate.maxInFlight).toBe(4);
    }
  });

  it("omittedTopics が無ければ omittedExistingTopics も付かない", async () => {
    const { deps } = makeSourceDeps();
    const gate = makeGatedReviseFetch(() => ({ update: [], create: [] }));
    const run = runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    await gate.releaseAll();
    expect((await run).omittedExistingTopics).toBeUndefined();
  });

  it("reviseConcurrency: 1 なら従来どおり 1 本ずつ", async () => {
    const ids = ["t1", "t2", "t3"];
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: ids.map((id) => ({ id, title: `話題 ${id}` })),
      reviseConcurrency: 1,
    });
    for (const id of ids) docs.set(`wiki:${id}`, makeSourceTopicDoc(`話題 ${id}`, "## 定義\n旧本文", []));
    const gate = makeGatedReviseFetch(() => ({ update: ids, create: [] }));

    const run = runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    await gate.releaseAll();
    const result = await run;

    expect(gate.maxInFlight).toBe(1);
    expect(result).toMatchObject({ updated: 3, failed: 0 });
  });

  it("窓が複数でも、次の窓の振り分けは前の窓の改訂がすべて終わってから始まる（窓どうしは直列）", async () => {
    const ids = ["t1", "t2", "t3"];
    const { deps, docs } = makeSourceDeps({ existingTopicRefs: ids.map((id) => ({ id, title: `話題 ${id}` })) });
    for (const id of ids) docs.set(`wiki:${id}`, makeSourceTopicDoc(`話題 ${id}`, "## 定義\n旧本文", []));
    const gate = makeGatedReviseFetch(() => ({ update: ids, create: [] }));

    const run = runSourceTopicStage([{ id: "note-1", title: "資料", text: LONG_TEXT }], deps);
    await gate.releaseAll();
    const result = await run;

    // 窓 2 枚 → 振り分け 2 回。どちらの振り分けの時点でも改訂は走っていない
    expect(gate.routeInFlightSnapshots).toEqual([0, 0]);
    expect(gate.maxInFlight).toBe(3);
    expect(result).toMatchObject({ updated: 3, failed: 0 });
    // 保存は資料の最後に話題ごとに 1 回
    expect(deps.handleSaveWikiFile).toHaveBeenCalledTimes(3);
  });

  it("振り分けが同じ新規名を重複して返しても、同時に走らせて 2 枚作らない", async () => {
    const { deps } = makeSourceDeps();
    const gate = makeGatedReviseFetch(() => ({ update: [], create: ["新話題", "新話題"] }));

    const run = runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    await gate.releaseAll();
    const result = await run;

    expect(result).toMatchObject({ created: 1, failed: 0 });
    expect(deps.handleCreateWikiFile).toHaveBeenCalledTimes(1);
  });
});

describe("rebuildTopicFromSources", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("資料本文が取得できない id は飛ばして件数を返す", async () => {
    const { docs } = makeSourceDeps();
    docs.set("wiki:topic-1", makeSourceTopicDoc("トピック", "", []));
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n本文" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const resolveSource = vi.fn(async (id: string) => (id === "ok-note" ? { title: "資料", text: "本文" } : undefined));
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      resolveSource,
      locale: "ja",
      knowledgeSchema: "schema",
      log: vi.fn(),
    };

    const result = await rebuildTopicFromSources("topic-1", ["missing-note", "ok-note"], deps);
    expect(result).toMatchObject({ rebuilt: true, sourcesUsed: 1, sourcesSkipped: 1 });
    expect(docs.get("wiki:topic-1")?.wikiMeta?.derivedFromNotes).toEqual(["ok-note"]);
  });

  // レビュー確認用: 資料本文が 4,000 字を超えたら rebuildTopicFromSources 自身も
  // splitIntoWindows を通し、見取り図 1 回 + 窓ごとの改訂を重ね、保存はトピック全体で 1 回だけ
  // であること（作業 G 「既存の rebuildTopicFromSources も同じ窓分割を通す」の確認）。
  it("長い資料は見取り図 1 回 + 窓ごとの改訂を重ね、保存は 1 回だけ", async () => {
    const { docs } = makeSourceDeps();
    docs.set("wiki:topic-1", makeSourceTopicDoc("トピック", "", []));
    docs.get("wiki:topic-1")!.wikiMeta!.language = "en";
    const longText = "あ".repeat(5000); // 窓 2 枚になる

    let reviseCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        reviseCalls++;
        return { ok: true, json: async () => ({ body: `## 定義\n改訂${reviseCalls}[[source:note-1]]` }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const surveySource = vi.fn(async () => "見取り図テキスト");
    const handleSaveWikiFile = vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
      docs.set(`wiki:${wikiId}`, doc);
      return true;
    });
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile,
      resolveSource: vi.fn(async () => ({ title: "長い資料", text: longText })),
      surveySource,
      locale: "ja",
      knowledgeSchema: "schema",
      log: vi.fn(),
    };

    const result = await rebuildTopicFromSources("topic-1", ["note-1"], deps);

    expect(surveySource).toHaveBeenCalledTimes(1);
    expect(reviseCalls).toBe(2); // 窓ごとに改訂を重ねる
    expect(handleSaveWikiFile).toHaveBeenCalledTimes(1); // 保存はトピック全体で 1 回だけ
    expect(result).toMatchObject({ rebuilt: true, sourcesUsed: 1, sourcesSkipped: 0 });
    expect(docs.get("wiki:topic-1")?.wikiMeta?.topicMarkdown).toContain("改訂2"); // 最終窓の本文
    expect(docs.get("wiki:topic-1")?.wikiMeta?.language).toBe("ja"); // 書き直した言語（deps.locale）を記録する
  });

  // 1 窓目の改訂のあとで中断する共通の準備
  const setupAbortAfterFirstWindow = () => {
    const { docs } = makeSourceDeps();
    docs.set("wiki:topic-1", makeSourceTopicDoc("トピック", "", []));
    const controller = new AbortController();
    let reviseCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        reviseCalls++;
        controller.abort(); // 1 窓目の改訂が返った直後に中断
        return { ok: true, json: async () => ({ body: `## 定義\n改訂${reviseCalls}` }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    const handleSaveWikiFile = vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
      docs.set(`wiki:${wikiId}`, doc);
      return true;
    });
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile,
      resolveSource: vi.fn(async () => ({ title: "長い資料", text: "あ".repeat(5000) })), // 窓 2 枚
      locale: "ja",
      knowledgeSchema: "schema",
      signal: controller.signal,
      log: vi.fn(),
    };
    return { deps, handleSaveWikiFile };
  };

  it("discardOnAbort 指定で中断したら、途中の本文を保存せず aborted: true を返す", async () => {
    const { deps, handleSaveWikiFile } = setupAbortAfterFirstWindow();
    const result = await rebuildTopicFromSources("topic-1", ["note-1"], { ...deps, discardOnAbort: true });
    expect(handleSaveWikiFile).not.toHaveBeenCalled();
    expect(result).toEqual({ rebuilt: false, sourcesUsed: 0, sourcesSkipped: 1, aborted: true });
  });

  it("discardOnAbort 無指定の中断は、従来どおり途中までの本文を保存する", async () => {
    const { deps, handleSaveWikiFile } = setupAbortAfterFirstWindow();
    const result = await rebuildTopicFromSources("topic-1", ["note-1"], deps);
    expect(handleSaveWikiFile).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ rebuilt: true, sourcesUsed: 1 });
    expect(result.aborted).toBeUndefined();
  });

  it("どの資料も解決できなければ rebuilt: false", async () => {
    const { docs } = makeSourceDeps();
    docs.set("wiki:topic-1", makeSourceTopicDoc("トピック", "", []));
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async () => true),
      resolveSource: vi.fn(async () => undefined),
      locale: "ja",
      knowledgeSchema: "schema",
    };
    const result = await rebuildTopicFromSources("topic-1", ["a", "b"], deps);
    expect(result).toEqual({ rebuilt: false, sourcesUsed: 0, sourcesSkipped: 2 });
  });

  it("改訂が断られて作り直せなかったら、その理由を failureError に残す", async () => {
    const { docs } = makeSourceDeps();
    docs.set("wiki:topic-1", makeSourceTopicDoc("トピック", "## 定義\n旧本文", ["a"]));
    const refusal = { error: "No usable AI model was found.", code: "NO_MODEL_REGISTERED" };
    (global.fetch as any).mockImplementation(async () => ({
      ok: false, status: 400, json: async () => refusal, text: async () => JSON.stringify(refusal),
    }));
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async () => true),
      resolveSource: vi.fn(async () => ({ title: "資料A", text: "本文" })),
      locale: "ja",
      knowledgeSchema: "schema",
    };
    const result = await rebuildTopicFromSources("topic-1", ["a"], deps);
    expect(result).toMatchObject({ rebuilt: false, sourcesUsed: 0, sourcesSkipped: 1 });
    expect((result.failureError as Error & { code?: string }).code).toBe("NO_MODEL_REGISTERED");
  });

  it("一部の資料だけ断られて作り直せたときも、飛ばした件数と理由を返す", async () => {
    const { docs } = makeSourceDeps();
    docs.set("wiki:topic-1", makeSourceTopicDoc("トピック", "## 定義\n旧本文", ["a", "b"]));
    const refusal = { error: "Provider API error (429): rate limited" };
    let calls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).endsWith("/model-capacity")) return { ok: true, json: async () => ({}) };
      calls++;
      if (calls === 1) return { ok: false, status: 429, json: async () => refusal, text: async () => JSON.stringify(refusal) };
      return { ok: true, json: async () => ({ body: "## 定義\n資料Bから組み直した本文" }) };
    });
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async () => true),
      resolveSource: vi.fn(async (id: string) => ({ title: `資料${id.toUpperCase()}`, text: "本文" })),
      locale: "ja",
      knowledgeSchema: "schema",
    };
    const result = await rebuildTopicFromSources("topic-1", ["a", "b"], deps);
    expect(result).toMatchObject({ rebuilt: true, sourcesUsed: 1, sourcesSkipped: 1 });
    expect((result.failureError as Error).message).toBe("Provider API error (429): rate limited");
  });

  it("ユーザーの停止（AbortError）は失敗の理由に残さない", async () => {
    const { docs } = makeSourceDeps();
    docs.set("wiki:topic-1", makeSourceTopicDoc("トピック", "## 定義\n旧本文", ["a"]));
    (global.fetch as any).mockImplementation(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async () => true),
      resolveSource: vi.fn(async () => ({ title: "資料A", text: "本文" })),
      locale: "ja",
      knowledgeSchema: "schema",
    };
    const result = await rebuildTopicFromSources("topic-1", ["a"], deps);
    expect(result.rebuilt).toBe(false);
    expect(result.failureError).toBeUndefined();
  });

  it("対象がトピックでなければ全件 skipped", async () => {
    const { docs } = makeSourceDeps();
    docs.set("wiki:claim-1", makeClaimDoc("claim-1", "知見"));
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async () => true),
      resolveSource: vi.fn(async () => ({ title: "t", text: "x" })),
      locale: "ja",
      knowledgeSchema: "schema",
    };
    const result = await rebuildTopicFromSources("claim-1", ["a"], deps);
    expect(result).toEqual({ rebuilt: false, sourcesUsed: 0, sourcesSkipped: 1 });
  });

  it("answer（回答ページ）も組み直せる。kind は answer のまま保たれる", async () => {
    const { docs } = makeSourceDeps();
    docs.set("wiki:answer-1", makeSourceAnswerDoc("問い", "", []));
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 回答\n本文[[source:note-a]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      resolveSource: vi.fn(async () => ({ title: "資料", text: "本文" })),
      locale: "ja",
      knowledgeSchema: "schema",
    };
    const result = await rebuildTopicFromSources("answer-1", ["note-a"], deps);
    expect(result.rebuilt).toBe(true);
    expect(docs.get("wiki:answer-1")?.wikiMeta?.kind).toBe("answer");
  });
});

describe("planExistingTopicMerges", () => {
  // 空白差は normalizeTopicTitle 自体が同一視するため、ここでは助詞の有無のように
  // 正規化だけでは同一と判定されない表記ゆれを例にする（consolidate-topics が本領を発揮する対象）。
  const topics: ExistingTopicForMerge[] = [
    { id: "t1", title: "還元反応速度", memberClaimIds: ["c1"] },
    { id: "t2", title: "還元の反応速度", memberClaimIds: ["c2"] },
    { id: "t3", title: "Ti 置換の影響", memberClaimIds: ["c3"] },
  ];

  it("正式名に自己一致する話題を target に選ぶ", () => {
    const mapping = { "還元反応速度": "還元反応速度", "還元の反応速度": "還元反応速度" };
    const plan = planExistingTopicMerges(topics, mapping);
    expect(plan.get("t2")).toBe("t1");
    expect(plan.has("t1")).toBe(false);
    expect(plan.has("t3")).toBe(false);
  });

  it("mapping に無い話題（自身にしか一致しない）は統合対象にしない", () => {
    const mapping = { "還元反応速度": "還元反応速度" };
    const plan = planExistingTopicMerges(topics, mapping);
    expect(plan.size).toBe(0);
  });

  it("自己一致する話題が無ければ先頭を target に選ぶ", () => {
    const mapping = { "還元反応速度": "統合名", "還元の反応速度": "統合名" };
    const plan = planExistingTopicMerges(topics, mapping);
    expect(plan.get("t2")).toBe("t1");
  });
});

describe("consolidateExistingTopics", () => {
  const originalFetch = global.fetch;
  beforeEach(() => { global.fetch = vi.fn(); });
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  function makeMergeDeps(
    docs: Map<string, GraphiumDocument>,
    overrides: Partial<ConsolidateExistingTopicsDeps> = {},
  ): ConsolidateExistingTopicsDeps {
    return {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      handleDeleteWikiFile: vi.fn(async () => {}),
      resolveSource: vi.fn(async () => undefined),
      locale: "ja",
      knowledgeSchema: "schema",
      log: vi.fn(),
      ...overrides,
    };
  }

  it("既存話題が 2 件未満なら何もしない", async () => {
    const docs = new Map<string, GraphiumDocument>();
    const deps = makeMergeDeps(docs);
    const result = await consolidateExistingTopics([{ id: "t1", title: "話題", memberClaimIds: [] }], deps);
    expect(result).toEqual({ merged: 0, rebuilt: 0, failed: 0 });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("旧形式どうしの統合: 対応表に沿って吸収元の資料の和から rebuildTopicFromSources で組み直す", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "AI3V格子熱伝導率", ["c1"]));
    docs.set("wiki:t2", makeTopicDoc("t2", "AI3V 格子熱伝導率", ["c2"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    docs.set("wiki:c2", makeClaimDoc("c2", "知見2", ["t2"]));
    // 旧形式のメンバー知見は derivedFromNotes に資料 id を持つ（rebuildTopicFromSources が拾う）
    docs.get("wiki:c1")!.wikiMeta!.derivedFromNotes = ["s1"];
    docs.get("wiki:c2")!.wikiMeta!.derivedFromNotes = ["s2"];

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/consolidate-topics")) {
        return {
          ok: true,
          json: async () => ({ mapping: { "AI3V格子熱伝導率": "AI3V格子熱伝導率", "AI3V 格子熱伝導率": "AI3V格子熱伝導率" } }),
        };
      }
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "AI3V格子熱伝導率", memberClaimIds: ["c1"] },
      { id: "t2", title: "AI3V 格子熱伝導率", memberClaimIds: ["c2"] },
    ];
    const resolveSource = vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" }));
    const deps = makeMergeDeps(docs, { resolveSource });
    const result = await consolidateExistingTopics(existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, rebuilt: 1, failed: 0 });
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t2");
    // 吸収元(c2)の claim 側 topicIds が統合先(t1)へ retarget されている
    const c2 = docs.get("wiki:c2");
    expect(c2?.wikiMeta?.topicIds).toEqual(["t1"]);
    // 統合先(t1)は資料から組み直され、新形式へ移行している
    const t1 = docs.get("wiki:t1");
    expect(t1?.wikiMeta?.topicMarkdown).toBeDefined();
    expect(t1?.wikiMeta?.derivedFromNotes).toEqual(["s1", "s2"]);
  });

  it("consolidate-topics が失敗したら何もしない（統合は最適化であって必須ではない）", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "話題A", ["c1"]));
    docs.set("wiki:t2", makeTopicDoc("t2", "話題B", ["c2"]));

    (global.fetch as any).mockImplementation(async () => ({ ok: false, status: 500, text: async () => "{}" }));

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "話題A", memberClaimIds: ["c1"] },
      { id: "t2", title: "話題B", memberClaimIds: ["c2"] },
    ];
    const deps = makeMergeDeps(docs);
    const result = await consolidateExistingTopics(existingTopics, deps);

    expect(result).toMatchObject({ merged: 0, rebuilt: 0, failed: 0 });
    // 何もしないが、断られた理由は残す（呼び出し側が「統合 0 件」を完了として見せないように）
    expect(result.failureError).toBeInstanceOf(Error);
  });
});

describe("mergeTopicsExplicit", () => {
  // バナー・一覧・点検からの明示選択マージ。LLM（consolidate-topics）は呼ばない。
  const originalFetch = global.fetch;
  beforeEach(() => { global.fetch = vi.fn(); });
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  function makeMergeDeps(
    docs: Map<string, GraphiumDocument>,
    overrides: Partial<ConsolidateExistingTopicsDeps> = {},
  ): ConsolidateExistingTopicsDeps {
    return {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      handleDeleteWikiFile: vi.fn(async () => {}),
      resolveSource: vi.fn(async () => undefined),
      locale: "ja",
      knowledgeSchema: "schema",
      log: vi.fn(),
      ...overrides,
    };
  }

  it("旧形式を含む場合: consolidate-topics（LLM）を呼ばずに、資料から rebuildTopicFromSources で組み直す", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "焼結条件と粒成長", ["c1"]));
    docs.set("wiki:t2", makeTopicDoc("t2", "SPS 焼結の粒成長抑制", ["c2"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    docs.set("wiki:c2", makeClaimDoc("c2", "知見2", ["t2"]));
    docs.get("wiki:c1")!.wikiMeta!.derivedFromNotes = ["s1"];
    docs.get("wiki:c2")!.wikiMeta!.derivedFromNotes = ["s2"];

    const reviseBodies: any[] = [];
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      if (String(url).includes("/revise-topic")) {
        reviseBodies.push(JSON.parse(init.body));
        return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: ["c1"] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: ["c2"] },
    ];
    const resolveSource = vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" }));
    const deps = makeMergeDeps(docs, { resolveSource });
    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, rebuilt: 1, failed: 0 });
    // consolidate-topics は呼ばれない（明示選択のみ・モデル不要）
    expect(global.fetch).not.toHaveBeenCalledWith(expect.stringContaining("/consolidate-topics"), expect.anything());
    // 組み直しの改訂にも Knowledge Schema が届く（無いとサーバーが 400 で断る）
    expect(reviseBodies.length).toBeGreaterThan(0);
    for (const body of reviseBodies) expect(body.knowledgeSchema).toBe("schema");
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t2");
    const c2 = docs.get("wiki:c2");
    expect(c2?.wikiMeta?.topicIds).toEqual(["t1"]);
    const t1 = docs.get("wiki:t1");
    expect(t1?.wikiMeta?.topicMarkdown).toBeDefined();
    expect(t1?.wikiMeta?.derivedFromNotes).toEqual(["s1", "s2"]);
  });

  it("資料からの組み直しでも、送る直前に「参照しない」を確かめ、外れた資料は送らない", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "焼結条件と粒成長", ["c1"]));
    docs.set("wiki:t2", makeTopicDoc("t2", "SPS 焼結の粒成長抑制", ["c2"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    docs.set("wiki:c2", makeClaimDoc("c2", "知見2", ["t2"]));
    docs.get("wiki:c1")!.wikiMeta!.derivedFromNotes = ["s1"];
    docs.get("wiki:c2")!.wikiMeta!.derivedFromNotes = ["s2"];
    const sent: string[] = [];
    (global.fetch as any).mockImplementation(async (_url: string, init?: any) => {
      sent.push(String(init?.body));
      return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文" }) };
    });
    const deps = makeMergeDeps(docs, {
      resolveSource: vi.fn(async (id: string) => ({ title: `資料${id}`, text: `本文${id}` })),
      isSourceExcluded: async (id) => id === "s2",
    });
    const result = await mergeTopicsExplicit("t1", ["t2"], [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: ["c1"] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: ["c2"] },
    ], deps);
    expect(result).toMatchObject({ rebuilt: 1, failed: 0 });
    expect(sent.some((b) => b.includes("本文s1"))).toBe(true);
    expect(sent.some((b) => b.includes("本文s2"))).toBe(false);
  });

  it("旧形式の知見の付け替え保存が例外: その吸収元はゴミ箱へ送らず failed に数え、ほかの吸収元は処理する", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "焼結条件と粒成長", ["c1"]));
    docs.set("wiki:t2", makeTopicDoc("t2", "SPS 焼結の粒成長抑制", ["c2"]));
    docs.set("wiki:t3", makeTopicDoc("t3", "焼結の粒成長", ["c3"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    docs.set("wiki:c2", makeClaimDoc("c2", "知見2", ["t2"]));
    docs.set("wiki:c3", makeClaimDoc("c3", "知見3", ["t3"]));
    for (const [c, s] of [["c1", "s1"], ["c2", "s2"], ["c3", "s3"]]) docs.get(`wiki:${c}`)!.wikiMeta!.derivedFromNotes = [s];

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: ["c1"] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: ["c2"] },
      { id: "t3", title: "焼結の粒成長", memberClaimIds: ["c3"] },
    ];
    const deps = makeMergeDeps(docs, {
      resolveSource: vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" })),
    });
    const baseSave = deps.handleSaveWikiFile;
    deps.handleSaveWikiFile = vi.fn(async (wikiId: string, doc: GraphiumDocument, opts?: any) => {
      if (wikiId === "c2") throw new Error("save failed");
      return baseSave(wikiId, doc, opts);
    });
    const result = await mergeTopicsExplicit("t1", ["t2", "t3"], existingTopics, deps);

    expect(result.failed).toBe(1);
    expect(result.merged).toBe(1);
    expect(deps.handleDeleteWikiFile).not.toHaveBeenCalledWith("t2");
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t3");
    expect(docs.get("wiki:c2")?.wikiMeta?.topicIds).toEqual(["t2"]);
  });

  it("本文が 200 で空のまま返っても、理由を残して失敗に数える（将来のサーバー実装への備え）", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "焼結条件と粒成長", ["c1"]));
    docs.set("wiki:t2", makeTopicDoc("t2", "SPS 焼結の粒成長抑制", ["c2"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    docs.set("wiki:c2", makeClaimDoc("c2", "知見2", ["t2"]));
    docs.get("wiki:c1")!.wikiMeta!.derivedFromNotes = ["s1"];
    docs.get("wiki:c2")!.wikiMeta!.derivedFromNotes = ["s2"];

    // 今のサーバーは本文が空なら 500 で断るが、将来 200 で空本文を返す実装に変わっても
    // 理由を残さず黙って失敗させないことを確かめる
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: ["c1"] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: ["c2"] },
    ];
    const resolveSource = vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" }));
    const deps = makeMergeDeps(docs, { resolveSource });
    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, rebuilt: 0, failed: 1 });
    expect(result.failureError).toBeInstanceOf(Error);
  });

  it("全員新形式なら mergeTopicBodies で本文どうしを直接統合し、資料は全員の derivedFromNotes の和になる", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeSourceTopicDoc("焼結条件と粒成長", "## 定義\n本文1 [[source:s1]]", ["s1"]));
    docs.set("wiki:t2", makeSourceTopicDoc("SPS 焼結の粒成長抑制", "## 定義\n本文2 [[source:s2]]", ["s2"]));
    docs.get("wiki:t1")!.wikiMeta!.language = "en";

    let mergeCalled: any;
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      if (String(url).includes("/merge-topics")) {
        mergeCalled = JSON.parse(init.body);
        return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文 [[source:s1]][[source:s2]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: [] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: [] },
    ];
    const resolveSourceTitle = vi.fn((id: string) => `資料${id}`);
    const deps = makeMergeDeps(docs, { resolveSourceTitle });
    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, rebuilt: 1, failed: 0 });
    // 全員の本文が /merge-topics に渡っている
    expect(mergeCalled.bodies).toEqual(["## 定義\n本文1 [[source:s1]]", "## 定義\n本文2 [[source:s2]]"]);
    // Knowledge Schema も届く（無いとサーバーが 400 で断る）
    expect(mergeCalled.knowledgeSchema).toBe("schema");
    const t1 = docs.get("wiki:t1");
    expect(t1?.wikiMeta?.derivedFromNotes).toEqual(["s1", "s2"]);
    expect(t1?.wikiMeta?.language).toBe("ja"); // 統合した本文の言語（deps.locale）を記録する
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t2");
  });

  it("retitleByTargetId があると、残す側の題とページの題が付け替わり、topicType が外れる（本文の統合にも新しい題を渡す）", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeSourceTopicDoc("ライ麦サワー種の発酵時間", "## 定義\n本文1 [[source:s1]]", ["s1"]));
    docs.set("wiki:t2", makeSourceTopicDoc("ライ麦サワー種の酸度", "## 定義\n本文2 [[source:s2]]", ["s2"]));
    docs.get("wiki:t1")!.wikiMeta!.topicType = "concept";

    let mergeCalled: any;
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      if (String(url).includes("/merge-topics")) {
        mergeCalled = JSON.parse(init.body);
        return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文 [[source:s1]][[source:s2]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "ライ麦サワー種の発酵時間", memberClaimIds: [] },
      { id: "t2", title: "ライ麦サワー種の酸度", memberClaimIds: [] },
    ];
    const deps = makeMergeDeps(docs, {
      resolveSourceTitle: vi.fn((id: string) => `資料${id}`),
      retitleByTargetId: new Map([["t1", "ライ麦サワー種"]]),
    });
    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, rebuilt: 1, failed: 0 });
    expect(JSON.stringify(mergeCalled)).toContain("ライ麦サワー種");
    const t1 = docs.get("wiki:t1");
    expect(t1?.title).toBe("ライ麦サワー種");
    expect(t1?.pages[0].title).toBe("ライ麦サワー種");
    expect(t1?.wikiMeta?.topicType).toBeUndefined();
    expect(t1?.wikiMeta?.derivedFromNotes).toEqual(["s1", "s2"]);
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t2");
  });

  it("retitleByTargetId が無ければ、題も topicType も今までどおり", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeSourceTopicDoc("ライ麦サワー種の発酵時間", "## 定義\n本文1 [[source:s1]]", ["s1"]));
    docs.set("wiki:t2", makeSourceTopicDoc("ライ麦サワー種の酸度", "## 定義\n本文2 [[source:s2]]", ["s2"]));
    docs.get("wiki:t1")!.wikiMeta!.topicType = "concept";

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/merge-topics")) {
        return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文 [[source:s1]][[source:s2]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "ライ麦サワー種の発酵時間", memberClaimIds: [] },
      { id: "t2", title: "ライ麦サワー種の酸度", memberClaimIds: [] },
    ];
    const deps = makeMergeDeps(docs, { resolveSourceTitle: vi.fn((id: string) => `資料${id}`) });
    await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    const t1 = docs.get("wiki:t1");
    expect(t1?.title).toBe("ライ麦サワー種の発酵時間");
    expect(t1?.wikiMeta?.topicType).toBe("concept");
  });

  it("composeBodyByTargetId があると、AI を呼ばずその関数で本文を作り、題の付け替えと吸収側のゴミ箱送りは今までどおり", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeSourceTopicDoc("ライ麦サワー種の発酵時間", "## 定義\n本文1 [[source:s1]]", ["s1"]));
    docs.set("wiki:t2", makeSourceTopicDoc("ライ麦サワー種の酸度", "## 定義\n本文2 [[source:s2]]", ["s2"]));
    (global.fetch as any).mockImplementation(async (url: string) => {
      throw new Error(`unexpected fetch: ${url}`);
    });
    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "ライ麦サワー種の発酵時間", memberClaimIds: [] },
      { id: "t2", title: "ライ麦サワー種の酸度", memberClaimIds: [] },
    ];
    const deps = makeMergeDeps(docs, {
      resolveSourceTitle: vi.fn((id: string) => `資料${id}`),
      retitleByTargetId: new Map([["t1", "ライ麦サワー種"]]),
      composeBodyByTargetId: new Map([
        ["t1", (bodies) => bodies.map((b) => `${b.id}:${b.body}`).join("\n")],
      ]),
    });
    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, rebuilt: 1, failed: 0 });
    expect(global.fetch).not.toHaveBeenCalled();
    const t1 = docs.get("wiki:t1");
    expect(t1?.title).toBe("ライ麦サワー種");
    expect(t1?.wikiMeta?.topicMarkdown).toContain("t2:## 定義\n本文2 [[source:s2]]");
    expect(t1?.wikiMeta?.derivedFromNotes).toEqual(["s1", "s2"]);
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t2");
  });

  it("全員新形式で本文の統合に失敗したら、吸収される側をゴミ箱へ送らず、どちらのページも元のまま残す", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeSourceTopicDoc("焼結条件と粒成長", "## 定義\n本文1 [[source:s1]]", ["s1"]));
    docs.set("wiki:t2", makeSourceTopicDoc("SPS 焼結の粒成長抑制", "## 定義\n本文2 [[source:s2]]", ["s2"]));

    // サーバーが断る（以前の Knowledge Schema の渡し忘れと同じ 400）
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/merge-topics")) {
        const error = { error: "knowledgeSchema is required" };
        return { ok: false, status: 400, json: async () => error, text: async () => JSON.stringify(error) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: [] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: [] },
    ];
    const deps = makeMergeDeps(docs);
    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 0, rebuilt: 0, failed: 1 });
    // 断られた理由も残る（トーストに添える）
    expect((result.failureError as Error).message).toBe("knowledgeSchema is required");
    expect(deps.handleDeleteWikiFile).not.toHaveBeenCalled();
    expect(deps.handleSaveWikiFile).not.toHaveBeenCalled();
    expect(docs.get("wiki:t1")?.wikiMeta?.topicMarkdown).toBe("## 定義\n本文1 [[source:s1]]");
    expect(docs.get("wiki:t1")?.wikiMeta?.derivedFromNotes).toEqual(["s1"]);
  });

  it("全員新形式で本文が 200 で空のまま返っても、理由を残して失敗に数える（将来のサーバー実装への備え）", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeSourceTopicDoc("焼結条件と粒成長", "## 定義\n本文1 [[source:s1]]", ["s1"]));
    docs.set("wiki:t2", makeSourceTopicDoc("SPS 焼結の粒成長抑制", "## 定義\n本文2 [[source:s2]]", ["s2"]));

    // 今のサーバーは本文が空なら 500 で断るが、将来 200 で空本文を返す実装に変わっても
    // 理由を残さず黙って失敗させないことを確かめる
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/merge-topics")) {
        return { ok: true, json: async () => ({ body: "" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: [] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: [] },
    ];
    const deps = makeMergeDeps(docs);
    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 0, rebuilt: 0, failed: 1 });
    expect(result.failureError).toBeInstanceOf(Error);
    expect(deps.handleDeleteWikiFile).not.toHaveBeenCalled();
  });

  it("旧形式を含む経路は、組み直しに失敗しても従来どおり吸収される側をゴミ箱へ送る（知見は付け替え済み）", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "焼結条件と粒成長", ["c1"]));
    docs.set("wiki:t2", makeTopicDoc("t2", "SPS 焼結の粒成長抑制", ["c2"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    docs.set("wiki:c2", makeClaimDoc("c2", "知見2", ["t2"]));
    docs.get("wiki:c1")!.wikiMeta!.derivedFromNotes = ["s1"];
    docs.get("wiki:c2")!.wikiMeta!.derivedFromNotes = ["s2"];

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        return { ok: false, status: 500, json: async () => ({}), text: async () => "{}" };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: ["c1"] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: ["c2"] },
    ];
    const resolveSource = vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" }));
    const deps = makeMergeDeps(docs, { resolveSource });
    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, rebuilt: 0, failed: 1 });
    expect(result.failureError).toBeInstanceOf(Error);
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t2");
    expect(docs.get("wiki:c2")?.wikiMeta?.topicIds).toEqual(["t1"]);
  });

  it("残す側が旧形式・吸収される側が新形式で組み直しに失敗したら、新形式の吸収元はゴミ箱へ送らず残す", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "焼結条件と粒成長", ["c1"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    docs.get("wiki:c1")!.wikiMeta!.derivedFromNotes = ["s1"];
    docs.set("wiki:t2", makeSourceTopicDoc("SPS 焼結の粒成長抑制", "## 定義\n本文2 [[source:s2]]", ["s2"]));

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        return { ok: false, status: 500, json: async () => ({}), text: async () => "{}" };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: ["c1"] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: [] },
    ];
    const resolveSource = vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" }));
    const deps = makeMergeDeps(docs, { resolveSource });
    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 0, rebuilt: 0, failed: 1 });
    expect(deps.handleDeleteWikiFile).not.toHaveBeenCalled();
    // 新形式の吸収元は本文がどちらのページにも入っていないので、元のまま残っている
    expect(docs.get("wiki:t2")?.wikiMeta?.topicMarkdown).toBe("## 定義\n本文2 [[source:s2]]");
  });

  it("残す側が新形式・吸収される側に新旧が混ざり組み直しに失敗したら、新形式は残り旧形式はゴミ箱へ送る", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeSourceTopicDoc("焼結条件と粒成長", "## 定義\n本文1 [[source:s1]]", ["s1"]));
    docs.set("wiki:t2", makeSourceTopicDoc("SPS 焼結の粒成長抑制", "## 定義\n本文2 [[source:s2]]", ["s2"]));
    docs.set("wiki:t3", makeTopicDoc("t3", "粒成長の抑制機構", ["c3"]));
    docs.set("wiki:c3", makeClaimDoc("c3", "知見3", ["t3"]));
    docs.get("wiki:c3")!.wikiMeta!.derivedFromNotes = ["s3"];

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        return { ok: false, status: 500, json: async () => ({}), text: async () => "{}" };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: [] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: [] },
      { id: "t3", title: "粒成長の抑制機構", memberClaimIds: ["c3"] },
    ];
    const resolveSource = vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" }));
    const deps = makeMergeDeps(docs, { resolveSource });
    const result = await mergeTopicsExplicit("t1", ["t2", "t3"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, rebuilt: 0, failed: 1 });
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t3");
    expect(deps.handleDeleteWikiFile).not.toHaveBeenCalledWith("t2");
    // 新形式の吸収元（t2）は元のまま残っている
    expect(docs.get("wiki:t2")?.wikiMeta?.topicMarkdown).toBe("## 定義\n本文2 [[source:s2]]");
    // 旧形式の吸収元（t3）の知見は統合先へ付け替え済み
    expect(docs.get("wiki:c3")?.wikiMeta?.topicIds).toEqual(["t1"]);
  });

  it("新旧が混ざった組で組み直しが成功したら、従来どおり吸収元を全員ゴミ箱へ送る", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeSourceTopicDoc("焼結条件と粒成長", "## 定義\n本文1 [[source:s1]]", ["s1"]));
    docs.set("wiki:t2", makeSourceTopicDoc("SPS 焼結の粒成長抑制", "## 定義\n本文2 [[source:s2]]", ["s2"]));
    docs.set("wiki:t3", makeTopicDoc("t3", "粒成長の抑制機構", ["c3"]));
    docs.set("wiki:c3", makeClaimDoc("c3", "知見3", ["t3"]));
    docs.get("wiki:c3")!.wikiMeta!.derivedFromNotes = ["s3"];

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: [] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: [] },
      { id: "t3", title: "粒成長の抑制機構", memberClaimIds: ["c3"] },
    ];
    const resolveSource = vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" }));
    const deps = makeMergeDeps(docs, { resolveSource });
    const result = await mergeTopicsExplicit("t1", ["t2", "t3"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 2, rebuilt: 1, failed: 0 });
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t2");
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t3");
  });

  it("keepId のみ渡す（mergeIds が空）なら何もしない", async () => {
    const docs = new Map<string, GraphiumDocument>();
    const deps = makeMergeDeps(docs);
    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "話題A", memberClaimIds: [] },
    ];
    const result = await mergeTopicsExplicit("t1", [], existingTopics, deps);
    expect(result).toEqual({ merged: 0, rebuilt: 0, failed: 0 });
    expect(deps.handleDeleteWikiFile).not.toHaveBeenCalled();
  });

  it("keepId 自身が mergeIds に混じっていても無視する（自己統合ガード）", async () => {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "話題A", ["c1"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    const deps = makeMergeDeps(docs);
    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "話題A", memberClaimIds: ["c1"] },
    ];
    const result = await mergeTopicsExplicit("t1", ["t1"], existingTopics, deps);
    expect(result).toEqual({ merged: 0, rebuilt: 0, failed: 0 });
    expect(deps.handleDeleteWikiFile).not.toHaveBeenCalled();
  });
});

describe("planTopicRebuild", () => {
  it("新形式トピックは derivedFromNotes をそのまま資料とみなす", async () => {
    const doc = makeSourceTopicDoc("トピック", "本文", ["note-1", "note-2"]);
    const targets: TopicRebuildTarget[] = [{ id: "topic-1", doc }];
    const plan = await planTopicRebuild(targets, async () => null);
    expect(plan).toEqual({
      items: [{ topicId: "topic-1", sourceIds: ["note-1", "note-2"] }],
      topicCount: 1,
      totalCalls: 2,
    });
  });

  it("旧形式トピックはメンバー知見の derivedFromNotes の和を重複除去して資料とみなす", async () => {
    const claimDocs = new Map<string, GraphiumDocument>();
    const claimA = makeClaimDoc("claim-a", "知見A");
    claimA.wikiMeta!.derivedFromNotes = ["note-1", "note-2"];
    const claimB = makeClaimDoc("claim-b", "知見B");
    claimB.wikiMeta!.derivedFromNotes = ["note-2", "note-3"];
    claimDocs.set("wiki:claim-a", claimA);
    claimDocs.set("wiki:claim-b", claimB);

    const topicDoc = makeTopicDoc("topic-1", "トピック", ["claim-a", "claim-b"]);
    const targets: TopicRebuildTarget[] = [{ id: "topic-1", doc: topicDoc }];
    const plan = await planTopicRebuild(targets, async (id) => claimDocs.get(id) ?? null);
    expect(plan.topicCount).toBe(1);
    expect(plan.items[0].sourceIds.sort()).toEqual(["note-1", "note-2", "note-3"]);
    expect(plan.totalCalls).toBe(3);
  });

  it("資料が 1 件も見つからないトピックは計画から除かれる", async () => {
    const doc = makeSourceTopicDoc("トピック", "本文", []);
    const plan = await planTopicRebuild([{ id: "topic-1", doc }], async () => null);
    expect(plan).toEqual({ items: [], topicCount: 0, totalCalls: 0 });
  });

  it("topic 以外の kind は無視する", async () => {
    const claimDoc = makeClaimDoc("claim-1", "知見");
    const plan = await planTopicRebuild([{ id: "claim-1", doc: claimDoc }], async () => null);
    expect(plan).toEqual({ items: [], topicCount: 0, totalCalls: 0 });
  });

  it("複数トピックの合計呼び出し回数を積み上げる", async () => {
    const docA = makeSourceTopicDoc("トピックA", "本文", ["note-1"]);
    const docB = makeSourceTopicDoc("トピックB", "本文", ["note-2", "note-3"]);
    const plan = await planTopicRebuild(
      [{ id: "topic-a", doc: docA }, { id: "topic-b", doc: docB }],
      async () => null,
    );
    expect(plan.topicCount).toBe(2);
    expect(plan.totalCalls).toBe(3);
  });

  it("answer（回答ページ）も対象に含める（topicMarkdown から derivedFromNotes をそのまま資料とみなす）", async () => {
    const doc = makeSourceAnswerDoc("問い", "本文", ["note-1", "note-2"]);
    const plan = await planTopicRebuild([{ id: "answer-1", doc }], async () => null);
    expect(plan).toEqual({
      items: [{ topicId: "answer-1", sourceIds: ["note-1", "note-2"] }],
      topicCount: 1,
      totalCalls: 2,
    });
  });
});

describe("isIngestInsufficient", () => {
  it("知見・トピックのどちらも 0 件なら true", () => {
    expect(isIngestInsufficient(0, 0)).toBe(true);
  });
  it("知見が 1 件以上あれば false", () => {
    expect(isIngestInsufficient(1, 0)).toBe(false);
  });
  it("知見が 0 件でもトピックが 1 件以上反映されていれば false", () => {
    expect(isIngestInsufficient(0, 1)).toBe(false);
  });
});

describe("applyTopicMerges の groupScope", () => {
  const originalFetch = global.fetch;
  beforeEach(() => { global.fetch = vi.fn(); });
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  function makeDeps(
    docs: Map<string, GraphiumDocument>,
    overrides: Partial<ConsolidateExistingTopicsDeps> = {},
  ): ConsolidateExistingTopicsDeps {
    return {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      handleDeleteWikiFile: vi.fn(async () => {}),
      resolveSource: vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" })),
      locale: "ja",
      knowledgeSchema: "schema",
      log: vi.fn(),
      ...overrides,
    };
  }

  function seedOldFormat(): { docs: Map<string, GraphiumDocument>; topics: ExistingTopicForMerge[] } {
    const docs = new Map<string, GraphiumDocument>();
    docs.set("wiki:t1", makeTopicDoc("t1", "焼結条件と粒成長", ["c1"]));
    docs.set("wiki:t2", makeTopicDoc("t2", "SPS 焼結の粒成長抑制", ["c2"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    docs.set("wiki:c2", makeClaimDoc("c2", "知見2", ["t2"]));
    docs.get("wiki:c1")!.wikiMeta!.derivedFromNotes = ["s1"];
    docs.get("wiki:c2")!.wikiMeta!.derivedFromNotes = ["s2"];
    return {
      docs,
      topics: [
        { id: "t1", title: "焼結条件と粒成長", memberClaimIds: ["c1"] },
        { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: ["c2"] },
      ],
    };
  }

  function mockReviseOk() {
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) {
        return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
  }

  describe("吸収される話題に結ばれた知見（topicIds）の付け替え", () => {
    function seedNewFormat() {
      const docs = new Map<string, GraphiumDocument>();
      for (const [id, title] of [["t1", "残す話題"], ["t2", "吸収される話題"]] as const) {
        const doc = makeTopicDoc(id, title, []);
        doc.wikiMeta!.topicMarkdown = `## 定義\n${title}の本文`;
        doc.wikiMeta!.derivedFromNotes = ["s1"];
        docs.set(`wiki:${id}`, doc);
      }
      docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t2", "t3"]));
      const topics: ExistingTopicForMerge[] = [
        { id: "t1", title: "残す話題", memberClaimIds: [] },
        { id: "t2", title: "吸収される話題", memberClaimIds: [] },
      ];
      (global.fetch as any).mockImplementation(async (url: string) => {
        if (String(url).includes("/merge-topics")) {
          return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文 [[source:s1]]" }) };
        }
        throw new Error(`unexpected fetch: ${url}`);
      });
      return { docs, topics };
    }

    it("ゴミ箱へ送る前に統合先へ付け替える", async () => {
      const { docs, topics } = seedNewFormat();
      const deps = makeDeps(docs, { claimIdsLinkedToTopic: (id) => (id === "t2" ? ["c1"] : []) });
      const result = await mergeTopicsExplicit("t1", ["t2"], topics, deps);

      expect(result).toMatchObject({ merged: 1, failed: 0 });
      expect(docs.get("wiki:c1")!.wikiMeta!.topicIds).toEqual(["t3", "t1"]);
      expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t2");
    });

    it("付け替えられなければ、吸収される話題をゴミ箱へ送らない", async () => {
      vi.useFakeTimers();
      try {
        const { docs, topics } = seedNewFormat();
        const save = vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
          if (wikiId === "c1") return false;
          docs.set(`wiki:${wikiId}`, doc);
          return true;
        });
        const deps = makeDeps(docs, { handleSaveWikiFile: save, claimIdsLinkedToTopic: () => ["c1"] });
        const running = mergeTopicsExplicit("t1", ["t2"], topics, deps);
        await vi.runAllTimersAsync();
        const result = await running;

        expect(result).toMatchObject({ merged: 0, failed: 1 });
        expect(deps.handleDeleteWikiFile).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("groupScope があると、組の保存・ゴミ箱送りは scope の関数が使われ、end が 1 回呼ばれる", async () => {
    const { docs, topics } = seedOldFormat();
    mockReviseOk();
    const deps = makeDeps(docs);
    const scopeSave = vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
      docs.set(`wiki:${wikiId}`, doc);
      return true;
    });
    const scopeDelete = vi.fn(async () => {});
    const end = vi.fn(async () => {});
    const groupScope = vi.fn(async () => ({ handleSaveWikiFile: scopeSave, handleDeleteWikiFile: scopeDelete, end }));

    const result = await mergeTopicsExplicit("t1", ["t2"], topics, { ...deps, groupScope });

    expect(result).toMatchObject({ merged: 1, rebuilt: 1, failed: 0 });
    expect(groupScope).toHaveBeenCalledWith("t1", ["t2"]);
    expect(scopeDelete).toHaveBeenCalledWith("t2");
    // 組み直しの保存（rebuildTopicFromSources 経由）も scope の関数
    expect(scopeSave).toHaveBeenCalledWith("t1", expect.anything(), expect.anything());
    expect(deps.handleSaveWikiFile).not.toHaveBeenCalled();
    expect(deps.handleDeleteWikiFile).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("途中の continue（統合先が話題でない）でも end が 1 回呼ばれる", async () => {
    const { docs, topics } = seedOldFormat();
    docs.delete("wiki:t1");
    const end = vi.fn(async () => {});
    const groupScope = vi.fn(async () => ({
      handleSaveWikiFile: vi.fn(async () => true),
      handleDeleteWikiFile: vi.fn(async () => {}),
      end,
    }));
    const result = await mergeTopicsExplicit("t1", ["t2"], topics, { ...makeDeps(docs), groupScope });
    expect(result.failed).toBe(1);
    expect(end).toHaveBeenCalledTimes(1);
  });

  /** 2 組（t1←t2 と t3←t4）のシード */
  function seedTwoGroups() {
    const { docs, topics } = seedOldFormat();
    docs.set("wiki:t3", makeTopicDoc("t3", "拡散と接合", ["c3"]));
    docs.set("wiki:t4", makeTopicDoc("t4", "拡散接合の条件", ["c4"]));
    docs.set("wiki:c3", makeClaimDoc("c3", "知見3", ["t3"]));
    docs.set("wiki:c4", makeClaimDoc("c4", "知見4", ["t4"]));
    docs.get("wiki:c3")!.wikiMeta!.derivedFromNotes = ["s3"];
    docs.get("wiki:c4")!.wikiMeta!.derivedFromNotes = ["s4"];
    topics.push(
      { id: "t3", title: "拡散と接合", memberClaimIds: ["c3"] },
      { id: "t4", title: "拡散接合の条件", memberClaimIds: ["c4"] },
    );
    return { docs, topics, plan: new Map([["t2", "t1"], ["t4", "t3"]]) };
  }

  it("組の処理が例外でも end が呼ばれ、次の組へ進む", async () => {
    const { docs, topics, plan } = seedTwoGroups();
    mockReviseOk();
    const ends: Record<string, ReturnType<typeof vi.fn<() => Promise<void>>>> = { t1: vi.fn(async () => {}), t3: vi.fn(async () => {}) };
    const deletes: Record<string, ReturnType<typeof vi.fn<(wikiId: string) => Promise<void>>>> = { t1: vi.fn(async (_id: string) => {}), t3: vi.fn(async (_id: string) => {}) };
    const groupScope = vi.fn(async (targetId: string) => ({
      // 1 組目（t1）だけ保存が投げる
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        if (targetId === "t1") throw new Error("save failed");
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      handleDeleteWikiFile: deletes[targetId],
      end: ends[targetId],
    }));
    const result = await applyTopicMerges(topics, plan, { ...makeDeps(docs), groupScope });
    expect(groupScope).toHaveBeenCalledTimes(2);
    expect(ends.t1).toHaveBeenCalledTimes(1);
    expect(ends.t3).toHaveBeenCalledTimes(1);
    // 2 組目はゴミ箱送りまで進む
    expect(deletes.t3).toHaveBeenCalledWith("t4");
    expect(result.failed).toBeGreaterThan(0);
  });

  it("groupScope 自体が reject した組は failed になり、保存関数は呼ばれず、次の組へ進む", async () => {
    const { docs, topics, plan } = seedTwoGroups();
    mockReviseOk();
    const deps = makeDeps(docs);
    const end = vi.fn(async () => {});
    const scopeDelete = vi.fn(async () => {});
    const groupScope = vi.fn(async (targetId: string) => {
      if (targetId === "t1") throw new Error("appData write failed");
      return {
        handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
          docs.set(`wiki:${wikiId}`, doc);
          return true;
        }),
        handleDeleteWikiFile: scopeDelete,
        end,
      };
    });
    const result = await applyTopicMerges(topics, plan, { ...deps, groupScope });
    expect(result.failed).toBe(1);
    expect(result.merged).toBe(1);
    expect(scopeDelete).toHaveBeenCalledWith("t4");
    expect(end).toHaveBeenCalledTimes(1);
    expect(deps.handleSaveWikiFile).not.toHaveBeenCalled();
    expect(deps.handleDeleteWikiFile).not.toHaveBeenCalled();
  });

  it("end が reject しても握りつぶされ、merged は維持される", async () => {
    const { docs, topics } = seedOldFormat();
    mockReviseOk();
    const end = vi.fn(async () => { throw new Error("end failed"); });
    const groupScope = vi.fn(async () => ({
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      handleDeleteWikiFile: vi.fn(async () => {}),
      end,
    }));
    const result = await mergeTopicsExplicit("t1", ["t2"], topics, { ...makeDeps(docs), groupScope });
    expect(end).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ merged: 1, failed: 0 });
  });

  it("groupScope が無いときは deps の関数がそのまま使われる", async () => {
    const { docs, topics } = seedOldFormat();
    mockReviseOk();
    const deps = makeDeps(docs);
    const result = await mergeTopicsExplicit("t1", ["t2"], topics, deps);
    expect(result).toMatchObject({ merged: 1, rebuilt: 1, failed: 0 });
    expect(deps.handleDeleteWikiFile).toHaveBeenCalledWith("t2");
    expect(deps.handleSaveWikiFile).toHaveBeenCalled();
  });
});

describe("mergeSourceTopicStageResults", () => {
  const base = { created: 0, updated: 0, migrated: 0, migratedSourcesSkipped: 0, failed: 0, reroutedToExisting: 0, createdTopics: [], touchedTopicIds: [] };

  it("件数は合計、話題の一覧は順に連結する", () => {
    const merged = mergeSourceTopicStageResults([
      { ...base, created: 1, updated: 2, createdTopics: [{ id: "t1", title: "A" }], touchedTopicIds: ["t1", "t2"] },
      { ...base, migrated: 1, migratedSourcesSkipped: 2, failed: 1, touchedTopicIds: ["t3"] },
    ]);
    expect(merged).toMatchObject({ created: 1, updated: 2, migrated: 1, migratedSourcesSkipped: 2, failed: 1 });
    expect(merged.createdTopics).toEqual([{ id: "t1", title: "A" }]);
    expect(merged.touchedTopicIds).toEqual(["t1", "t2", "t3"]);
    expect(merged.failureError).toBeUndefined();
  });

  it("失敗の理由は最初のものを残し、code 付きの断りが後から来たらそちらに置き換える", () => {
    const plain = new Error("transient");
    const coded = Object.assign(new Error("no model"), { code: "NO_MODEL_REGISTERED" });
    const merged = mergeSourceTopicStageResults([
      { ...base, failed: 1, failureError: plain },
      { ...base, failed: 1, failureError: coded },
      { ...base, failed: 1, failureError: new Error("later") },
    ]);
    expect(merged.failed).toBe(3);
    expect(merged.failureError).toBe(coded);
  });

  it("空なら空の結果", () => {
    expect(mergeSourceTopicStageResults([])).toEqual(base);
  });
});

describe("トピックの種類（topicType）の付与", () => {
  const LONG_TEXT = "あ".repeat(5000); // 窓 2 枚
  const originalFetch = global.fetch;
  beforeEach(() => { global.fetch = vi.fn(); });
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  it("窓 1 枚: 新規作成にはルーターの種類が付き、未分類の既存トピックには types の種類が付く（付いている種類は変えない）", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [
        { id: "t-untyped", title: "焼結" },
        { id: "t-typed", title: "VASP", topicType: "method" },
      ],
    });
    docs.set("wiki:t-untyped", makeSourceTopicDoc("焼結", "## 定義\n旧本文", []));
    const typed = makeSourceTopicDoc("VASP", "## 定義\n旧本文", []);
    typed.wikiMeta!.topicType = "method";
    docs.set("wiki:t-typed", typed);
    let routerSawTypes = "";
    (global.fetch as any).mockImplementation(async (url: string, init: any) => {
      if (String(url).includes("/route-topics")) {
        routerSawTypes = JSON.stringify(JSON.parse(init.body).existingTopics);
        return { ok: true, json: async () => ({
          update: ["t-untyped", "t-typed"],
          create: ["Al5Co2"],
          createTypes: { Al5Co2: "material" },
          types: { "t-untyped": "concept", "t-typed": "place" },
        }) };
      }
      if (String(url).includes("/revise-topic")) return { ok: true, json: async () => ({ body: "## 定義\n新本文[[source:note-1]]" }) };
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    expect(result).toMatchObject({ created: 1, updated: 2, failed: 0 });
    // ルーターには既存トピックの種類が渡る
    expect(routerSawTypes).toContain('"topicType":"method"');
    expect(docs.get("wiki:t-untyped")?.wikiMeta?.topicType).toBe("concept");
    expect(docs.get("wiki:t-typed")?.wikiMeta?.topicType).toBe("method");
    const created = [...docs.entries()].find(([k]) => k.startsWith("wiki:new-topic-"))?.[1];
    expect(created?.wikiMeta?.topicType).toBe("material");
  });

  it("窓が複数: 窓ごとの types を集め、最後の保存で未分類の既存トピックに付ける", async () => {
    const { deps, docs } = makeSourceDeps({ existingTopicRefs: [{ id: "t1", title: "焼結" }] });
    docs.set("wiki:t1", makeSourceTopicDoc("焼結", "## 定義\n旧本文", []));
    let routeCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        routeCalls++;
        return { ok: true, json: async () => ({ update: ["t1"], create: [], types: routeCalls === 2 ? { t1: "method" } : {} }) };
      }
      if (String(url).includes("/revise-topic")) return { ok: true, json: async () => ({ body: "## 定義\n改訂[[source:note-1]]" }) };
      throw new Error(`unexpected fetch: ${url}`);
    });
    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text: LONG_TEXT }], deps);
    expect(result).toMatchObject({ updated: 1, failed: 0 });
    expect(routeCalls).toBe(2);
    expect(docs.get("wiki:t1")?.wikiMeta?.topicType).toBe("method");
  });
});

describe("collectSourceRefs の AI との会話", () => {
  it("読めない会話の id は落とさない（ほかの読めない id は落とす）", async () => {
    const refs = await collectSourceRefs(["conversation:conv-claude-code-s1", "n-gone"], {
      resolveSource: async () => undefined,
      resolveSourceTitle: () => undefined,
    });
    expect(refs.map((r) => r.id)).toEqual(["conversation:conv-claude-code-s1"]);
  });
});

describe("runSourceTopicStage の進み具合", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("読んでいる → 書く枚数 → 1 枚ごとの書き進みを知らせる（失敗した 1 枚も数える）", async () => {
    const progress: unknown[] = [];
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック" }],
      onStageProgress: (p) => progress.push(p),
    });
    docs.set("wiki:topic-1", makeSourceTopicDoc("既存トピック", "## 定義\n旧本文", ["note-0"]));
    global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/route-topics")) {
        return { ok: true, json: async () => ({ update: ["topic-1"], create: ["新しい A", "新しい B"] }) };
      }
      if (String(url).includes("/revise-topic")) {
        // 「新しい B」だけ失敗させる
        if (String(init?.body ?? "").includes("新しい B")) return { ok: false, status: 500, json: async () => ({ error: "x" }) };
        return { ok: true, json: async () => ({ body: "## 定義\n本文[[source:note-1]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    }) as any;

    await runSourceTopicStage([{ id: "note-1", title: "資料1", text: "本文1" }], { ...deps, reviseConcurrency: 1 });

    const base = { sourceId: "note-1", windowIndex: 0, windowTotal: 1 };
    expect(progress).toEqual([
      { ...base, phase: "reading", written: 0, planned: 0 },
      { ...base, phase: "writing", written: 0, planned: 3 },
      { ...base, phase: "writing", written: 1, planned: 3 },
      { ...base, phase: "writing", written: 2, planned: 3 },
      { ...base, phase: "writing", written: 3, planned: 3 },
    ]);
  });

  it("書くものが無ければ「書いている」を出さない", async () => {
    const progress: Array<{ phase: string }> = [];
    const { deps } = makeSourceDeps({ onStageProgress: (p) => progress.push(p) });
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ update: [], create: [] }) })) as any;
    await runSourceTopicStage([{ id: "note-1", title: "資料1", text: "本文1" }], deps);
    expect(progress.map((p) => p.phase)).toEqual(["reading"]);
  });
});

describe("この版が知らないものを残す（トピックの改訂・作り直し・統合）", () => {
  // 知らない欄・2 ページ目以降・新しい版の番号を持つ見本（lib/document-unknown-fields.test-helpers）を
  // 経路ごとに通し、保存に渡る文書を見る。本文を作り直す関数の単位では
  // wiki-rewrite-keeps-future-fields.test.ts で固定している。ここは経路の出口。
  const originalFetch = global.fetch;
  beforeEach(() => { global.fetch = vi.fn(); });
  afterEach(() => { global.fetch = originalFetch; vi.restoreAllMocks(); });

  const LONG_TEXT = "あ".repeat(5000); // 窓 2 枚

  const seededTopic = (title: string, markdown: string, sourceIds: string[]) =>
    withFutureFields(makeSourceTopicDoc(title, markdown, sourceIds));

  it("取り込み後の改訂（窓 1 枚）", async () => {
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック" }],
      resolveSource: vi.fn(async (id: string) => (id === "note-0" ? { title: "旧資料", text: "旧資料の本文" } : undefined)),
    });
    const seeded = seededTopic("既存トピック", "## 定義\n旧本文[[source:note-0]]", ["note-0"]);
    docs.set("wiki:topic-1", seeded);
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      if (String(url).includes("/revise-topic")) return { ok: true, json: async () => ({ body: "## 定義\n新本文[[source:note-1]]" }) };
      throw new Error(`unexpected fetch: ${url}`);
    });

    const result = await runSourceTopicStage([{ id: "note-1", title: "資料1", text: "本文1" }], deps);

    expect(result).toMatchObject({ updated: 1, failed: 0 });
    const saved = docs.get("wiki:topic-1")!;
    expect(saved.wikiMeta?.topicMarkdown).toContain("新本文");
    expect(lostFutureFields(saved, seeded)).toEqual([]);
  });

  it("取り込み後の改訂（長い資料・窓が複数）", async () => {
    const { deps, docs } = makeSourceDeps({
      surveySource: vi.fn(async () => "survey"),
      existingTopicRefs: [{ id: "topic-1", title: "既存トピック" }],
      resolveSource: vi.fn(async (id: string) => (id === "note-0" ? { title: "旧資料", text: "旧資料の本文" } : undefined)),
    });
    const seeded = seededTopic("既存トピック", "## 定義\n旧本文[[source:note-0]]", ["note-0"]);
    docs.set("wiki:topic-1", seeded);
    let reviseCalls = 0;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/route-topics")) return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      if (String(url).includes("/revise-topic")) {
        reviseCalls++;
        return { ok: true, json: async () => ({ body: `## 定義\n改訂${reviseCalls}[[source:note-1]]` }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    await runSourceTopicStage([{ id: "note-1", title: "長い資料", text: LONG_TEXT }], deps);

    expect(reviseCalls).toBeGreaterThan(1);
    const saved = docs.get("wiki:topic-1")!;
    expect(saved.wikiMeta?.topicMarkdown).toContain("改訂");
    expect(lostFutureFields(saved, seeded)).toEqual([]);
  });

  it("資料からの作り直し（再生成）", async () => {
    const docs = new Map<string, GraphiumDocument>();
    const seeded = seededTopic("トピック", "## 定義\n旧本文[[source:note-1]]", ["note-1"]);
    docs.set("wiki:topic-1", seeded);
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) return { ok: true, json: async () => ({ body: "## 定義\n作り直した本文[[source:note-1]]" }) };
      throw new Error(`unexpected fetch: ${url}`);
    });
    const deps: RebuildTopicFromSourcesDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      resolveSource: vi.fn(async () => ({ title: "資料", text: "本文" })),
      locale: "ja",
      knowledgeSchema: "schema",
      log: vi.fn(),
    };

    const result = await rebuildTopicFromSources("topic-1", ["note-1"], deps);

    expect(result).toMatchObject({ rebuilt: true, sourcesUsed: 1 });
    const saved = docs.get("wiki:topic-1")!;
    expect(saved.wikiMeta?.topicMarkdown).toContain("作り直した本文");
    expect(lostFutureFields(saved, seeded)).toEqual([]);
  });

  it("統合の残す側（新形式どうし）", async () => {
    const docs = new Map<string, GraphiumDocument>();
    const seeded = seededTopic("焼結条件と粒成長", "## 定義\n本文1 [[source:s1]]", ["s1"]);
    docs.set("wiki:t1", seeded);
    docs.set("wiki:t2", makeSourceTopicDoc("SPS 焼結の粒成長抑制", "## 定義\n本文2 [[source:s2]]", ["s2"]));
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/merge-topics")) {
        return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文 [[source:s1]][[source:s2]]" }) };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    const deps: ConsolidateExistingTopicsDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      handleDeleteWikiFile: vi.fn(async () => {}),
      resolveSource: vi.fn(async () => undefined),
      resolveSourceTitle: vi.fn((id: string) => `資料${id}`),
      locale: "ja",
      knowledgeSchema: "schema",
      log: vi.fn(),
    };
    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: [] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: [] },
    ];

    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, failed: 0 });
    const saved = docs.get("wiki:t1")!;
    expect(saved.wikiMeta?.topicMarkdown).toContain("統合後の本文");
    expect(saved.wikiMeta?.derivedFromNotes).toEqual(["s1", "s2"]);
    expect(lostFutureFields(saved, seeded)).toEqual([]);
  });

  it("統合の残す側（旧形式を含む。資料から組み直す）", async () => {
    const docs = new Map<string, GraphiumDocument>();
    const seeded = withFutureFields(makeTopicDoc("t1", "焼結条件と粒成長", ["c1"]));
    docs.set("wiki:t1", seeded);
    docs.set("wiki:t2", makeTopicDoc("t2", "SPS 焼結の粒成長抑制", ["c2"]));
    docs.set("wiki:c1", makeClaimDoc("c1", "知見1", ["t1"]));
    docs.set("wiki:c2", makeClaimDoc("c2", "知見2", ["t2"]));
    docs.get("wiki:c1")!.wikiMeta!.derivedFromNotes = ["s1"];
    docs.get("wiki:c2")!.wikiMeta!.derivedFromNotes = ["s2"];
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (String(url).includes("/revise-topic")) return { ok: true, json: async () => ({ body: "## 定義\n統合後の本文" }) };
      throw new Error(`unexpected fetch: ${url}`);
    });
    const deps: ConsolidateExistingTopicsDeps = {
      loadDoc: vi.fn(async (id: string) => docs.get(id) ?? null),
      getCachedDoc: vi.fn((id: string) => docs.get(id) ?? null),
      handleSaveWikiFile: vi.fn(async (wikiId: string, doc: GraphiumDocument) => {
        docs.set(`wiki:${wikiId}`, doc);
        return true;
      }),
      handleDeleteWikiFile: vi.fn(async () => {}),
      resolveSource: vi.fn(async (id: string) => ({ title: `資料${id}`, text: "本文" })),
      locale: "ja",
      knowledgeSchema: "schema",
      log: vi.fn(),
    };
    const existingTopics: ExistingTopicForMerge[] = [
      { id: "t1", title: "焼結条件と粒成長", memberClaimIds: ["c1"] },
      { id: "t2", title: "SPS 焼結の粒成長抑制", memberClaimIds: ["c2"] },
    ];

    const result = await mergeTopicsExplicit("t1", ["t2"], existingTopics, deps);

    expect(result).toMatchObject({ merged: 1, rebuilt: 1, failed: 0 });
    const saved = docs.get("wiki:t1")!;
    expect(saved.wikiMeta?.topicMarkdown).toContain("統合後の本文");
    expect(saved.wikiMeta?.derivedFromNotes).toEqual(["s1", "s2"]);
    expect(lostFutureFields(saved, seeded)).toEqual([]);
  });
});

describe("runSourceTopicStage の「参照しない」", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  const mockServer = (afterRoute?: () => void) => {
    global.fetch = vi.fn(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        afterRoute?.();
        return { ok: true, json: async () => ({ update: [], create: ["新トピック"] }) };
      }
      return { ok: true, json: async () => ({ body: "## 定義\n本文" }) };
    }) as any;
  };

  it("除外の判定が true の資料は送られない（ほかの資料は進む）", async () => {
    mockServer();
    const { deps } = makeSourceDeps({ isSourceExcluded: async (id) => id === "note-ex" });
    const result = await runSourceTopicStage(
      [{ id: "note-ex", title: "外した資料", text: "ZXSECRET" }, { id: "note-1", title: "資料", text: "本文" }],
      deps,
    );
    const bodies = (global.fetch as any).mock.calls.map((c: any[]) => String(c[1]?.body));
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.some((b: string) => b.includes("ZXSECRET"))).toBe(false);
    expect(result).toMatchObject({ created: 1, failed: 0, excluded: 1 });
  });

  it("振り分けのあとに印が付いたら、改訂に送らず書かない", async () => {
    let excluded = false;
    mockServer(() => { excluded = true; });
    const { deps } = makeSourceDeps({ isSourceExcluded: async () => excluded });
    const result = await runSourceTopicStage([{ id: "note-1", title: "資料", text: "本文" }], deps);
    expect((global.fetch as any).mock.calls).toHaveLength(1);
    expect(deps.handleCreateWikiFile).not.toHaveBeenCalled();
    expect(result).toMatchObject({ created: 0, failed: 0, excluded: 1 });
  });

  it("長い資料の途中で印が付いたら次の窓を送らず、まだ書いていない改訂も保存しない", async () => {
    let excluded = false;
    let routes = 0;
    global.fetch = vi.fn(async (url: string) => {
      if (String(url).includes("/route-topics")) {
        if (++routes === 2) excluded = true;
        return { ok: true, json: async () => ({ update: ["topic-1"], create: [] }) };
      }
      return { ok: true, json: async () => ({ body: "## 定義\n改訂した本文" }) };
    }) as any;
    const { deps, docs } = makeSourceDeps({
      existingTopicRefs: [{ id: "topic-1", title: "既存" }],
      isSourceExcluded: async () => excluded,
    });
    docs.set("wiki:topic-1", makeSourceTopicDoc("既存", "## 定義\n旧本文", ["note-0"]));
    const text = Array.from({ length: 12 }, () => "あ".repeat(1000)).join("\n\n");
    const result = await runSourceTopicStage([{ id: "note-1", title: "長い資料", text }], deps);

    expect(routes).toBe(2);
    expect(deps.handleSaveWikiFile).not.toHaveBeenCalled();
    expect(result).toMatchObject({ updated: 0, excluded: 1, touchedTopicIds: [] });
  });
});
