// @vitest-environment jsdom
// 開いているナレッジのページを AI が書き換えたら、画面も新しい本文にする。
// 古い本文のまま残ると、次に 1 文字打った保存が AI の書いた本文を消す（統合した内容が失われる）

import "./save-path-test-polyfills";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useFileManager } from "./use-file-manager";
import { registerProvider, setActiveProvider } from "../lib/storage/registry";
import { clearMediaIndexCache } from "../features/asset-browser";
import { clearLatestProcessIndex } from "../features/network-graph/process-index";
import { registerLivePeek } from "../lib/peek-save-queue";
import type { StorageProvider } from "../lib/storage/types";
import type { GraphiumDocument, GraphiumFile, WikiMeta } from "../lib/document-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function claimDoc(title: string, meta: Partial<WikiMeta> = {}): GraphiumDocument {
  return {
    version: 2,
    title,
    wikiMeta: {
      kind: "claim",
      derivedFromNotes: ["note-1"],
      derivedFromChats: [],
      generatedAt: "2026-01-01T00:00:00Z",
      generatedBy: { model: "test-model", version: "1.0.0" },
      ...meta,
    },
    pages: [{ id: "page-1", title: "Main", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as GraphiumDocument;
}

function setupProvider(seed: Record<string, GraphiumDocument>) {
  const wikiFiles = new Map(Object.entries(seed));
  const appData = new Map<string, unknown>();
  const loadWikiFile = vi.fn(async (id: string) => structuredClone(wikiFiles.get(id)!));
  const provider = {
    id: "test-ai-rewrite-open",
    displayName: "Test",
    async init() {},
    signIn() {},
    signOut() {},
    getAuthState: () => ({ isSignedIn: true, userEmail: "test@example.com" }),
    onAuthChange: () => () => {},
    listFiles: async (): Promise<GraphiumFile[]> => [],
    listWikiFiles: async (): Promise<GraphiumFile[]> =>
      [...wikiFiles].map(([id, doc]) => ({
        id,
        name: `${doc.title}.graphium.json`,
        modifiedTime: doc.modifiedAt,
        createdTime: doc.createdAt,
      })),
    loadWikiFile,
    saveWikiFile: async (id: string, doc: GraphiumDocument) => { wikiFiles.set(id, structuredClone(doc)); },
    extractFileId: () => null,
    getUserEmail: async () => "test@example.com",
    listMediaFiles: async () => [],
    readAppData: async (key: string) => appData.get(key) ?? null,
    writeAppData: async (key: string, data: unknown) => { appData.set(key, data); },
    clearCache() {},
  } as unknown as StorageProvider;
  registerProvider(provider);
  setActiveProvider("test-ai-rewrite-open");
  return { wikiFiles, loadWikiFile, appData };
}

beforeEach(() => {
  localStorage.clear();
  clearMediaIndexCache();
  clearLatestProcessIndex();
});

const withText = (title: string, text: string): GraphiumDocument => {
  const doc = claimDoc(title, { kind: "topic" });
  doc.pages[0].blocks = [{ id: "b1", type: "paragraph", content: [{ type: "text", text, styles: {} }], children: [] }] as never;
  return doc;
};
const shown = (doc: GraphiumDocument | null) => JSON.stringify(doc?.pages[0].blocks);

describe("開いているページを AI が書き換えたとき", () => {
  async function opened() {
    const { appData } = setupProvider({ t1: withText("話題 1", "前の本文"), t2: withText("話題 2", "別のページ") });
    const hook = renderHook(() => useFileManager(true));
    await waitFor(() => expect(hook.result.current.wikiMetas.size).toBe(2));
    await act(async () => { await hook.result.current.handleOpenWikiFile("t1"); });
    return { ...hook, appData };
  }
  const merged = withText("話題 1", "統合した本文");

  it("画面の本文を差し替えて、エディタを作り直す", async () => {
    const { result } = await opened();
    const key = result.current.editorKey;
    await act(async () => { await result.current.handleSaveWikiFile("t1", merged, { activityType: "wiki_cross_update" }); });
    expect(shown(result.current.activeDoc)).toContain("統合した本文");
    expect(result.current.editorKey).not.toBe(key);
    // 利用者が別のノートを開いた回とは見分けられる（テンプレートの編集画面を閉じないため）
    expect(result.current.rewrittenEditorKeyRef.current).toBe(result.current.editorKey);
    await act(async () => { await result.current.handleOpenWikiFile("t2"); });
    expect(result.current.rewrittenEditorKeyRef.current).not.toBe(result.current.editorKey);
  });

  it("ほかのページ・本文を変えない保存・人の編集の保存では、作り直さない", async () => {
    const { result } = await opened();
    const key = result.current.editorKey;
    const same = result.current.getCachedDoc("wiki:t1")!;
    await act(async () => {
      await result.current.handleSaveWikiFile("t2", withText("話題 2", "書き換え"), { activityType: "wiki_cross_update" });
      await result.current.handleSaveWikiFile("t1", { ...same, wikiMeta: { ...same.wikiMeta!, topicType: "concept" } } as GraphiumDocument, { activityType: "wiki_cross_update" });
      await result.current.handleSaveWikiFile("t1", withText("話題 1", "人が打った文"), { activityType: "human_edit" });
      await result.current.handleSaveWikiFile("t1", withText("話題 1", "人が打った文 2"));
    });
    expect(result.current.editorKey).toBe(key);
  });

  it("AI を待つあいだに人が直して保存していたら、画面の文を残す。その編集を元にした結果なら差し替える", async () => {
    const { result, appData } = await opened();
    const save = (doc: GraphiumDocument, activityType: "human_edit" | "wiki_merge") =>
      act(async () => { await result.current.handleSaveWikiFile("t1", doc, { activityType }); });
    const base = result.current.getCachedDoc("wiki:t1")!;
    await save({ ...base, pages: withText("話題 1", "待つあいだに打った文").pages }, "human_edit");
    const key = result.current.editorKey;
    await save({ ...base, pages: merged.pages }, "wiki_merge");
    expect(result.current.editorKey).toBe(key);
    // 保存先は統合した本文になるが、打った文は書き換え直前の版から戻せる
    expect(JSON.stringify([...appData])).toContain("待つあいだに打った文");

    await save({ ...result.current.getCachedDoc("wiki:t1")!, pages: withText("話題 1", "人がもう一度打った文").pages }, "human_edit");
    await save({ ...result.current.getCachedDoc("wiki:t1")!, pages: withText("話題 1", "それを元に書き直した本文").pages }, "wiki_merge");
    expect(shown(result.current.activeDoc)).toContain("それを元に書き直した本文");
  });

  it("打ちかけの編集があるときは、画面を差し替えない", async () => {
    const { result } = await opened();
    const key = result.current.editorKey;
    const off = registerLivePeek("wiki:t1", { hasUnsaved: () => true } as never);
    await act(async () => { await result.current.handleSaveWikiFile("t1", merged, { activityType: "wiki_cross_update" }); });
    off();
    expect(result.current.editorKey).toBe(key);
  });
});
