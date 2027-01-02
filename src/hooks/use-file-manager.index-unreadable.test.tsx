// @vitest-environment jsdom
// 起動時に索引だけ読めなかったとき、ゴミ箱の印を失わないこと

import "./save-path-test-polyfills";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useFileManager } from "./use-file-manager";
import { registerProvider, setActiveProvider } from "../lib/storage/registry";
import { buildIndexEntry, INDEX_SCHEMA_VERSION, type GraphiumIndex } from "../features/navigation/index-file";
import type { StorageProvider } from "../lib/storage/types";
import type { GraphiumDocument } from "../lib/document-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = "2026-01-01T00:00:00Z";
const doc = (title: string) =>
  ({
    version: 6, title, createdAt: AT, modifiedAt: AT,
    pages: [{ id: "main", title, blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
  }) as unknown as GraphiumDocument;
const files = new Map([["n1", doc("残すノート")], ["n2", doc("捨てたノート")]]);
const file = (id: string) => ({ id, name: `${id}.graphium.json`, modifiedTime: AT, createdTime: AT });

const appData = new Map<string, unknown>();
let indexDown = true;
const stored = () => appData.get("note-index") as GraphiumIndex;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  appData.clear();
  indexDown = true;
  appData.set("note-index", {
    version: INDEX_SCHEMA_VERSION,
    updatedAt: AT,
    notes: [...files].map(([id, d]) => ({ ...buildIndexEntry(id, d, file(id)), ...(id === "n2" ? { deletedAt: AT } : {}) })),
  });
  registerProvider({
    id: "test-index-unreadable",
    displayName: "Test",
    async init() {},
    signIn() {},
    signOut() {},
    getAuthState: () => ({ isSignedIn: true, userEmail: "test@example.com" }),
    onAuthChange: () => () => {},
    listFiles: async () => [...files.keys()].map(file),
    listWikiFiles: async () => [],
    loadFile: async (id: string) => structuredClone(files.get(id)!),
    saveFile: async () => {},
    extractFileId: () => null,
    getUserEmail: async () => "test@example.com",
    listMediaFiles: async () => [],
    readAppData: async (key: string) => (key === "note-index" && indexDown ? null : structuredClone(appData.get(key) ?? null)),
    readAppDataStrict: async (key: string) => {
      if (key === "note-index" && indexDown) throw new Error("appdata read failed: 503");
      return structuredClone(appData.get(key) ?? null);
    },
    writeAppData: async (key: string, data: unknown) => void appData.set(key, structuredClone(data)),
    clearCache() {},
  } as unknown as StorageProvider);
  setActiveProvider("test-index-unreadable");
});
afterEach(() => vi.useRealTimers());

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it("読めない間は保存してある索引を上書きせず、読めたらゴミ箱の印を付け直す", async () => {
  const { result, unmount } = renderHook(() => useFileManager(true));
  await wait(4000);
  // 読めないので、ゴミ箱のノートも一覧に出る。ただし保存先の索引には手を付けない
  expect(result.current.noteIndex?.notes).toHaveLength(2);
  expect(stored().notes.find((n) => n.noteId === "n2")?.deletedAt).toBe(AT);

  indexDown = false;
  await wait(6000);
  expect(result.current.noteIndex?.notes.map((n) => n.noteId)).toEqual(["n1"]);
  expect(result.current.trashedNotes.map((n) => n.noteId)).toEqual(["n2"]);
  expect(stored().notes.find((n) => n.noteId === "n2")?.deletedAt).toBe(AT);
  unmount();
});

it("一瞬の失敗なら、ゴミ箱のノートを一覧に出さない", async () => {
  const { result, unmount } = renderHook(() => useFileManager(true));
  await wait(200);
  indexDown = false;
  await wait(1500);
  expect(result.current.noteIndex?.notes.map((n) => n.noteId)).toEqual(["n1"]);
  unmount();
});
