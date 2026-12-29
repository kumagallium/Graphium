// @vitest-environment jsdom
// useSourceCheck のフック振る舞いテスト（仕様 2-e）。
// - runOne: 1 ドキュメントだけ実行して保存する（出典が通常ノートのケース）
// - planForLint: 対象・範囲（unchecked/stale/all）で対象を絞り込む
// - resolveSourceCheckTitles: sourceId → 表示名の解決

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import {
  useSourceCheck,
  resolveSourceCheckTitles,
  lintCandidates,
  type UseSourceCheckDeps,
} from "./use-source-check";
import * as buildStatements from "./build-statements";
import * as checkApi from "./api";
import { claimHashBody, computeClaimHash } from "./claim-hash";
import type { GraphiumDocument, SourceCheckEntry, SourceCheckProfile, WikiMetaSummary } from "../../lib/document-types";
import type { GraphiumIndex } from "../navigation/index-file";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";

function claimDoc(title: string, derivedFromNotes: string[]): GraphiumDocument {
  return {
    version: 2,
    title,
    pages: [
      {
        id: "p1",
        title: "Main",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "本文" }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    wikiMeta: {
      kind: "claim",
      derivedFromNotes,
      derivedFromChats: [],
      generatedAt: "2026-01-01T00:00:00Z",
      generatedBy: { model: "m", version: "1.0.0" },
    },
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as GraphiumDocument;
}

function noteDoc(text: string): GraphiumDocument {
  return {
    version: 2,
    title: "出典ノート",
    pages: [
      {
        id: "p1",
        title: "Main",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as GraphiumDocument;
}

function makeDeps(overrides: Partial<UseSourceCheckDeps> = {}): UseSourceCheckDeps {
  const docs = new Map<string, GraphiumDocument>();
  return {
    noteIndex: null,
    rawNoteIndex: { schemaVersion: 1, notes: [] } as unknown as GraphiumIndex,
    mediaIndex: null,
    captureIndex: null,
    wikiFiles: [],
    wikiMetas: new Map<string, WikiMetaSummary>(),
    getCachedDoc: (id: string) => docs.get(id),
    loadDoc: async (id: string) => docs.get(id) ?? null,
    saveWikiFile: vi.fn(async () => undefined),
    activeFileId: null,
    reopenActiveWikiFile: vi.fn(),
    // wiki-log（IndexedDB）は jsdom テスト環境では使えないため既定ロガーを差し替える
    // （run.test.ts と同じ流儀）。
    logger: vi.fn(async () => undefined),
    ...overrides,
  };
}

// 照合は「AI の扱い」の印を読み終えてから動く。試験では、印なしで読み終えた状態にしておく
beforeEach(() => {
  __setTrustFileForTest(emptyTrustFile());
});

describe("useSourceCheck.runOne", () => {
  // sourceIds が空の知見は 1-c の "not-recorded" で LLM を呼ばず即座に source-missing に
  // なる（plan.ts / run.ts の既存挙動）。LLM ネットワーク呼び出しをモックせずに
  // 「実行 → 保存」の配線だけを検証できる、この経路をフックのテストに使う。
  it("出典の記録が無い知見は LLM を呼ばず source-missing として保存する", async () => {
    const claim = claimDoc("知見1", []);
    const docs = new Map<string, GraphiumDocument>([["wiki:c1", claim]]);
    const saveWikiFile = vi.fn(async (_id: string, _doc: GraphiumDocument) => undefined);
    const deps = makeDeps({
      getCachedDoc: (id) => docs.get(id),
      loadDoc: async (id) => docs.get(id) ?? null,
      saveWikiFile,
    });

    const { result } = renderHook(() => useSourceCheck(deps));

    await act(async () => {
      await result.current.runOne("c1");
    });

    expect(saveWikiFile).toHaveBeenCalledTimes(1);
    const [savedId, savedDoc] = saveWikiFile.mock.calls[0];
    expect(savedId).toBe("c1");
    expect(savedDoc.wikiMeta?.sourceCheck?.verdict).toBe("source-missing");
    expect(savedDoc.wikiMeta?.sourceCheck?.entries[0].missingReason).toBe("not-recorded");
    expect(result.current.runningDocId).toBeNull();
  });

  it("実行中は runningDocId にドキュメント ID が入り、完了後に null に戻る", async () => {
    const claim = claimDoc("知見1", []);
    const docs = new Map<string, GraphiumDocument>([["wiki:c1", claim]]);
    const deps = makeDeps({
      getCachedDoc: (id) => docs.get(id),
      loadDoc: async (id) => docs.get(id) ?? null,
    });
    const { result } = renderHook(() => useSourceCheck(deps));

    let running!: Promise<unknown>;
    act(() => {
      running = result.current.runOne("c1");
    });
    expect(result.current.runningDocId).toBe("c1");

    await act(async () => {
      await running;
    });
    await waitFor(() => expect(result.current.runningDocId).toBeNull());
  });

  it("同じドキュメントの 2 回目の呼び出しは実行中なら無視される", async () => {
    const claim = claimDoc("知見1", []);
    const docs = new Map<string, GraphiumDocument>([["wiki:c1", claim]]);
    const saveWikiFile = vi.fn(async () => undefined);
    const deps = makeDeps({
      getCachedDoc: (id) => docs.get(id),
      loadDoc: async (id) => docs.get(id) ?? null,
      saveWikiFile,
    });
    const { result } = renderHook(() => useSourceCheck(deps));

    let p1!: Promise<unknown>;
    let p2!: Promise<unknown>;
    act(() => {
      p1 = result.current.runOne("c1");
      p2 = result.current.runOne("c1");
    });
    await act(async () => {
      await Promise.all([p1, p2]);
    });
    // 2 回目は runningDocId が塞がっているため二重実行にならない
    expect(saveWikiFile).toHaveBeenCalledTimes(1);
  });
});

describe("useSourceCheck.recheckUndecided", () => {
  async function setup(patch: { claimHash?: string } = {}) {
    const topic = claimDoc("トピック", ["n1", "n2"]);
    topic.wikiMeta = { ...topic.wikiMeta!, kind: "topic", topicMarkdown: "x" } as GraphiumDocument["wikiMeta"];
    topic.pages[0].blocks = [
      { id: "b1", type: "paragraph", content: [{ type: "text", text: "混在する文。" }] },
      { id: "b2", type: "paragraph", content: [{ type: "text", text: "裏づけのある文。" }] },
    ] as GraphiumDocument["pages"][number]["blocks"];
    const statements = [
      { id: "t1#b1", docId: "t1", title: "トピック", body: "混在する文。", hashBody: claimHashBody(topic), sourceIds: ["n1", "n2"], statement: "混在する文。", statementBlockId: "b1" },
      { id: "t1#b2", docId: "t1", title: "トピック", body: "裏づけのある文。", hashBody: claimHashBody(topic), sourceIds: ["n2"], statement: "裏づけのある文。", statementBlockId: "b2" },
    ];
    vi.spyOn(buildStatements, "buildSourceCheckStatements").mockReturnValue(statements);
    const e = (st: string, sourceId: string, verdict: SourceCheckEntry["verdict"]) =>
      ({ sourceId, sourceKind: "note", verdict, rationale: "r", statement: st, statementBlockId: st }) as SourceCheckEntry;
    topic.wikiMeta!.sourceCheck = {
      verdict: "not-in-source", checkedAt: "old", checkedBy: "m1",
      claimHash: patch.claimHash ?? (await computeClaimHash("トピック", claimHashBody(topic))),
      entries: [e("b1", "n1", "not-in-source"), e("b1", "n2", "unclear"), e("b2", "n2", "supported")],
    };
    const docs = new Map<string, GraphiumDocument>([["wiki:t1", topic], ["n1", noteDoc("資料1")], ["n2", noteDoc("混在する文。")]]);
    const calls: { source: string; claims: string[] }[] = [];
    vi.spyOn(checkApi, "callCheckSourcesApi").mockImplementation(async (source, claims) => {
      calls.push({ source: source.id, claims: claims.map((c) => c.id) });
      return { model: "m2", results: claims.map((c) => ({ claimId: c.id, verdict: "supported" as const, rationale: "ok", quote: "混在する文。" })) };
    });
    const saveWikiFile = vi.fn(async (_id: string, _doc: GraphiumDocument) => undefined);
    const { result } = renderHook(() => useSourceCheck(makeDeps({
      rawNoteIndex: { schemaVersion: 1, notes: [{ noteId: "n1", title: "資料1" }, { noteId: "n2", title: "資料2" }] } as unknown as GraphiumIndex,
      getCachedDoc: (id) => docs.get(id),
      loadDoc: async (id) => docs.get(id) ?? null,
      saveWikiFile,
    })));
    return { result, calls, saveWikiFile, docs, topic };
  }
  afterEach(() => vi.restoreAllMocks());

  it("混ざった文 × 判定できなかった出典だけを照合し、ほかの判定は残して保存する", async () => {
    const { result, calls, saveWikiFile } = await setup();
    let merged: SourceCheckProfile | undefined;
    await act(async () => { merged = await result.current.recheckUndecided("t1"); });
    expect(calls).toEqual([{ source: "n2", claims: ["t1#b1"] }]);
    expect(merged?.entries.map((x) => x.verdict)).toEqual(["not-in-source", "supported", "supported"]);
    expect(saveWikiFile.mock.calls[0][1].wikiMeta?.sourceCheck).toEqual(merged);
  });

  it("照合のあとで本文が変わっていれば、ページ全体を照合し直す", async () => {
    const { result, calls } = await setup({ claimHash: "sha256:old" });
    await act(async () => { await result.current.recheckUndecided("t1"); });
    expect(calls.map((c) => c.source).sort()).toEqual(["n1", "n2"]);
  });

  it.each([
    ["確認した", { dismissed: true }],
    ["結果を消した", null],
  ])("待つあいだに人が%sなら巻き戻さない", async (_label, change) => {
    const { result, saveWikiFile, docs, topic } = await setup();
    vi.mocked(checkApi.callCheckSourcesApi).mockImplementation(async (_s, claims) => {
      const old = topic.wikiMeta!.sourceCheck!;
      docs.set("wiki:t1", { ...topic, wikiMeta: { ...topic.wikiMeta!, sourceCheck: change ? { ...old, ...change } : undefined } });
      return { model: "m2", results: claims.map((c) => ({ claimId: c.id, verdict: "supported" as const, rationale: "ok" })) };
    });
    let merged: SourceCheckProfile | undefined;
    await act(async () => { merged = await result.current.recheckUndecided("t1"); });
    if (change) expect(saveWikiFile.mock.calls[0][1].wikiMeta?.sourceCheck?.dismissed).toBe(true);
    else expect(saveWikiFile).not.toHaveBeenCalled();
    expect(merged?.dismissed).toBe(change ? true : undefined);
  });

  it("中断されていれば何も書かない", async () => {
    const { result, calls, saveWikiFile } = await setup();
    const ac = new AbortController();
    ac.abort();
    let merged: SourceCheckProfile | undefined;
    await act(async () => { merged = await result.current.recheckUndecided("t1", ac.signal); });
    expect(merged).toBeUndefined();
    expect(calls).toEqual([]);
    expect(saveWikiFile).not.toHaveBeenCalled();
  });
});

describe("useSourceCheck 相互排他（runOne と runLintPlan は同じ ref を共有する）", () => {
  it("runOne 実行中に runLintPlan を呼んでも何もしない", async () => {
    const claim = claimDoc("知見1", []);
    const docs = new Map<string, GraphiumDocument>([["wiki:c1", claim]]);
    const saveWikiFile = vi.fn(async () => undefined);
    const wikiMetas = new Map<string, WikiMetaSummary>([["c1", { title: "知見1", kind: "claim" }]]);
    const deps = makeDeps({
      wikiFiles: [{ id: "c1" }],
      wikiMetas,
      getCachedDoc: (id) => docs.get(id),
      loadDoc: async (id) => docs.get(id) ?? null,
      saveWikiFile,
    });
    const { result } = renderHook(() => useSourceCheck(deps));

    let runOnePromise!: Promise<unknown>;
    let lintResult!: Awaited<ReturnType<typeof result.current.runLintPlan>>;
    act(() => {
      runOnePromise = result.current.runOne("c1");
    });
    expect(result.current.runningDocId).toBe("c1");

    const plan = await result.current.planForLint("claim", "unchecked");
    await act(async () => {
      lintResult = await result.current.runLintPlan(plan);
    });

    // runLintPlan は何もせず空の結果を返す。バッチ実行フラグも立たない
    expect(lintResult.profiles.size).toBe(0);
    expect(result.current.batchRunning).toBe(false);

    await act(async () => {
      await runOnePromise;
    });
    // runOne 自体は 1 回だけ保存している
    expect(saveWikiFile).toHaveBeenCalledTimes(1);
  });

  it("runLintPlan 実行中に runOne を呼んでも何もしない", async () => {
    const claim = claimDoc("知見1", []);
    const docs = new Map<string, GraphiumDocument>([["wiki:c1", claim]]);
    const saveWikiFile = vi.fn(async () => undefined);
    const wikiMetas = new Map<string, WikiMetaSummary>([["c1", { title: "知見1", kind: "claim" }]]);
    const deps = makeDeps({
      wikiFiles: [{ id: "c1" }],
      wikiMetas,
      getCachedDoc: (id) => docs.get(id),
      loadDoc: async (id) => docs.get(id) ?? null,
      saveWikiFile,
    });
    const { result } = renderHook(() => useSourceCheck(deps));

    const plan = await result.current.planForLint("claim", "unchecked");

    let lintPromise!: Promise<unknown>;
    act(() => {
      lintPromise = result.current.runLintPlan(plan);
    });
    expect(result.current.batchRunning).toBe(true);

    await act(async () => {
      await result.current.runOne("c1");
    });
    // runOne 側では何も保存していない（弾かれた）
    expect(result.current.runningDocId).toBeNull();

    await act(async () => {
      await lintPromise;
    });
    // 一括実行のほうは 1 件を保存し終えている
    expect(saveWikiFile).toHaveBeenCalledTimes(1);
  });
});

describe("useSourceCheck.planForLint", () => {
  it("scope: unchecked は sourceCheck 済みのドキュメントを除外する", async () => {
    const checked: GraphiumDocument = {
      ...claimDoc("済み", []),
      wikiMeta: {
        ...claimDoc("済み", []).wikiMeta!,
        sourceCheck: {
          verdict: "supported",
          entries: [],
          checkedAt: "2026-01-01T00:00:00Z",
          checkedBy: "m",
          claimHash: "sha256:whatever",
        },
      },
    };
    const unchecked = claimDoc("未照合", []);
    const docs = new Map<string, GraphiumDocument>([
      ["wiki:c1", checked],
      ["wiki:c2", unchecked],
    ]);
    const wikiMetas = new Map<string, WikiMetaSummary>([
      ["c1", { title: "済み", kind: "claim" }],
      ["c2", { title: "未照合", kind: "claim" }],
    ]);
    const deps = makeDeps({
      wikiFiles: [{ id: "c1" }, { id: "c2" }],
      wikiMetas,
      getCachedDoc: (id) => docs.get(id),
      loadDoc: async (id) => docs.get(id) ?? null,
    });
    const { result } = renderHook(() => useSourceCheck(deps));

    let plan!: Awaited<ReturnType<typeof result.current.planForLint>>;
    await act(async () => {
      plan = await result.current.planForLint("claim", "unchecked");
    });

    expect(plan.targetCount).toBe(1);
    expect(plan.plan.docCount).toBe(1);
  });

  it("target: topic は claim を対象に含めない", async () => {
    const claim = claimDoc("知見", []);
    const docs = new Map<string, GraphiumDocument>([["wiki:c1", claim]]);
    const wikiMetas = new Map<string, WikiMetaSummary>([["c1", { title: "知見", kind: "claim" }]]);
    const deps = makeDeps({
      wikiFiles: [{ id: "c1" }],
      wikiMetas,
      getCachedDoc: (id) => docs.get(id),
      loadDoc: async (id) => docs.get(id) ?? null,
    });
    const { result } = renderHook(() => useSourceCheck(deps));

    let plan!: Awaited<ReturnType<typeof result.current.planForLint>>;
    await act(async () => {
      plan = await result.current.planForLint("topic", "unchecked");
    });

    expect(plan.targetCount).toBe(0);
  });
});

describe("resolveSourceCheckTitles", () => {
  it("claim: 出典は wikiMetas から解決する", () => {
    const entries: SourceCheckEntry[] = [
      { sourceId: "claim:c2", sourceKind: "claim", verdict: "supported", rationale: "" },
    ];
    const titles = resolveSourceCheckTitles(entries, {
      noteIndex: null,
      mediaIndex: null,
      wikiMetas: new Map([["c2", { title: "引かれた知見", kind: "claim" } as WikiMetaSummary]]),
    });
    expect(titles["claim:c2"]).toBe("引かれた知見");
  });

  it("通常ノート出典は noteIndex から解決する", () => {
    const entries: SourceCheckEntry[] = [
      { sourceId: "note-a", sourceKind: "note", verdict: "supported", rationale: "" },
    ];
    const titles = resolveSourceCheckTitles(entries, {
      noteIndex: { schemaVersion: 1, notes: [{ noteId: "note-a", title: "ノートA" } as never] } as unknown as GraphiumIndex,
      mediaIndex: null,
      wikiMetas: new Map(),
    });
    expect(titles["note-a"]).toBe("ノートA");
  });

  it("解決できない出典はキーを持たない（呼び出し側で sourceId フォールバック）", () => {
    const entries: SourceCheckEntry[] = [
      { sourceId: "note-missing", sourceKind: "note", verdict: "supported", rationale: "" },
    ];
    const titles = resolveSourceCheckTitles(entries, { noteIndex: null, mediaIndex: null, wikiMetas: new Map() });
    expect(titles["note-missing"]).toBeUndefined();
  });
});

describe("lintCandidates", () => {
  it("「参照しない」のページ・手放したページ・対象外の種類を落とす", () => {
    const files = [{ id: "ok" }, { id: "ex" }, { id: "released" }, { id: "atom" }];
    const metas = new Map([["ok", { kind: "claim" }], ["ex", { kind: "claim" }], ["released", { kind: "claim" }], ["atom", { kind: "atom" }]]);
    const out = lintCandidates(files, metas, ["claim"], new Set(["released"]), (id) => id === "ex");
    expect(out).toEqual([{ id: "ok" }]);
  });
});
