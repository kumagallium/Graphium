// @vitest-environment jsdom
// ナレッジのページのエディタの保存が、ほかの保存の最中に届いたとき。
// 以前は書かずに戻り、やり直しも無かった（編集は次に打つかページを離れるまで保存先に入らない）。
// いまも書かずに戻る（未保存の印・離れるときの書き出しはこれまでどおり）が、空いたらエディタに
// やり直させる合図を返す。やり直しの保存は、待つあいだに外の保存が書いた wikiMeta を巻き戻さない。

import "./save-path-test-polyfills";
import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useFileManager, type EditorSaveTarget } from "./use-file-manager";
import { getActiveProvider, registerProvider, setActiveProvider } from "../lib/storage/registry";
import { clearMediaIndexCache } from "../features/asset-browser";
import { clearLatestProcessIndex } from "../features/network-graph/process-index";
import type { StorageProvider } from "../lib/storage/types";
import type { GraphiumDocument, GraphiumFile, WikiMeta } from "../lib/document-types";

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

function topicDoc(title: string, text: string, meta: Partial<WikiMeta> = {}): GraphiumDocument {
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
      ...meta,
    },
    pages: [page(text)],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  } as unknown as GraphiumDocument;
}

const bodyOf = (doc: GraphiumDocument | undefined) => JSON.stringify(doc?.pages?.[0]?.blocks ?? null);

