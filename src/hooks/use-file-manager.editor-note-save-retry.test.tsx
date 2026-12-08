// @vitest-environment jsdom
// 通常のノートのエディタの保存が、ほかの保存（ナレッジの保存など）の最中に届いたとき。
// 以前は書かずに戻り、やり直しも無かった（編集は次に打つかノートを離れるまで保存先に入らない）。
// いまも書かずに戻る（未保存の印・離れるときの書き出しはこれまでどおり）が、空いたら
// エディタにやり直させる合図（editorSaveRetrySignal）を返す。ナレッジ版は
// use-file-manager.editor-wiki-save-retry.test.tsx。

import "./save-path-test-polyfills";
import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useFileManager, type EditorSaveTarget } from "./use-file-manager";
import { getActiveProvider, registerProvider, setActiveProvider } from "../lib/storage/registry";
import { clearMediaIndexCache } from "../features/asset-browser";
import { clearLatestProcessIndex } from "../features/network-graph/process-index";
import type { StorageProvider } from "../lib/storage/types";
import type { GraphiumDocument, GraphiumFile } from "../lib/document-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function page(text: string) {
  return {
    id: "page-1",
    title: "Main",
    blocks: [{ id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] }],
    labels: {},
    provLinks: [],
    knowledgeLinks: [],
  };
}

