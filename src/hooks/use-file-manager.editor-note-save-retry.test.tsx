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
import { clearMediaIndexCache, saveMediaIndex, type MediaIndex } from "../features/asset-browser";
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
  /** 素材の索引の読み込みに、応答が返らない状態か（true のあいだに始まった読み込みは返らないまま） */
  let mediaIndexReadHangs = false;
  const hungReads: (() => void)[] = [];
  const mediaFiles: { id: string; name: string; mimeType: string; createdTime: string }[] = [];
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
    extractFileId: (url: string) => url.startsWith("test-media://") ? url.slice("test-media://".length) : null,
    deleteFile: async (id: string) => { noteFiles.delete(id); },
    getUserEmail: async () => "test@example.com",
    listMediaFiles: async () => mediaFiles,
    readAppData: async (key: string) => {
      if (key === "media-index" && mediaIndexReadHangs) {
        await new Promise<void>((resolve) => { hungReads.push(resolve); });
      }
      return appData.get(key) ?? null;
    },
    writeAppData: async (key: string, data: unknown) => { appData.set(key, data); },
    clearCache() {},
  } as unknown as StorageProvider;
  registerProvider(provider);
  setActiveProvider("test-editor-note-save-wait");
  return {
    noteFiles,
    noteWrites,
    wikiWrites,
    appData,
    hungReads,
    mediaFiles,
    setMediaIndexReadHangs: (hangs: boolean) => { mediaIndexReadHangs = hangs; },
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

describe("saveEditorDoc — 素材の索引の読み込みに応答が返らないとき", () => {
  /** 素材 m1 を使っているノートの id（保存先に書かれた索引から） */
  const usersOf = (appData: Map<string, unknown>) =>
    ((appData.get("media-index") as MediaIndex | undefined)?.media ?? [])
      .find((m) => m.fileId === "m1")?.usedIn.map((u) => u.noteId);

  const imageDoc = (doc: GraphiumDocument): GraphiumDocument => {
    const next = structuredClone(doc);
    (next.pages[0].blocks as unknown[]).push({
      id: "img", type: "image", props: { url: "test-media://m1" }, children: [],
    });
    return next;
  };

  async function readyWithMedia() {
    const ctx = await ready();
    ctx.mediaFiles.push({ id: "m1", name: "a.png", mimeType: "image/png", createdTime: "2026-01-01T00:00:00Z" });
    // 起動時の素材の走査が終わるのを待つ（その読み込みを、保存の後処理のものと混ぜない）
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      await saveMediaIndex({
        version: 1,
        updatedAt: new Date().toISOString(),
        media: [{
          fileId: "m1", name: "a.png", type: "image", mimeType: "image/png",
          url: "test-media://m1", thumbnailUrl: "", uploadedAt: "2026-01-01T00:00:00Z", usedIn: [],
        }],
      } as MediaIndex);
    });
    await waitFor(() => expect(ctx.result.current.mediaIndex).not.toBeNull());
    return ctx;
  }

  it("ノートの保存は終わり、次の保存も書ける", async () => {
    const { result, target, editorDoc, noteFiles, hungReads, setMediaIndexReadHangs } = await readyWithMedia();
    setMediaIndexReadHangs(true);
    await act(async () => {
      expect(await result.current.saveEditorDoc(target, editorDoc("1 回目"))).toBe(true);
    });
    // 後処理の読み込みは始まっていて、まだ返っていない
    expect(hungReads.length).toBeGreaterThan(0);
    expect(result.current.isSavingNow()).toBe(false);
    expect(result.current.saving).toBe(false);
    await act(async () => {
      expect(await result.current.saveEditorDoc(target, editorDoc("2 回目"))).toBe(true);
    });
    expect(bodyOf(noteFiles.get("note-1"))).toContain("2 回目");
  });

  it("遅れて終わった古い同期は、新しい保存の使用先を巻き戻さない", async () => {
    const { result, target, editorDoc, appData, hungReads, setMediaIndexReadHangs } = await readyWithMedia();
    setMediaIndexReadHangs(true);
    // 画像の無い 1 回目の同期が止まっているあいだに、画像を入れて保存する
    await act(async () => {
      await result.current.saveEditorDoc(target, editorDoc("画像なし"));
    });
    setMediaIndexReadHangs(false);
    await act(async () => {
      await result.current.saveEditorDoc(target, imageDoc(editorDoc("画像あり")));
      await waitFor(() => expect(usersOf(appData)).toEqual(["note-1"]));
    });
    await act(async () => {
      for (const release of hungReads) release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(usersOf(appData)).toEqual(["note-1"]);
  });

  it("ノートを完全に削除したあとに終わった同期は、使用先を書き戻さない", async () => {
    const { result, target, editorDoc, appData, hungReads, setMediaIndexReadHangs } = await readyWithMedia();
    setMediaIndexReadHangs(true);
    await act(async () => {
      await result.current.saveEditorDoc(target, imageDoc(editorDoc("画像あり")));
    });
    // 後処理の読み込みは始まっていて、まだ返っていない
    expect(hungReads.length).toBeGreaterThan(0);
    setMediaIndexReadHangs(false);
    await act(async () => {
      await result.current.handlePermanentDelete("note-1");
      for (const release of hungReads) release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(usersOf(appData)).toEqual([]);
  });
});