/** 保存先。saveWikiFile は、先にファイルへ書いてから、応答を hold のあいだ返さない（遅い保存先） */
function setupProvider(seed: Record<string, GraphiumDocument>) {
  const wikiFiles = new Map(Object.entries(seed));
  const appData = new Map<string, unknown>();
  /** 書いた順（id と本文） */
  const writes: { id: string; body: string; topicType: unknown }[] = [];
  let hold: Promise<void> | null = null;
  let releaseHold: (() => void) | null = null;
  const provider = {
    id: "test-editor-wiki-save-wait",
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
    loadWikiFile: async (id: string) => structuredClone(wikiFiles.get(id)!),
    saveWikiFile: async (id: string, doc: GraphiumDocument) => {
      wikiFiles.set(id, structuredClone(doc));
      writes.push({ id, body: bodyOf(doc), topicType: doc.wikiMeta?.topicType });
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
  setActiveProvider("test-editor-wiki-save-wait");
  return {
    wikiFiles,
    writes,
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
  const mock = setupProvider({
    t1: topicDoc("トピック 1", "開いたときの本文"),
    t2: topicDoc("トピック 2", "別のページ"),
  });
  const hook = renderHook(() => useFileManager(true));
  await waitFor(() => expect(hook.result.current.wikiMetas.size).toBe(2));
  await waitFor(() => expect(hook.result.current.noteIndex?.notes.length).toBe(2));
  await act(async () => {
    await hook.result.current.handleOpenWikiFile("t1");
  });
  await waitFor(() => expect(hook.result.current.activeFileId).toBe("wiki:t1"));
  const target: EditorSaveTarget = {
    key: "wiki:t1",
    kind: "wiki",
    session: hook.result.current.editorKey,
    provider: getActiveProvider(),
  };
  /** エディタが組み立てる文書（wikiMeta は開いている文書の写しをそのまま渡す） */
  const editorDoc = (text: string): GraphiumDocument => {
    const open = hook.result.current.activeDoc!;
    return { ...open, pages: [page(text)] as unknown as GraphiumDocument["pages"] };
  };
  return { ...mock, ...hook, target, editorDoc };
}

describe("saveEditorDoc — ナレッジのページで、ほかの保存の最中に届いた保存", () => {
  it("書かずに戻り、空いたら合図が解決する。やり直しの保存は書かれ、直前に書かれた種類を巻き戻さない", async () => {
    const { result, wikiFiles, writes, holdNextSave, target, editorDoc } = await ready();
    writes.length = 0;

    const release = holdNextSave();
    const base = result.current.getCachedDoc("wiki:t1")!;
    let outside!: Promise<boolean>;
    let freed = false;
    // エディタは種類を付け直す前の wikiMeta を持っている（画面の更新が追いつく前）
    const staleDoc = editorDoc("あとから打った本文");
    await act(async () => {
      // エディタの外の保存。ファイルには書いたが、応答がまだ返っていない
      outside = result.current.handleSaveWikiFile(
        "t1",
        { ...base, wikiMeta: { ...base.wikiMeta!, topicType: "method" } },
        { activityType: "human_edit" },
      );
      await waitFor(() => expect(writes.length).toBe(1));
      // その最中にエディタが保存する → これまでどおり書かずに戻る
      expect(await result.current.saveEditorDoc(target, staleDoc)).toBe(false);
      const signal = result.current.editorSaveRetrySignal(target);
      expect(signal).not.toBeNull();
      void signal!.then(() => { freed = true; });
      // 同じ「書かなかった保存」について、合図は 1 度だけ
      expect(result.current.editorSaveRetrySignal(target)).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // 進行中の保存が返るまでは解決しない
    expect(freed).toBe(false);
    expect(writes.length).toBe(1);

    await act(async () => {
      release();
      expect(await outside).toBe(true);
      await waitFor(() => expect(freed).toBe(true));
      // やり直し（エディタが組み立て直した文書。ここでは古い wikiMeta を持ったままの最悪の場合）
      expect(await result.current.saveEditorDoc(target, staleDoc)).toBe(true);
    });

    expect(writes.map((w) => w.id)).toEqual(["t1", "t1"]);
    const saved = wikiFiles.get("t1")!;
    expect(bodyOf(saved)).toContain("あとから打った本文");
    expect(saved.wikiMeta?.topicType).toBe("method");
    expect(bodyOf(result.current.getCachedDoc("wiki:t1"))).toContain("あとから打った本文");
    expect(result.current.isSavingNow()).toBe(false);
    // 書けたあとは合図を出さない
    expect(result.current.editorSaveRetrySignal(target)).toBeNull();
  });

  it("画面の更新が追いついたあとのやり直しは、エディタの持つ wikiMeta をそのまま書く", async () => {
    const { result, wikiFiles, writes, holdNextSave, target, editorDoc } = await ready();
    writes.length = 0;

    const release = holdNextSave();
    const base = result.current.getCachedDoc("wiki:t1")!;
    await act(async () => {
      const outside = result.current.handleSaveWikiFile("t1", {
        ...base,
        wikiMeta: { ...base.wikiMeta!, topicType: "method" },
      });
      await waitFor(() => expect(writes.length).toBe(1));
      expect(await result.current.saveEditorDoc(target, editorDoc("あとから打った本文"))).toBe(false);
      release();
      expect(await outside).toBe(true);
    });
    // 開いている文書の写しが外の保存に追従した
    await waitFor(() => expect(result.current.activeDoc?.wikiMeta?.topicType).toBe("method"));
    const fresh = editorDoc("あとから打った本文");
    await act(async () => {
      expect(await result.current.saveEditorDoc(target, fresh)).toBe(true);
    });
    expect(result.current.getCachedDoc("wiki:t1")).toBe(fresh);
    expect(wikiFiles.get("t1")!.wikiMeta?.topicType).toBe("method");
  });

  it("続けて 2 回戻されても、エディタが最初の wikiMeta を持ったままなら、最後に書かれた種類を巻き戻さない", async () => {
    const { result, wikiFiles, writes, holdNextSave, target, editorDoc } = await ready();
    writes.length = 0;
    const staleDoc = editorDoc("あとから打った本文");

    for (const type of ["method", "material"] as const) {
      const release = holdNextSave();
      const base = result.current.getCachedDoc("wiki:t1")!;
      await act(async () => {
        const outside = result.current.handleSaveWikiFile("t1", {
          ...base,
          wikiMeta: { ...base.wikiMeta!, topicType: type },
        });
        await waitFor(() => expect(writes[writes.length - 1]?.topicType).toBe(type));
        expect(await result.current.saveEditorDoc(target, staleDoc)).toBe(false);
        release();
        expect(await outside).toBe(true);
      });
    }
    await act(async () => {
      expect(await result.current.saveEditorDoc(target, staleDoc)).toBe(true);
    });
    const saved = wikiFiles.get("t1")!;
    expect(bodyOf(saved)).toContain("あとから打った本文");
    expect(saved.wikiMeta?.topicType).toBe("material");
  });

  it("別のページの保存の最中だったときは、やり直しで渡された文書をそのまま書く（ページを取り違えない）", async () => {
    const { result, wikiFiles, writes, holdNextSave, target, editorDoc } = await ready();
    writes.length = 0;

    const release = holdNextSave();
    const other = result.current.getCachedDoc("wiki:t2") ?? topicDoc("トピック 2", "別のページ");
    const doc = editorDoc("あとから打った本文");
    await act(async () => {
      const outside = result.current.handleSaveWikiFile("t2", { ...other, title: "トピック 2（改）" });
      await waitFor(() => expect(writes.length).toBe(1));
      expect(await result.current.saveEditorDoc(target, doc)).toBe(false);
      const signal = result.current.editorSaveRetrySignal(target);
      release();
      expect(await outside).toBe(true);
      await signal;
      expect(await result.current.saveEditorDoc(target, doc)).toBe(true);
    });

    expect(writes.map((w) => w.id)).toEqual(["t2", "t1"]);
    expect(bodyOf(wikiFiles.get("t1"))).toContain("あとから打った本文");
    expect(bodyOf(wikiFiles.get("t2"))).toContain("別のページ");
    expect(result.current.getCachedDoc("wiki:t1")).toBe(doc);
  });

  it("もう空いていれば、合図はすぐ解決する", async () => {
    const { result, writes, holdNextSave, target, editorDoc } = await ready();
    writes.length = 0;

    const release = holdNextSave();
    const other = result.current.getCachedDoc("wiki:t2") ?? topicDoc("トピック 2", "別のページ");
    await act(async () => {
      const outside = result.current.handleSaveWikiFile("t2", { ...other, title: "トピック 2（改）" });
      await waitFor(() => expect(writes.length).toBe(1));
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

  it("書かなかった保存が無ければ、合図は null（失敗した保存をやり直させない）", async () => {
    const { result, target, editorDoc } = await ready();
    expect(result.current.editorSaveRetrySignal(target)).toBeNull();
    await act(async () => {
      expect(await result.current.saveEditorDoc(target, editorDoc("本文"))).toBe(true);
    });
    expect(result.current.editorSaveRetrySignal(target)).toBeNull();
  });

  it("アンマウント時の書き出し（unmounting）は、これまでどおり待たずに書く", async () => {
    const { result, writes, holdNextSave, target, editorDoc } = await ready();
    writes.length = 0;

    const release = holdNextSave();
    const other = result.current.getCachedDoc("wiki:t2") ?? topicDoc("トピック 2", "別のページ");
    await act(async () => {
      const outside = result.current.handleSaveWikiFile("t2", { ...other, title: "トピック 2（改）" });
      await waitFor(() => expect(writes.length).toBe(1));
      expect(await result.current.saveEditorDoc(target, editorDoc("離れる直前の本文"), { unmounting: true })).toBe(true);
      expect(writes.map((w) => w.id)).toEqual(["t2", "t1"]);
      release();
      expect(await outside).toBe(true);
    });
  });
});