function topicDoc(title: string, text: string): GraphiumDocument {
  return {
    version: 6,
    title,
    source: "ai",
    wikiMeta: {
      kind: "topic",
      derivedFromNotes: ["note-1"],
      derivedFromChats: [],
      generatedAt: "2026-01-01T00:00:00Z",
      generatedBy: { model: "test-model", version: "1.0.0" },
    },
    pages: [page(text)],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as unknown as GraphiumDocument;
}

function noteDoc(title: string, text: string): GraphiumDocument {
  return {
    version: 6,
    title,
    pages: [page(text)],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as unknown as GraphiumDocument;
}

const bodyOf = (doc: GraphiumDocument | undefined) => JSON.stringify(doc?.pages?.[0]?.blocks ?? null);

/** 保存先。saveWikiFile は、先にファイルへ書いてから、応答を hold のあいだ返さない（遅い保存先） */
function setupProvider(wikiSeed: Record<string, GraphiumDocument>, noteSeed: Record<string, GraphiumDocument>) {
  const wikiFiles = new Map(Object.entries(wikiSeed));
  const noteFiles = new Map(Object.entries(noteSeed));
  const appData = new Map<string, unknown>();
  const wikiWrites: string[] = [];
  /** ノートへ書いた順（id と本文） */
  const noteWrites: { id: string; body: string }[] = [];
  let hold: Promise<void> | null = null;
  let releaseHold: (() => void) | null = null;
  const provider = {
    id: "test-editor-note-save-wait",
    displayName: "Test",
    async init() {},
    signIn() {},
    signOut() {},
    getAuthState: () => ({ isSignedIn: true, userEmail: "test@example.com" }),
    onAuthChange: () => () => {},
    listFiles: async (): Promise<GraphiumFile[]> =>
      [...noteFiles].map(([id, doc]) => ({
        id,
        name: `${doc.title}.graphium.json`,
        modifiedTime: doc.modifiedAt,
        createdTime: doc.createdAt,
      })),
    loadFile: async (id: string) => structuredClone(noteFiles.get(id)!),
    saveFile: async (id: string, doc: GraphiumDocument) => {
      noteFiles.set(id, structuredClone(doc));
      noteWrites.push({ id, body: bodyOf(doc) });
    },
    listWikiFiles: async (): Promise<GraphiumFile[]> =>
      [...wikiFiles].map(([id, doc]) => ({
        id,
        name: `${doc.title}.graphium.json`,
        modifiedTime: doc.modifiedAt,
        createdTime: doc.createdAt,
      })),
    loadWikiFile: async (id: string) => structuredClone(wikiFiles.get(id)!),
    saveWikiFile: async (id: string, doc: GraphiumDocument) => {
      wikiFiles.set(id, structuredClone(doc));
      wikiWrites.push(id);
      const waiting = hold;
      // 次の保存は待たせない（遅いのは 1 回だけ）
      hold = null;
      if (waiting) await waiting;
    },
    extractFileId: () => null,
    getUserEmail: async () => "test@example.com",
    listMediaFiles: async () => [],
    readAppData: async (key: string) => appData.get(key) ?? null,
    writeAppData: async (key: string, data: unknown) => { appData.set(key, data); },
    clearCache() {},
  } as unknown as StorageProvider;
  registerProvider(provider);
  setActiveProvider("test-editor-note-save-wait");
  return {
    noteFiles,
    noteWrites,
    wikiWrites,
    /** 次の saveWikiFile の応答を、返した関数を呼ぶまで止める */
    holdNextSave: () => {
      hold = new Promise<void>((resolve) => { releaseHold = resolve; });
      return () => releaseHold?.();
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  clearMediaIndexCache();
  clearLatestProcessIndex();
});

async function ready() {
  const mock = setupProvider(
    { t1: topicDoc("トピック 1", "ナレッジの本文") },
    { "note-1": noteDoc("ノート 1", "開いたときの本文") },
  );
  const hook = renderHook(() => useFileManager(true));
  await waitFor(() => expect(hook.result.current.wikiMetas.size).toBe(1));
  await waitFor(() => expect(hook.result.current.noteIndex?.notes.length).toBe(2));
  await act(async () => {
    await hook.result.current.handleOpenFile("note-1");
  });
  await waitFor(() => expect(hook.result.current.activeFileId).toBe("note-1"));
  const target: EditorSaveTarget = {
    key: "note-1",
    kind: "note",
    session: hook.result.current.editorKey,
    provider: getActiveProvider(),
  };
  const editorDoc = (text: string): GraphiumDocument => ({
    ...noteDoc("ノート 1", text),
  });
  /** エディタの外のナレッジの保存を、応答が返らない状態で始める */
  const startOutsideSave = async () => {
    const release = mock.holdNextSave();
    const base = hook.result.current.getCachedDoc("wiki:t1") ?? topicDoc("トピック 1", "ナレッジの本文");
    let outside!: Promise<boolean>;
    await act(async () => {
      outside = hook.result.current.handleSaveWikiFile("t1", { ...base, title: "トピック 1（改）" });
      await waitFor(() => expect(mock.wikiWrites.length).toBe(1));
    });
    return { release, outside };
  };
  return { ...mock, ...hook, target, editorDoc, startOutsideSave };
}

describe("saveEditorDoc — 通常のノートで、ほかの保存の最中に届いた保存", () => {
  it("書かずに戻り、空いたら合図が解決する。やり直しの保存でノートが書かれる", async () => {
    const { result, noteWrites, noteFiles, target, editorDoc, startOutsideSave } = await ready();
    noteWrites.length = 0;
    const { release, outside } = await startOutsideSave();
    let freed = false;
    const doc = editorDoc("あとから打った本文");

    await act(async () => {
      // ナレッジの保存の最中に、ノートの保存が届く → 書かずに戻る
      expect(await result.current.saveEditorDoc(target, doc)).toBe(false);
      const signal = result.current.editorSaveRetrySignal(target);
      expect(signal).not.toBeNull();
      void signal!.then(() => { freed = true; });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // 進行中の保存が返るまでは解決せず、ノートは書かれていない
    expect(freed).toBe(false);
    expect(noteWrites.length).toBe(0);

    await act(async () => {
      release();
      expect(await outside).toBe(true);
      await waitFor(() => expect(freed).toBe(true));
      expect(await result.current.saveEditorDoc(target, doc)).toBe(true);
    });
    expect(noteWrites.map((w) => w.id)).toEqual(["note-1"]);
    expect(bodyOf(noteFiles.get("note-1"))).toContain("あとから打った本文");
    expect(result.current.isSavingNow()).toBe(false);
    // 書けたあとは合図を出さない
    expect(result.current.editorSaveRetrySignal(target)).toBeNull();
  });

  it("合図は 1 回きり（2 度目は null）", async () => {
    const { result, target, editorDoc, startOutsideSave } = await ready();
    const { release, outside } = await startOutsideSave();
    await act(async () => {
      expect(await result.current.saveEditorDoc(target, editorDoc("本文"))).toBe(false);
      expect(result.current.editorSaveRetrySignal(target)).not.toBeNull();
      expect(result.current.editorSaveRetrySignal(target)).toBeNull();
      release();
      expect(await outside).toBe(true);
    });
  });

  it("書かなかった保存が無ければ、合図は null", async () => {
    const { result, target, editorDoc } = await ready();
    expect(result.current.editorSaveRetrySignal(target)).toBeNull();
    await act(async () => {
      expect(await result.current.saveEditorDoc(target, editorDoc("本文"))).toBe(true);
    });
    expect(result.current.editorSaveRetrySignal(target)).toBeNull();
  });

  it("もう空いていれば、合図はすぐ解決する", async () => {
    const { result, target, editorDoc, startOutsideSave } = await ready();
    const { release, outside } = await startOutsideSave();
    await act(async () => {
      expect(await result.current.saveEditorDoc(target, editorDoc("本文"))).toBe(false);
      release();
      expect(await outside).toBe(true);
    });
    let freed = false;
    await act(async () => {
      void result.current.editorSaveRetrySignal(target)!.then(() => { freed = true; });
      await Promise.resolve();
    });
    expect(freed).toBe(true);
  });

  it("アンマウント時の書き出し（unmounting）は、これまでどおり待たずに書く", async () => {
    const { result, noteWrites, noteFiles, target, editorDoc, startOutsideSave } = await ready();
    noteWrites.length = 0;
    const { release, outside } = await startOutsideSave();
    await act(async () => {
      expect(await result.current.saveEditorDoc(target, editorDoc("離れる直前の本文"), { unmounting: true })).toBe(true);
      expect(bodyOf(noteFiles.get("note-1"))).toContain("離れる直前の本文");
      release();
      expect(await outside).toBe(true);
    });
    // 待たずに書いたので、控えは作られない
    expect(result.current.editorSaveRetrySignal(target)).toBeNull();
  });
});
