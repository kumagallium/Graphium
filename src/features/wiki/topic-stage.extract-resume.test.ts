// 抜き出しの途中で終わった資料を、続きの区間から読めること。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runSourceTopicStage, type SourceTopicStageDeps, type SourceTopicStageInput } from "./topic-stage";
import { splitIntoWindows } from "./source-windows";
import { createExtractProgressStore, parseExtractProgress, type ExtractProgress } from "./extract-progress";
import type { GraphiumDocument } from "../../lib/document-types";

// 4 区間になる資料（どの文も 1 回だけ出る）
const SENTENCES = Array.from({ length: 420 }, (_, i) => `これは${i + 1}番目の文で、ほかには無い事実を書いている。`);
const TEXT = SENTENCES.join("\n");
const SOURCE: SourceTopicStageInput = { id: "note-1", title: "長い資料", text: TEXT };
const OLD = "旧本文[[source:note-0]]";

function topicDoc(title: string, body: string, sources: string[], kind: "topic" | "answer" = "topic"): GraphiumDocument {
  const now = new Date().toISOString();
  return {
    version: 2, title, source: "ai", createdAt: now, modifiedAt: now,
    pages: [{ id: "main", title, blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    wikiMeta: {
      kind, derivedFromNotes: sources, derivedFromChats: [], derivedFromClaims: [], topicMarkdown: body,
      generatedAt: now, generatedBy: { model: "m", version: "1" },
    },
  };
}

/** アプリを開き直しても残るもの（ページ・控え）。deps は起動ごとに作り直す */
function makeVault() {
  const docs = new Map<string, GraphiumDocument>([["topic-1", topicDoc("既存", OLD, ["note-0"])]]);
  const files = new Map<string, unknown>();
  let seq = 0;
  const store = createExtractProgressStore({
    readAppData: async (k) => structuredClone(files.get(k) ?? null),
    writeAppData: async (k, v) => void files.set(k, structuredClone(v)),
    listAppDataKeys: async (prefix) => [...files.keys()].filter((k) => k.startsWith(prefix)),
    deleteAppData: async (k) => void files.delete(k),
  })!;
  const open = (overrides: Partial<SourceTopicStageDeps> = {}): SourceTopicStageDeps => ({
    loadDoc: async (id) => docs.get(id.replace(/^wiki:/, "")) ?? null,
    getCachedDoc: () => null,
    handleSaveWikiFile: async (id, doc) => { docs.set(id, doc); return true; },
    handleCreateWikiFile: async (doc) => { const id = `new-${seq++}`; docs.set(id, doc); return id; },
    existingTopicRefs: [...docs].map(([id, d]) => ({ id, title: d.title, ...(d.wikiMeta?.kind === "answer" ? { kind: "answer" as const } : {}) })),
    findTopicsCitingSource: (sid) => [...docs].filter(([, d]) => d.wikiMeta?.derivedFromNotes?.includes(sid)).map(([id]) => id),
    locale: "ja", knowledgeSchema: "schema", writeMode: "extract",
    resolveSource: async () => undefined, resolveReviseParallel: async () => undefined,
    extractProgress: store, log: () => {},
    ...overrides,
  });
  const body = (id: string) => docs.get(id)?.wikiMeta?.topicMarkdown ?? "";
  const byTitle = (title: string) => [...docs].find(([, d]) => d.title === title)?.[0] ?? "";
  return { docs, open, store, body, byTitle, progress: () => new Map([...files.values()].map((f) => { const p = parseExtractProgress(f)!; return [p.sourceId, p.progress] as [string, ExtractProgress]; })) };
}

type Hook = (section: number) => "hang" | "fail" | undefined;
/** 区間 n の事実を「既存」「概要」に 1 行ずつ足す。hook で、その区間の抜き出しを止める・失敗させる */
function serve(hook: Hook = () => undefined) {
  const calls: string[] = [];
  let hung!: () => void;
  const reachedHang = new Promise<void>((r) => { hung = r; });
  global.fetch = vi.fn(async (url: string, init: any) => {
    const path = String(url).split("/").pop()!;
    const body = JSON.parse(init.body);
    if (path === "route-topics") {
      calls.push("route");
      const has = (t: string) => body.existingTopics?.some((e: any) => e.title === t);
      const refs = (body.existingTopics ?? []).filter((e: any) => ["既存", "概要"].includes(e.title)).map((e: any) => e.id);
      return { ok: true, json: async () => ({ update: refs, create: has("概要") ? [] : ["概要"] }) };
    }
    if (path === "extract-window") {
      calls.push(`extract:${body.section?.index}`);
      const act = hook(body.section?.index);
      if (act === "hang") { hung(); return new Promise(() => {}); }
      if (act === "fail") return { ok: false, status: 500, text: async () => "{}", json: async () => ({}) };
      const no = (t: string) => body.topics.findIndex((x: any) => x.title === t) + 1;
      const idx = body.section.index;
      const inWindow = SENTENCES.filter((f) => body.source.text.includes(f));
      const quote = inWindow[Math.floor(inWindow.length / 2)];
      return {
        ok: true,
        json: async () => ({
          facts: ["既存", "概要"].map((t) => ({ topics: [no(t)], quotes: [quote], text: `${t}への行${idx}。` })).filter((f) => f.topics[0] > 0),
          badLines: 0,
        }),
      };
    }
    calls.push(path);
    return { ok: true, json: async () => ({ body: `書き直した本文${calls.length}[[source:note-1]]` }) };
  }) as any;
  return { calls, reachedHang };
}

const extracted = (calls: string[]) => calls.filter((c) => c.startsWith("extract:"));

describe("抜き出しの再開", () => {
  const originalFetch = global.fetch;
  let expected: { old: string; main: string };
  beforeEach(async () => {
    expect(splitIntoWindows(TEXT)).toHaveLength(4);
    // 止めずに最後まで読んだときの本文
    const v = makeVault();
    serve();
    await runSourceTopicStage([SOURCE], v.open());
    expected = { old: v.body("topic-1"), main: v.body(v.byTitle("概要")) };
    expect(expected.old.split("\n")).toHaveLength(5);
    expect(expected.main.split("\n")).toHaveLength(4);
    expect(v.progress().size).toBe(0);
  });
  afterEach(() => { global.fetch = originalFetch; });

  /** 指定の区間を読んでいる間にアプリが落ちた状態を作る */
  const crashAt = async (section: number, overrides: Partial<SourceTopicStageDeps> = {}) => {
    const v = makeVault();
    const s = serve((n) => (n === section ? "hang" : undefined));
    void runSourceTopicStage([SOURCE], v.open(overrides));
    await s.reachedHang;
    return v;
  };

  it("落ちた区間から読み、ページの本文は止めずに読んだときと同じになる", async () => {
    const v = await crashAt(3);
    const { calls } = serve();
    const result = await runSourceTopicStage([SOURCE], v.open());
    expect(calls).not.toContain("revise-topic");
    expect(extracted(calls)).toEqual(["extract:3", "extract:4"]);
    expect({ old: v.body("topic-1"), main: v.body(v.byTitle("概要")) }).toEqual(expected);
    expect(result).toMatchObject({ created: 0, updated: 2, failed: 0 });
    expect(v.progress().size).toBe(0);
  });

  it("2 回落ちても、読み終えた区間は読み直さない", async () => {
    const v = await crashAt(2);
    const s = serve((n) => (n === 4 ? "hang" : undefined));
    void runSourceTopicStage([SOURCE], v.open());
    await s.reachedHang;
    const { calls } = serve();
    await runSourceTopicStage([SOURCE], v.open());
    expect(extracted(calls)).toEqual(["extract:4"]);
    expect(v.body("topic-1")).toBe(expected.old);
  });

  it("新しいページを作った直後、控えを書く前に落ちても、抜き出しで続ける", async () => {
    const v = makeVault();
    serve();
    let n = 0;
    const stalled = new Promise<void>((resolve) => {
      const extractProgress = {
        ...v.store,
        // 1 回目（区間を読む前）と 2 回目（ページを作る前）は書け、3 回目（作ったあと）で落ちる
        save: (id: string, p: any) => { if (p && ++n === 3) { resolve(); return new Promise<void>(() => {}); } return v.store.save(id, p); },
      };
      void runSourceTopicStage([SOURCE], v.open({ extractProgress }));
    });
    await stalled;
    expect(v.byTitle("概要")).not.toBe("");
    const { calls } = serve();
    await runSourceTopicStage([SOURCE], v.open());
    expect(calls).not.toContain("revise-topic");
    expect(extracted(calls)).toEqual(["extract:2", "extract:3", "extract:4"]);
    expect({ old: v.body("topic-1"), main: v.body(v.byTitle("概要")) }).toEqual(expected);
  });

  it("利用者が止めたあとも続きから読む。整理には前の行も渡す", async () => {
    const v = makeVault();
    const stop = new AbortController();
    serve((n) => { if (n === 3) stop.abort(); return undefined; });
    await runSourceTopicStage([SOURCE], v.open({ signal: stop.signal }));
    expect(v.body("topic-1")).toContain("既存への行2。");
    const organizeTopics = vi.fn(async (_pages: any[]) => new Map<string, string>());
    const { calls } = serve();
    await runSourceTopicStage([SOURCE], v.open({ organizeTopics }));
    expect(extracted(calls)).toEqual(["extract:3", "extract:4"]);
    expect(organizeTopics.mock.calls[0][0].find((p) => p.id === "topic-1").addedLines).toHaveLength(4);
    expect({ old: v.body("topic-1"), main: v.body(v.byTitle("概要")) }).toEqual(expected);
  });

  it("失敗した区間があれば控えを残し、次はその区間だけ読む", async () => {
    const v = makeVault();
    serve((n) => (n === 2 ? "fail" : undefined));
    expect((await runSourceTopicStage([SOURCE], v.open())).failed).toBe(1);
    expect([...v.progress().keys()]).toEqual(["note-1"]);
    const { calls } = serve();
    await runSourceTopicStage([SOURCE], v.open());
    expect(extracted(calls)).toEqual(["extract:2"]);
    expect(v.body("topic-1").split("\n").sort()).toEqual(expected.old.split("\n").sort());
    expect(v.progress().size).toBe(0);
  });

  it("整理の途中で落ちたら、区間は読まずに整理からやり直す", async () => {
    const v = makeVault();
    serve();
    await new Promise<void>((resolve) => {
      void runSourceTopicStage([SOURCE], v.open({ organizeTopics: () => { resolve(); return new Promise(() => {}); } }));
    });
    const organizeTopics = vi.fn(async () => new Map<string, string>());
    const { calls } = serve();
    await runSourceTopicStage([SOURCE], v.open({ organizeTopics }));
    expect(calls).toEqual([]);
    expect(organizeTopics).toHaveBeenCalledTimes(1);
    expect(v.body("topic-1")).toBe(expected.old);
  });

  it("保存の途中で落ちたら、AI を呼ばず、整理した本文の残りを保存する", async () => {
    const v = makeVault();
    serve();
    const organize = async (pages: any[]) => new Map(pages.map((p) => [p.id, `## 整理済み\n${p.body}`] as [string, string]));
    await new Promise<void>((resolve) => {
      let saves = 0;
      void runSourceTopicStage([SOURCE], v.open({
        organizeTopics: organize,
        handleSaveWikiFile: async (id, doc) => { if (++saves === 2) { resolve(); return new Promise<boolean>(() => {}); } v.docs.set(id, doc); return true; },
      }));
    });
    const organizeTopics = vi.fn(organize);
    const { calls } = serve();
    await runSourceTopicStage([SOURCE], v.open({ organizeTopics }));
    expect(calls).toEqual([]);
    expect(organizeTopics).not.toHaveBeenCalled();
    expect({ old: v.body("topic-1"), main: v.body(v.byTitle("概要")) }).toEqual({ old: `## 整理済み\n${expected.old}`, main: `## 整理済み\n${expected.main}` });
    expect(v.progress().size).toBe(0);
  });

  it("間に利用者がページを直していたら、その直しを残し、消した行を戻さない", async () => {
    const v = await crashAt(3);
    const mainId = v.byTitle("概要");
    v.docs.set(mainId, topicDoc("概要", "利用者が書き直した文", ["note-1"]));
    v.docs.set("topic-1", topicDoc("既存", `${OLD}\n利用者が足した文`, ["note-0"]));
    serve();
    await runSourceTopicStage([SOURCE], v.open());
    expect(v.body(mainId)).toMatch(/^利用者が書き直した文\n/);
    expect(v.body(mainId)).not.toContain("概要への行1。");
    expect(v.body(mainId)).toContain("概要への行4。");
    expect(v.body("topic-1").split("\n")).toHaveLength(6);
  });

  it("間に消したページは作り直さない", async () => {
    const v = await crashAt(3);
    const mainId = v.byTitle("概要");
    v.docs.delete("topic-1");
    serve();
    await runSourceTopicStage([SOURCE], v.open());
    expect(v.docs.has("topic-1")).toBe(false);
    expect(v.body(mainId)).toBe(expected.main);
  });

  it("書き直し途中の回答ページは、直されていなければ続きから、直されていれば利用者の本文を残す", async () => {
    for (const edited of [false, true]) {
      const v = makeVault();
      v.docs.set("topic-1", topicDoc("既存", "答え", [], "answer"));
      const s = serve((n) => (n === 3 ? "hang" : undefined));
      void runSourceTopicStage([SOURCE], v.open());
      await s.reachedHang;
      if (edited) v.docs.set("topic-1", topicDoc("既存", "利用者の答え", [], "answer"));
      serve();
      const sent: string[] = [];
      const inner = global.fetch as any;
      global.fetch = vi.fn((url: string, init: any) => {
        if (String(url).includes("revise-topic")) sent.push(JSON.parse(init.body).currentBody);
        return inner(url, init);
      }) as any;
      await runSourceTopicStage([SOURCE], v.open());
      expect(sent[0]).toMatch(edited ? /^利用者の答え$/ : /^書き直した本文/);
    }
  });

  it("資料の本文が変わっていたら控えを捨て、読み直しの経路で処理する", async () => {
    const v = await crashAt(3);
    const { calls } = serve();
    await runSourceTopicStage([{ ...SOURCE, text: `書き足した文。\n${TEXT}` }], v.open());
    expect(calls).toContain("revise-topic");
    expect(extracted(calls)).toEqual([]);
    expect(v.progress().size).toBe(0);
  });

  it("本文の前後の空白だけの違いは、同じ資料とみなす", async () => {
    const v = await crashAt(3);
    const { calls } = serve();
    await runSourceTopicStage([{ ...SOURCE, text: `${TEXT}\n` }], v.open());
    expect(extracted(calls)).toEqual(["extract:3", "extract:4"]);
  });

  it("書き直しの方式で最後まで読めたら控えを消す。失敗したら残す（読み終えたと数えない）", async () => {
    const v = await crashAt(3);
    global.fetch = vi.fn(async () => ({ ok: false, status: 500, text: async () => "{}", json: async () => ({}) })) as any;
    await runSourceTopicStage([SOURCE], v.open({ writeMode: "revise" }));
    expect(v.progress().size).toBe(1);
    serve();
    await runSourceTopicStage([SOURCE], v.open({ writeMode: "revise" }));
    expect(v.progress().size).toBe(0);
  });

  it("新しいページを作れなかったら、その行を控えて次に作る", async () => {
    const v = makeVault();
    serve();
    const first = await runSourceTopicStage([SOURCE], v.open({ handleCreateWikiFile: async () => { throw new Error("disk full"); } }));
    expect(first.failed).toBe(1);
    expect(v.byTitle("概要")).toBe("");
    const { calls } = serve();
    await runSourceTopicStage([SOURCE], v.open());
    expect(calls).toEqual([]);
    expect(v.body(v.byTitle("概要"))).toBe(expected.main);
    expect(v.progress().size).toBe(0);
  });

  it("続きを読むときに読めないページがあれば、その行だけ控えに残し、ほかは進める", async () => {
    const v = await crashAt(3);
    serve();
    const open = v.open();
    const result = await runSourceTopicStage([SOURCE], { ...open, loadDoc: async (id) => (id === "wiki:topic-1" ? null : open.loadDoc(id)) });
    expect(result.failed).toBe(1);
    expect(v.body(v.byTitle("概要"))).toBe(expected.main);
    expect(v.body("topic-1")).toBe(OLD);
    expect(v.progress().size).toBe(1);
    const { calls } = serve();
    await runSourceTopicStage([SOURCE], v.open());
    expect(calls).toEqual([]);
    expect(v.body("topic-1")).toBe(expected.old);
    expect(v.progress().size).toBe(0);
  });

  it("書き直しの方式でページを保存できなかったら、失敗と数えて控えを残す", async () => {
    const v = await crashAt(3);
    serve();
    const result = await runSourceTopicStage([SOURCE], v.open({ writeMode: "revise", handleSaveWikiFile: async () => false }));
    expect(result.failed).toBeGreaterThan(0);
    expect(v.progress().size).toBe(1);
  });

  it("ノートに書き足したあとで続けたら、控えを使わず読み直す（読んでいる間の書き足しも）", async () => {
    const text = `${TEXT}\n読んでいる間に書き足した文。`;
    const v = await crashAt(3, { resolveSource: async () => ({ title: SOURCE.title, text }) });
    const { calls } = serve();
    await runSourceTopicStage([{ ...SOURCE, text }], v.open());
    expect(calls).toContain("revise-topic");
  });

  it("作る前に止まったページと同じ題のページができていたら、そこに足す（2 枚にしない）", async () => {
    for (const [body, sources] of [["ほかの資料の文[[source:note-9]]", ["note-9"]], [null, ["note-1", "note-9"]]] as const) {
      const v = makeVault();
      serve();
      await new Promise<void>((resolve) => {
        void runSourceTopicStage([SOURCE], v.open({ handleCreateWikiFile: () => { resolve(); return new Promise(() => {}); } }));
      });
      const line = [...v.progress().values()][0].pending[0].lines[0];
      v.docs.set("made", topicDoc("概要", body ?? `${line}\nほかの資料の文[[source:note-9]]`, [...sources]));
      serve();
      // 1 回目はそのページを読めない。もう 1 枚作らず、次に足す
      const open = v.open();
      await runSourceTopicStage([SOURCE], { ...open, loadDoc: async (id) => (id === "wiki:made" ? null : open.loadDoc(id)) });
      expect(v.progress().size).toBe(1);
      await runSourceTopicStage([SOURCE], v.open());
      expect([...v.docs.values()].filter((d) => d.title === "概要")).toHaveLength(1);
      expect(v.body("made")).toContain("ほかの資料の文");
      expect(v.body("made").split("\n").filter((l) => l === line)).toHaveLength(1);
      expect(v.body("made")).toContain("概要への行4。");
    }
  });

  it("保存したページを利用者が直したあとで続けても、消した行・整理で外した行を戻さない", async () => {
    const v = makeVault();
    serve();
    // 整理で 1 行外す。「既存」を保存したあと、主題のページの保存で落ちる
    const organize = async (pages: any[]) => new Map(pages.map((p) => [p.id, p.body.split("\n").filter((l: string) => !l.includes("への行2。")).join("\n")] as [string, string]));
    await new Promise<void>((resolve) => {
      let saves = 0;
      void runSourceTopicStage([SOURCE], v.open({
        organizeTopics: organize,
        handleSaveWikiFile: async (id, doc) => { if (++saves === 2) { resolve(); return new Promise<boolean>(() => {}); } v.docs.set(id, doc); return true; },
      }));
    });
    const edited = v.body("topic-1").split("\n").filter((l) => !l.includes("への行1。")).join("\n") + "\n利用者の文";
    v.docs.set("topic-1", topicDoc("既存", edited, ["note-0", "note-1"]));
    serve();
    await runSourceTopicStage([SOURCE], v.open({ organizeTopics: organize }));
    expect(v.body("topic-1")).toBe(edited);
    expect(v.body(v.byTitle("概要"))).not.toContain("への行2。");
  });

  it("取り込みと再開で本文の取り出し方が違っても、同じ資料なら続きから読む", async () => {
    const other = `読み直しの経路の本文。\n${TEXT}`;
    for (const id of ["url:https://example.com/a", "pdf:file-1"]) {
      const v = makeVault();
      const s = serve((n) => (n === 3 ? "hang" : undefined));
      void runSourceTopicStage([{ ...SOURCE, id }], v.open({ resolveSource: async () => ({ title: SOURCE.title, text: other }) }));
      await s.reachedHang;
      const { calls } = serve();
      await runSourceTopicStage([{ ...SOURCE, id, text: other }], v.open());
      expect(extracted(calls)).toEqual(["extract:3", "extract:4"]);
      expect(v.body("topic-1").split("\n")).toHaveLength(5);
    }
  });

  it("「参照しない」になった資料の控えは消す（始める前・読んでいる途中）", async () => {
    const before = await crashAt(3);
    serve();
    await runSourceTopicStage([SOURCE], before.open({ isSourceExcluded: async () => true }));
    expect(before.progress().size).toBe(0);

    const during = makeVault();
    let excluded = false;
    serve((n) => { if (n === 3) excluded = true; return undefined; });
    await runSourceTopicStage([SOURCE], during.open({ isSourceExcluded: async () => excluded }));
    expect(during.progress().size).toBe(0);
  });

  it("控えの読み書きに失敗しても、最後まで読んで保存する", async () => {
    const v = makeVault();
    serve();
    const broken = async () => { throw new Error("disk full"); };
    await runSourceTopicStage([SOURCE], v.open({ extractProgress: { load: broken, save: broken, unfinishedIds: broken } }));
    expect(v.body("topic-1")).toBe(expected.old);
  });

  it("1 区間に収まる資料では控えを書かない", async () => {
    const v = makeVault();
    serve();
    const save = vi.fn(v.store.save);
    await runSourceTopicStage([{ ...SOURCE, text: SENTENCES[0] }], v.open({ extractProgress: { ...v.store, save } }));
    expect(save.mock.calls.filter(([, p]) => p !== null)).toEqual([]);
  });
});
