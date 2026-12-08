// 関所: 新しい版のページは、3 つの保存先とも書く前に断る（ファイルに触れない）。
// 版 6 以下のページは、これまでどおり書く。

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { invoke } from "@tauri-apps/api/core";
import type { GraphiumDocument } from "../../document-types";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../document-version";
import { NewerDocumentVersionError } from "../../document-version-gate";
import { LocalStorageProvider } from "./local";
import { LocalFilesystemProvider } from "./filesystem";
import { ServerFilesystemProvider } from "./server-fs";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

const doc = (version: number): GraphiumDocument =>
  ({ version, title: "t", pages: [], modifiedAt: "2026-01-01T00:00:00.000Z" }) as unknown as GraphiumDocument;

const NEWER = MAX_DOCUMENT_VERSION + 1;

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  vi.mocked(invoke).mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("filesystem（Tauri）", () => {
  const p = new LocalFilesystemProvider();
  it("新しい版は saveFile / saveWikiFile / saveSkillFile が投げ、書き込みのコマンドを呼ばない", async () => {
    await expect(p.saveFile("a", doc(NEWER))).rejects.toBeInstanceOf(NewerDocumentVersionError);
    await expect(p.saveWikiFile("a", doc(NEWER))).rejects.toBeInstanceOf(NewerDocumentVersionError);
    await expect(p.saveSkillFile("a", doc(NEWER))).rejects.toBeInstanceOf(NewerDocumentVersionError);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("最新の版までは、これまでどおり書く", async () => {
    await p.saveFile("a", doc(BASE_DOCUMENT_VERSION));
    await p.saveWikiFile("a", doc(1));
    await p.saveSkillFile("a", doc(BASE_DOCUMENT_VERSION));
    expect(invoke).toHaveBeenCalledTimes(3);
  });
});

describe("server-fs", () => {
  const p = new ServerFilesystemProvider();
  it("新しい版は投げ、fetch を呼ばない。最新の版までは書く", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(p.saveFile("a", doc(NEWER))).rejects.toBeInstanceOf(NewerDocumentVersionError);
    await expect(p.saveWikiFile("a", doc(NEWER))).rejects.toBeInstanceOf(NewerDocumentVersionError);
    await expect(p.saveSkillFile("a", doc(NEWER))).rejects.toBeInstanceOf(NewerDocumentVersionError);
    expect(fetchMock).not.toHaveBeenCalled();
    await p.saveFile("a", doc(BASE_DOCUMENT_VERSION));
    await p.saveWikiFile("a", doc(2));
    await p.saveSkillFile("a", doc(BASE_DOCUMENT_VERSION));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("local（IndexedDB）", () => {
  it("新しい版は投げ、保存されない。最新の版までは保存される", async () => {
    const p = new LocalStorageProvider();
    await expect(p.saveFile("a", doc(NEWER))).rejects.toBeInstanceOf(NewerDocumentVersionError);
    await expect(p.saveWikiFile("w", doc(NEWER))).rejects.toBeInstanceOf(NewerDocumentVersionError);
    await expect(p.saveSkillFile("s", doc(NEWER))).rejects.toBeInstanceOf(NewerDocumentVersionError);
    expect(await p.listFiles()).toEqual([]);
    await p.saveFile("a", doc(BASE_DOCUMENT_VERSION));
    expect((await p.listFiles()).map((f) => f.id)).toEqual(["a"]);
  });
});
