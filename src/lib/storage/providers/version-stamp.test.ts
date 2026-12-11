// 保存の最後の関所: 書く番号を本文から付け直す（D-12 の案 a）。3 つの保存先とも、
// 版 7 の形（document-required-level.ts）を含む文書は 7 で書き、含まない文書は受け取ったものと同じ中身で書く。
// 7 の文書から形を消して保存すると 6 で書く。8 の文書は今までどおり投げる。

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { invoke } from "@tauri-apps/api/core";
import type { GraphiumDocument } from "../../document-types";
import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../document-version";
/** 段 7 の形（箱ひげ図など）を含む文書に付く番号 */
const LEVEL_7_FORM = 7;
import { NewerDocumentVersionError } from "../../document-version-gate";
import { LocalStorageProvider } from "./local";
import { LocalFilesystemProvider } from "./filesystem";
import { ServerFilesystemProvider } from "./server-fs";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

const para = { id: "p", type: "paragraph", props: {}, content: [], children: [] };
// 箱ひげ図（段 7 の形）
const box = { id: "c", type: "chart", props: { config: JSON.stringify({ chartType: "box", series: [] }) }, children: [] };

const docOf = (version: number, blocks: unknown[]): GraphiumDocument =>
  ({
    version,
    title: "t",
    pages: [{ id: "main", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-01-01T00:00:00.000Z",
    modifiedAt: "2026-01-01T00:00:00.000Z",
  }) as unknown as GraphiumDocument;

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
  vi.mocked(invoke).mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

type Writer = (doc: GraphiumDocument) => Promise<string>;

/** 3 つの保存先と、3 つの書く口（ノート・ナレッジ・スキル）。書いた中身（JSON 文字列）を返す */
const writers: Array<[string, Writer]> = [];

const tauriWriter = (method: "saveFile" | "saveWikiFile" | "saveSkillFile", command: string): Writer => async (doc) => {
  vi.mocked(invoke).mockClear();
  await new LocalFilesystemProvider()[method]("a", doc);
  const call = vi.mocked(invoke).mock.calls.find(([c]) => c === command);
  expect(call, command).toBeTruthy();
  return (call![1] as { content: string }).content;
};
writers.push(["filesystem saveFile", tauriWriter("saveFile", "write_note_file")]);
writers.push(["filesystem saveWikiFile", tauriWriter("saveWikiFile", "write_wiki_file")]);
writers.push(["filesystem saveSkillFile", tauriWriter("saveSkillFile", "write_skill_file")]);

const serverWriter = (method: "saveFile" | "saveWikiFile" | "saveSkillFile"): Writer => async (doc) => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  await new ServerFilesystemProvider()[method]("a", doc);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  return (fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body;
};
writers.push(["server-fs saveFile", serverWriter("saveFile")]);
writers.push(["server-fs saveWikiFile", serverWriter("saveWikiFile")]);
writers.push(["server-fs saveSkillFile", serverWriter("saveSkillFile")]);

// IndexedDB は、保存された中身をそのまま読み戻す（読み込みの移行を通さない）
const localWriter = (method: "saveFile" | "saveWikiFile" | "saveSkillFile"): Writer => async (doc) => {
  const p = new LocalStorageProvider();
  await p[method]("a", doc);
  const key = method === "saveFile" ? "a" : method === "saveWikiFile" ? "__wiki__a" : "__skill__a";
  const record = await new Promise<{ content: GraphiumDocument }>((resolve, reject) => {
    const open = indexedDB.open("graphium-local");
    open.onsuccess = () => {
      const dbs = open.result;
      const store = dbs.objectStoreNames[0];
      const req = dbs.transaction(store, "readonly").objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    };
    open.onerror = () => reject(open.error);
  });
  return JSON.stringify(record.content);
};
writers.push(["local saveFile", localWriter("saveFile")]);
writers.push(["local saveWikiFile", localWriter("saveWikiFile")]);
writers.push(["local saveSkillFile", localWriter("saveSkillFile")]);

describe.each(writers)("書く番号の付け直し: %s", (_name, write) => {
  it("版 7 の形を含む文書は 7 で書く（受け取った文書は書き換えない）", async () => {
    const d = docOf(BASE_DOCUMENT_VERSION, [para, box]);
    const written = JSON.parse(await write(d)) as GraphiumDocument;
    expect(written.version).toBe(LEVEL_7_FORM);
    expect(d.version).toBe(BASE_DOCUMENT_VERSION);
    expect(written.pages).toEqual(d.pages);
  });

  it("含まない文書は 6 のまま、受け取ったものと同じ中身で書く", async () => {
    const d = docOf(BASE_DOCUMENT_VERSION, [para]);
    expect(await write(d)).toBe(JSON.stringify(d));
  });

  it("7 の文書から形を消して保存すると 6 で書く", async () => {
    const d = docOf(LEVEL_7_FORM, [para]);
    const written = JSON.parse(await write(d)) as GraphiumDocument;
    expect(written.version).toBe(BASE_DOCUMENT_VERSION);
  });

  it("7 の文書に形が残っていれば 7 のまま書く", async () => {
    const d = docOf(LEVEL_7_FORM, [box]);
    expect(await write(d)).toBe(JSON.stringify(d));
  });

  it("8 の文書は今までどおり投げる", async () => {
    await expect(write(docOf(MAX_DOCUMENT_VERSION + 1, [para, box]))).rejects.toBeInstanceOf(NewerDocumentVersionError);
  });
});

// 新しく作る口（createFile・createWikiFile・createSkillFile）も同じく付け直す
describe("新しく作る口も、書く番号を本文から付ける", () => {
  const creators: Array<[string, (doc: GraphiumDocument) => Promise<string>]> = [];
  for (const [method, command] of [["createFile", "write_note_file"], ["createWikiFile", "write_wiki_file"], ["createSkillFile", "write_skill_file"]] as const) {
    creators.push([`filesystem ${method}`, async (doc) => {
      vi.mocked(invoke).mockClear();
      await new LocalFilesystemProvider()[method]("t", doc);
      const call = vi.mocked(invoke).mock.calls.find(([c]) => c === command);
      expect(call, command).toBeTruthy();
      return (call![1] as { content: string }).content;
    }]);
    creators.push([`server-fs ${method}`, async (doc) => {
      const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      await new ServerFilesystemProvider()[method]("t", doc);
      return (fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body;
    }]);
  }
  for (const [name, create] of creators) {
    it(`${name}: 形を含めば 7、含まなければ受け取ったものと同じ中身`, async () => {
      const withBox = docOf(BASE_DOCUMENT_VERSION, [para, box]);
      expect((JSON.parse(await create(withBox)) as GraphiumDocument).version).toBe(LEVEL_7_FORM);
      const plain = docOf(BASE_DOCUMENT_VERSION, [para]);
      expect(await create(plain)).toBe(JSON.stringify(plain));
    });
  }
});
