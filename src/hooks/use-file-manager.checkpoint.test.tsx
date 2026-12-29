// @vitest-environment jsdom
// 閉じているノートへの書き込み（patchNoteDocument）の控えと、完全削除での後片付け

import "./save-path-test-polyfills";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useFileManager } from "./use-file-manager";
import { registerProvider, setActiveProvider } from "../lib/storage/registry";
import { resetCheckpointStateForTest } from "../features/version-snapshots/checkpoint-capture";
import type { StorageProvider } from "../lib/storage/types";
import type { GraphiumDocument, GraphiumFile } from "../lib/document-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note = () =>
  ({
    version: 6,
    title: "ノート",
    pages: [{ id: "main", title: "ノート", blocks: [{ id: "a", type: "paragraph", content: [{ type: "text", text: "元の本文", styles: {} }], children: [] }], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
  }) as unknown as GraphiumDocument;

const appData = new Map<string, unknown>();

beforeEach(() => {
  localStorage.clear();
  appData.clear();
  resetCheckpointStateForTest();
  const files = new Map([["n1", note()]]);
  registerProvider({
    id: "test-checkpoint",
    displayName: "Test",
    async init() {},
    signIn() {},
    signOut() {},
    getAuthState: () => ({ isSignedIn: true, userEmail: "test@example.com" }),
    onAuthChange: () => () => {},
    listFiles: async (): Promise<GraphiumFile[]> =>
      [...files].map(([id, d]) => ({ id, name: `${d.title}.graphium.json`, modifiedTime: d.modifiedAt, createdTime: d.createdAt })),
    listWikiFiles: async () => [],
    loadFile: async (id: string) => structuredClone(files.get(id)!),
    saveFile: async (id: string, d: GraphiumDocument) => void files.set(id, structuredClone(d)),
    deleteFile: async (id: string) => void files.delete(id),
    extractFileId: () => null,
    getUserEmail: async () => "test@example.com",
    listMediaFiles: async () => [],
    readAppData: async (key: string) => structuredClone(appData.get(key) ?? null),
    writeAppData: async (key: string, data: unknown) => void appData.set(key, structuredClone(data)),
    deleteAppData: async (key: string) => void appData.delete(key),
    clearCache() {},
  } as unknown as StorageProvider);
  setActiveProvider("test-checkpoint");
});

const checkpointDocs = () => [...appData].filter(([key]) => key.startsWith("checkpoint_")).map(([, v]) => v as GraphiumDocument);

async function ready() {
  const hook = renderHook(() => useFileManager(true));
  await waitFor(() => expect(hook.result.current.noteIndex?.notes.length).toBe(1));
  return hook.result;
}

describe("閉じているノートの控え", () => {
  it("本文を書き換えると前の本文を取る（その場で書き換える mutate でも）。完全削除で消える", async () => {
    const result = await ready();
    await act(async () => {
      await result.current.patchNoteDocument("n1", (d) => {
        d.pages[0].blocks = [];
        return { ...d, modifiedAt: "2026-01-02T00:00:00Z" };
      });
    });
    await waitFor(() => expect(checkpointDocs()).toHaveLength(1));
    expect(JSON.stringify(checkpointDocs()[0].pages)).toContain("元の本文");

    await act(async () => {
      await result.current.handlePermanentDelete("n1");
    });
    await waitFor(() => expect([...appData.keys()].filter((k) => k.startsWith("checkpoint"))).toEqual([]));
  });

  it("題だけの書き換えでは取らない", async () => {
    const result = await ready();
    await act(async () => {
      await result.current.patchNoteDocument("n1", (d) => ({ ...d, title: "改名", modifiedAt: "2026-01-02T00:00:00Z" }));
    });
    expect([...appData.keys()].filter((k) => k.startsWith("checkpoint"))).toEqual([]);
  });
});
