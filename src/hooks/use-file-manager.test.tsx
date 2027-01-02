// @vitest-environment jsdom
// 保存経路の不変条件テスト（use-file-manager）
//
// 直近のデータ破壊バグ（PR #454 ほか）の再発防止として、ノート保存経路の
// 不変条件をフックを実際にマウントして検証する:
//   1. activeFileId が set なら必ず saveFile（createFile に倒すと新 id で複製）
//   2. refreshFiles は一覧取得失敗時に files を空にしない（空に見えると
//      直後のオートセーブが新規作成分岐へ落ちて複製事故になる）
//   3. 空の保管庫でも mediaIndex は null のまま放置されない（null は素材
//      ギャラリーでは「読み込み中」として描画されるので、DL 直後に固まる）
//   4. 同じ中身のファイルを二度上げても素材は増えない（素材は一つの実体を
//      複数ノートから使うもので、二つ持つと OCR・注釈・利用ノートが分かれる）
//
// テスト環境メモ: プロジェクト既定の vitest 環境は node なので、
// 先頭の @vitest-environment ディレクティブで per-file に jsdom を指定する。
// save-path-test-polyfills は import チェーン（asset-browser → pdfjs-dist）が
// 参照する Canvas 系グローバルのスタブ。

import { t as tStatic } from "../i18n";
import "./save-path-test-polyfills";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { useEffect, useRef } from "react";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useFileManager, type EditorSaveTarget } from "./use-file-manager";
import { noteRefsByAsset } from "../features/asset-browser/asset-memo-counts";
import { getActiveProvider, registerProvider, setActiveProvider } from "../lib/storage/registry";
import { clearMediaIndexCache, type MediaIndexEntry } from "../features/asset-browser";
import {
  buildSystemSkillDocument,
  extractSkillPrompt,
  hashSkillPrompt,
  resolveSystemSkillDefinition,
} from "../features/skill/skill-service";
import { MAX_DOCUMENT_VERSION } from "../lib/document-version";
import { lostFutureFields, withFutureFields } from "../lib/document-unknown-fields.test-helpers";
import { SYSTEM_SKILLS } from "../features/skill/system-skills";
import { recordRevision } from "../features/document-provenance/tracker";
import {
  buildProcessEntry,
  clearLatestProcessIndex,
  PROCESS_INDEX_VERSION,
  type ProcessIndex,
} from "../features/network-graph/process-index";
import { queuePeekSave, registerLivePeek } from "../lib/peek-save-queue";
import { TRUST_APP_DATA_KEY, type TrustFile } from "../features/source-trust/trust-file-format";
import { __setTrustFileForTest, copyFolderTrust, dropFolderTrustKeys, getTrustFileSnapshot } from "../features/source-trust/trust-store";
import { resolveFolderTrust } from "../features/source-trust/trust";
import { folderMarksOf } from "../features/source-trust/trust-resolve";
import { __resetAiGateForTest, setAiGateIndexes } from "../features/source-trust/ai-gate";
import type { StorageProvider } from "../lib/storage/types";
import type { GraphiumDocument, GraphiumFile } from "../lib/document-types";

// React 18 の act() 警告を抑止（テストランナーが act 環境であることを明示）
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// ---------------------------------------------------------------------------
// テスト用のインメモリ StorageProvider
// ---------------------------------------------------------------------------

type StoredFile = {
  doc: GraphiumDocument;
  createdTime: string;
  modifiedTime: string;
};

function mockDoc(title: string, overrides: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 2,
    title,
    pages: [
      {
        id: "page-1",
        title: "Main",
        blocks: [
          {
            id: "b1",
            type: "paragraph",
            content: [{ type: "text", text: `${title} の本文` }],
          },
        ],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-02T00:00:00Z",
    ...overrides,
  };
}

function mockProcessDoc(title: string): GraphiumDocument {
  const document = mockDoc(title);
  document.pages[0].blocks = [
    {
      id: "step-1",
      type: "step",
      content: [{ type: "text", text: "合成" }],
      children: [
        {
          id: "output-1",
          type: "paragraph",
          content: [
            {
              type: "text",
              text: `${title}の生成物`,
              styles: { inlineOutput: "output-entity-1" },
            },
          ],
          children: [],
        },
      ],
    },
  ] as GraphiumDocument["pages"][number]["blocks"];
  return document;
}

/**
 * StorageProvider 準拠のインメモリ実装。
 * - files: ノート本体（Map<id, StoredFile>）
 * - appData: note-index / media-index 等の内部メタデータ
 * - calls: saveFile / createFile の呼び出し履歴（不変条件の検証に使う）
 * - mediaFiles: アップロード済み素材（listMediaFiles が返す。既定は空）
 * - failListFiles: listFiles の transient 失敗をシミュレートするフラグ
 * Wiki / Skill のオプショナルメソッドは意図的に未実装
 * （use-file-manager 側はオプショナル扱いなので安全にスキップされる）。
 */
function createMockProvider(seed: Record<string, GraphiumDocument> = {}) {
  const files = new Map<string, StoredFile>();
  for (const [id, doc] of Object.entries(seed)) {
    files.set(id, {
      doc: structuredClone(doc),
      createdTime: doc.createdAt ?? "2026-01-01T00:00:00Z",
      modifiedTime: doc.modifiedAt ?? "2026-01-02T00:00:00Z",
    });
  }
  const appData = new Map<string, unknown>();
  const calls = {
    saveFile: [] as string[],
    createFile: [] as string[],
    uploadMedia: [] as string[],
  };
  const flags = { failListFiles: false, failSaveFile: false };
  const mediaFiles: { id: string; name: string; mimeType: string; createdTime: string }[] = [];
  const mediaBytes = new Map<string, Uint8Array>();
  let idCounter = 0;

  const provider = {
    id: "test-mem",
    displayName: "Test In-Memory",

    async init() {},
    signIn() {},
    signOut() {},
    getAuthState: () => ({ isSignedIn: true, userEmail: "test@example.com" }),
    onAuthChange: () => () => {},

    async listFiles(): Promise<GraphiumFile[]> {
      if (flags.failListFiles) throw new Error("transient list failure");
      return Array.from(files.entries()).map(([id, f]) => ({
        id,
        name: `${f.doc.title}.graphium.json`,
        modifiedTime: f.modifiedTime,
        createdTime: f.createdTime,
      }));
    },
    async loadFile(fileId: string): Promise<GraphiumDocument> {
      const f = files.get(fileId);
      if (!f) throw new Error(`file not found: ${fileId}`);
      return structuredClone(f.doc);
    },
    // 保存されている中身をそのまま返す（本物の loadFile のような読み込み時の整えを通さない）
    async loadFileRaw(fileId: string): Promise<GraphiumDocument> {
      const f = files.get(fileId);
      if (!f) throw new Error(`file not found: ${fileId}`);
      return structuredClone(f.doc);
    },
    async createFile(_title: string, content: GraphiumDocument): Promise<string> {
      const id = `created-${++idCounter}`;
      calls.createFile.push(id);
      const now = new Date().toISOString();
      files.set(id, { doc: structuredClone(content), createdTime: now, modifiedTime: now });
      return id;
    },
    async saveFile(fileId: string, content: GraphiumDocument): Promise<void> {
      if (flags.failSaveFile) throw new Error("save failure");
      calls.saveFile.push(fileId);
      const existing = files.get(fileId);
      files.set(fileId, {
        doc: structuredClone(content),
        createdTime: existing?.createdTime ?? new Date().toISOString(),
        modifiedTime: new Date().toISOString(),
      });
    },
    async deleteFile(fileId: string): Promise<void> {
      files.delete(fileId);
    },

    async uploadMedia(file: File) {
      const id = `media-${++idCounter}`;
      calls.uploadMedia.push(id);
      mediaBytes.set(id, new Uint8Array(await file.arrayBuffer()));
      mediaFiles.push({
        id,
        name: file.name,
        mimeType: file.type,
        createdTime: new Date().toISOString(),
      });
      return { fileId: id, url: `local-media://${id}`, name: file.name, mimeType: file.type };
    },
    async getMediaBlobUrl(): Promise<never> {
      throw new Error("getMediaBlobUrl is not expected in these tests");
    },
    async readMediaBytes(fileId: string): Promise<Uint8Array | undefined> {
      return mediaBytes.get(fileId);
    },
    extractFileId: () => null,
    getUserEmail: async () => "test@example.com",
    // これが無いと ensureMediaIndex が Drive API（authedFetch）へフォールバックする。
    // local / server-fs 等の実プロバイダは全て実装しているので、実装済みとして扱う。
    async listMediaFiles(): Promise<{ id: string; name: string; mimeType: string; createdTime: string }[]> {
      return mediaFiles.map((m) => ({ ...m }));
    },
    async authedFetch(): Promise<never> {
      // readAppData / writeAppData を実装しているので、index 系がここへ
      // フォールバックしてきたら設計の前提が壊れている
      throw new Error("authedFetch should not be called (readAppData/writeAppData are implemented)");
    },

    async readAppData(key: string): Promise<unknown | null> {
      return appData.has(key) ? structuredClone(appData.get(key)) : null;
    },
    async writeAppData(key: string, data: unknown): Promise<void> {
      appData.set(key, structuredClone(data));
    },

    clearCache() {},
  } as unknown as StorageProvider;

  return { provider, files, appData, calls, flags, mediaFiles, mediaBytes };
}

function setupProvider(seed: Record<string, GraphiumDocument> = {}) {
  const mock = createMockProvider(seed);
  registerProvider(mock.provider); // 同一 id の再登録は上書き → テストごとに新品になる
  setActiveProvider("test-mem");
  return mock;
}

function enableSkillStorage(
  mock: ReturnType<typeof setupProvider>,
  seed: Record<string, GraphiumDocument>,
) {
  const skills = new Map(Object.entries(seed).map(([id, doc]) => [id, structuredClone(doc)]));
  const flags = { failListSkillFiles: false, failSaveSkillFile: false };
  const calls = {
    saveSkillFile: [] as Array<{ id: string; doc: GraphiumDocument }>,
    deleteSkillFile: [] as string[],
  };
  Object.assign(mock.provider, {
    async listSkillFiles(): Promise<GraphiumFile[]> {
      if (flags.failListSkillFiles) throw new Error("transient skill list failure");
      return Array.from(skills.entries()).map(([id, doc]) => ({
        id,
        name: doc.title,
        modifiedTime: doc.modifiedAt,
        createdTime: doc.createdAt,
      }));
    },
    async loadSkillFile(id: string): Promise<GraphiumDocument> {
      const doc = skills.get(id);
      if (!doc) throw new Error(`skill not found: ${id}`);
      return structuredClone(doc);
    },
    async saveSkillFile(id: string, doc: GraphiumDocument): Promise<void> {
      if (flags.failSaveSkillFile) throw new Error("skill save failure");
      calls.saveSkillFile.push({ id, doc: structuredClone(doc) });
      skills.set(id, structuredClone(doc));
    },
    async deleteSkillFile(id: string): Promise<void> {
      calls.deleteSkillFile.push(id);
      skills.delete(id);
    },
  });
  return { skills, flags, calls };
}

async function renderFileManager() {
  const hook = renderHook(() => useFileManager(true));
  // マウント時の refreshFiles（一覧取得）が完了するまで待つ
  await waitFor(() => {
    expect(hook.result.current.filesLoading).toBe(false);
  });
  return hook;
}

beforeEach(() => {
  // graphium_last_file / recent notes / provider 選択などの持ち越しを防ぐ
  localStorage.clear();
  vi.restoreAllMocks();
  // media-index は「保存中を含む最新」をモジュールに持つので、テスト間で捨てる
  clearMediaIndexCache();
  clearLatestProcessIndex();
});

// ---------------------------------------------------------------------------
// 不変条件 1: activeFileId が set なら必ず saveFile（PR #454）
// ---------------------------------------------------------------------------

describe("useFileManager: activeFileId が set なら必ず saveFile（PR #454 再発防止）", () => {
  it("開いているノートの保存は同じ id へ saveFile され、createFile は呼ばれない", async () => {
    const mock = setupProvider({ "note-1": mockDoc("最初のノート") });
    const { result } = await renderFileManager();

    await act(async () => {
      await result.current.handleOpenFile("note-1");
    });
    await waitFor(() => {
      expect(result.current.activeFileId).toBe("note-1");
    });

    const edited = mockDoc("編集後のノート");
    await act(async () => {
      await result.current.handleSave(edited);
    });

    // 上書き保存であり、新規作成（= 新 id での複製）ではないこと
    expect(mock.calls.saveFile).toEqual(["note-1"]);
    expect(mock.calls.createFile).toEqual([]);
    // ストレージ上もノートは 1 件のまま、内容が更新されている
    expect(mock.files.size).toBe(1);
    expect(mock.files.get("note-1")?.doc.title).toBe("編集後のノート");
  });

  it("保存前に構造化テーブルの非空行へ identity を付ける", async () => {
    const mock = setupProvider({ "note-1": mockDoc("最初のノート") });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("note-1");
    });
    const edited = mockDoc("テーブル付きノート");
    edited.pages[0].blocks = [{
      id: "table-1",
      type: "table",
      content: {
        type: "tableContent",
        rows: [
          { cells: [[{ type: "text", text: "名前", styles: {} }]] },
          { cells: [[{ type: "text", text: "生成物", styles: {} }]] },
          { cells: [[{ type: "text", text: "", styles: {} }]] },
        ],
      },
      children: [],
    }] as any;

    await act(async () => {
      await result.current.handleSave(edited);
    });

    const rows = (mock.files.get("note-1")!.doc.pages[0].blocks[0] as any).content.rows;
    expect(rows[1].cells[0][0].styles.tableRowIdentity).toMatch(/^row_/);
    expect(rows[2].cells[0][0].styles.tableRowIdentity).toBeUndefined();
  });

  it("一覧取得が transient に失敗した直後の保存でも、複製ではなく上書きになる", async () => {
    // PR #454 の実バグシナリオ:
    // sidecar の一時エラー等で listFiles が失敗 → 一覧が空に見える →
    // 直後のオートセーブが新規作成分岐に落ち、開いているノートが新 id で複製される。
    const mock = setupProvider({ "note-1": mockDoc("最初のノート") });
    const { result } = await renderFileManager();

    await act(async () => {
      await result.current.handleOpenFile("note-1");
    });
    await waitFor(() => {
      expect(result.current.activeFileId).toBe("note-1");
    });

    // 一覧取得を失敗させてから refreshFiles（= transient 失敗の再現）
    mock.flags.failListFiles = true;
    await act(async () => {
      await result.current.refreshFiles();
    });

    const edited = mockDoc("失敗直後の編集");
    await act(async () => {
      await result.current.handleSave(edited);
    });

    expect(mock.calls.createFile).toEqual([]);
    expect(mock.calls.saveFile).toEqual(["note-1"]);
    // 複製が生まれていない（ノートは 1 件のまま）
    expect(mock.files.size).toBe(1);
    expect(mock.files.get("note-1")?.doc.title).toBe("失敗直後の編集");
  });

  it("新規ノートは初回保存で createFile、2 回目以降は新 id へ saveFile（複製を作らない）", async () => {
    const mock = setupProvider();
    const { result } = await renderFileManager();
    expect(result.current.activeFileId).toBeNull();

    // 初回保存 → createFile で新 id が発行され、activeFileId に反映される
    await act(async () => {
      await result.current.handleSave(mockDoc("新しいノート"));
    });
    expect(mock.calls.createFile).toEqual(["created-1"]);
    await waitFor(() => {
      expect(result.current.activeFileId).toBe("created-1");
    });

    // 2 回目の保存 → 同じ id へ saveFile（createFile が再度呼ばれたら保存のたびに複製される）
    await act(async () => {
      await result.current.handleSave(mockDoc("新しいノート 更新"));
    });
    expect(mock.calls.createFile).toEqual(["created-1"]); // 増えていない
    expect(mock.calls.saveFile).toEqual(["created-1"]);
    expect(mock.files.size).toBe(1);
    expect(mock.files.get("created-1")?.doc.title).toBe("新しいノート 更新");
  });
});

describe("useFileManager: 起動時に前回のノートを開き直す", () => {
  /** 前回は last を開いていた。URL の復元と同じく、一覧が読めた時点で open を呼ぶ */
  async function boot(open?: (fm: ReturnType<typeof useFileManager>) => void, setup?: (mock: ReturnType<typeof setupProvider>) => void) {
    const mock = setupProvider({ last: mockDoc("前回のノート"), linked: mockDoc("URL のノート") });
    setup?.(mock);
    localStorage.setItem("graphium_last_file", "last");
    const hook = renderHook(() => {
      const fm = useFileManager(true);
      const openedRef = useRef(false);
      useEffect(() => {
        if (fm.filesLoading || openedRef.current) return;
        openedRef.current = true;
        open?.(fm);
      });
      return fm;
    });
    await waitFor(() => expect(hook.result.current.activeDoc).not.toBeNull());
    // 遅れて届く読み込みが、開いたノートを差し替えないところまで待つ
    await act(async () => { await new Promise((r) => setTimeout(r, 80)); });
    return hook.result.current;
  }
  const slow = (mock: ReturnType<typeof setupProvider>, slowId: string) => {
    const load = mock.provider.loadFile.bind(mock.provider);
    mock.provider.loadFile = async (id: string) => {
      await new Promise((r) => setTimeout(r, id === slowId ? 40 : 5));
      return load(id);
    };
  };

  it("URL などで何も開いていなければ、前回のノートを開く", async () => {
    expect((await boot()).activeFileId).toBe("last");
  });

  it.each(["linked", "last"])("URL のノートを開いているなら、前回のノートで差し替えない（%s の読み込みが遅いとき）", async (slowId) => {
    const fm = await boot((f) => void f.handleOpenFile("linked"), (mock) => slow(mock, slowId));
    expect(fm.activeFileId).toBe("linked");
    expect(fm.activeDoc?.title).toBe("URL のノート");
  });

  it("URL が一覧の画面を指しているなら、前回のノートを読んでも閉じない", async () => {
    const fm = await boot((f) => f.setShowNoteList(true));
    expect(fm.activeFileId).toBe("last");
    expect(fm.showNoteList).toBe(true);
  });

  it("URL のノートが開けなければ、前回のノートを開く", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await boot((f) => void f.handleOpenFile("gone"))).activeFileId).toBe("last");
  });

  it("ナレッジの URL も、あればそれを開き、消えていれば前回のノートを開く", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const withWiki = (mock: ReturnType<typeof setupProvider>) => {
      slow(mock, "last");
      Object.assign(mock.provider, {
        listWikiFiles: async () => [{ id: "w1", name: "w1", modifiedTime: "", createdTime: "" }],
        loadWikiFile: async (id: string) => {
          if (id !== "w1") throw new Error("not found");
          return mockDoc("ナレッジ");
        },
      });
    };
    expect((await boot((f) => void f.handleOpenWikiFile("w1"), withWiki)).activeFileId).toBe("wiki:w1");
    expect((await boot((f) => void f.handleOpenWikiFile("gone"), withWiki)).activeFileId).toBe("last");
  });
});

describe("useFileManager: プロセス一覧からノートをフォークする", () => {
  it("非アクティブなプロセスを複製し、派生元リンクと起源メタデータを更新する", async () => {
    const source = mockDoc("元プロセス", {
      pages: [
        {
          id: "page-1",
          title: "Main",
          blocks: [
            {
              id: "step-1",
              type: "step",
              content: [{ type: "text", text: "焼成", styles: {} }],
              children: [],
            },
          ],
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
    });
    const mock = setupProvider({ source });
    const { result } = await renderFileManager();

    await act(async () => {
      result.current.setShowProcessGallery(true);
    });
    await waitFor(() => {
      expect(result.current.processIndex?.processes).toHaveLength(1);
    });

    let newNoteId: string | null = null;
    await act(async () => {
      newNoteId = await result.current.handleForkProcess("source");
    });

    expect(newNoteId).toBe("created-1");
    expect(mock.files.get("created-1")?.doc.derivedFromNoteId).toBe("source");
    expect(mock.files.get("source")?.doc.noteLinks).toEqual([
      { targetNoteId: "created-1", sourceBlockId: "", type: "derived_from" },
    ]);
    expect(result.current.processIndex?.processes.find((p) => p.noteId === "created-1")?.forkedFrom)
      .toMatchObject({ noteId: "source", title: "元プロセス" });
  });

  it("派生元の保存に失敗したら作成済みの子ノートを削除する", async () => {
    const source = mockDoc("元プロセス", {
      pages: [
        {
          id: "page-1",
          title: "Main",
          blocks: [{ id: "step-1", type: "step", content: [{ type: "text", text: "焼成", styles: {} }], children: [] }],
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
    });
    const mock = setupProvider({ source });
    const { result } = await renderFileManager();
    await act(async () => {
      result.current.setShowProcessGallery(true);
    });
    await waitFor(() => expect(result.current.processIndex?.processes).toHaveLength(1));

    mock.flags.failSaveFile = true;
    let newNoteId: string | null = null;
    await act(async () => {
      newNoteId = await result.current.handleForkProcess("source");
    });

    expect(newNoteId).toBeNull();
    expect(mock.calls.createFile).toEqual(["created-1"]);
    expect(mock.files.has("created-1")).toBe(false);
    expect(mock.files.has("source")).toBe(true);
  });
});

describe("useFileManager: プロセスインデックス更新の直列化", () => {
  it("実行中の全件 refresh が、後から保存したノートの差分更新を巻き戻さない", async () => {
    const original = mockProcessDoc("更新前");
    const edited = mockProcessDoc("更新後");
    const mock = setupProvider({ "note-1": original });
    const prior = buildProcessEntry(
      "note-1",
      original,
      { modifiedTime: "2026-01-01T00:00:00.000Z" },
    );
    expect(prior).not.toBeNull();
    if (!prior) throw new Error("テスト用プロセスの投影に失敗");
    mock.appData.set("process-index", {
      version: PROCESS_INDEX_VERSION,
      updatedAt: "2026-01-01T00:00:00.000Z",
      processes: [prior],
    } satisfies ProcessIndex);

    const { result } = await renderFileManager();
    await waitFor(() => {
      expect(result.current.processIndex?.processes[0]?.title).toBe("更新前");
    });
    await act(async () => {
      await result.current.handleOpenFile("note-1");
    });

    let releaseRefreshWrite!: () => void;
    let markRefreshWriteStarted!: () => void;
    const refreshWriteGate = new Promise<void>((resolve) => {
      releaseRefreshWrite = resolve;
    });
    const refreshWriteStarted = new Promise<void>((resolve) => {
      markRefreshWriteStarted = resolve;
    });
    const writeAppData = mock.provider.writeAppData!.bind(mock.provider);
    let processWriteCount = 0;
    vi.spyOn(mock.provider, "writeAppData").mockImplementation(async (key, data) => {
      if (key === "process-index" && processWriteCount++ === 0) {
        markRefreshWriteStarted();
        await refreshWriteGate;
      }
      await writeAppData(key, data);
    });

    act(() => {
      result.current.setShowProcessGallery(true);
    });
    await refreshWriteStarted;

    const saveFile = mock.provider.saveFile.bind(mock.provider);
    vi.spyOn(mock.provider, "saveFile").mockImplementation(async (fileId, content) => {
      await saveFile(fileId, content);
      // handleSave が差分更新をキューへ積んだ後に、古い refresh の保存を完了させる。
      window.setTimeout(releaseRefreshWrite, 0);
    });

    await act(async () => {
      await result.current.handleSave(edited);
    });

    await waitFor(() => {
      expect(result.current.processIndex?.processes[0]?.title).toBe("更新後");
    });
  });

  it("実行中の refresh はサインアウト後に process index を復活させない", async () => {
      const original = mockProcessDoc("更新前");
      const mock = setupProvider({ "note-1": original });
      const prior = buildProcessEntry(
        "note-1",
        original,
        { modifiedTime: "2026-01-01T00:00:00.000Z" },
      );
      if (!prior) throw new Error("テスト用プロセスの投影に失敗");
      mock.appData.set("process-index", {
        version: PROCESS_INDEX_VERSION,
        updatedAt: "2026-01-01T00:00:00.000Z",
        processes: [prior],
      } satisfies ProcessIndex);

      const hook = renderHook(
        ({ authenticated }) => useFileManager(authenticated),
        { initialProps: { authenticated: true } },
      );
      await waitFor(() => {
        expect(hook.result.current.filesLoading).toBe(false);
        expect(hook.result.current.processIndex?.processes).toHaveLength(1);
      });

      let releaseRefreshWrite!: () => void;
      let markRefreshWriteStarted!: () => void;
      const refreshWriteGate = new Promise<void>((resolve) => {
        releaseRefreshWrite = resolve;
      });
      const refreshWriteStarted = new Promise<void>((resolve) => {
        markRefreshWriteStarted = resolve;
      });
      const writeAppData = mock.provider.writeAppData!.bind(mock.provider);
      vi.spyOn(mock.provider, "writeAppData").mockImplementation(async (key, data) => {
        if (key === "process-index") {
          markRefreshWriteStarted();
          await refreshWriteGate;
        }
        await writeAppData(key, data);
      });

      act(() => {
        hook.result.current.setShowProcessGallery(true);
      });
      await refreshWriteStarted;
      const replacement = createMockProvider();
      registerProvider(replacement.provider);
      setActiveProvider("test-mem");
      act(() => {
        hook.rerender({ authenticated: false });
      });
      await act(async () => {
        releaseRefreshWrite();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(hook.result.current.processIndex).toBeNull();
        expect(replacement.appData.has("process-index")).toBe(false);
      });
    });

    it("ゴミ箱へ移動したノートを process index と外部 output 候補から除く", async () => {
      const original = mockProcessDoc("削除対象");
      const mock = setupProvider({ "note-1": original });
      const prior = buildProcessEntry(
        "note-1",
        original,
        { modifiedTime: original.modifiedAt ?? "2026-01-02T00:00:00.000Z" },
      );
      if (!prior) throw new Error("テスト用プロセスの投影に失敗");
      mock.appData.set("process-index", {
        version: PROCESS_INDEX_VERSION,
        updatedAt: "2026-01-02T00:00:00.000Z",
        processes: [prior],
      } satisfies ProcessIndex);

      const { result } = await renderFileManager();
      await waitFor(() => {
        expect(result.current.processIndex?.processes).toHaveLength(1);
      });
      await act(async () => {
        await result.current.handleDelete("note-1");
      });

      await waitFor(() => {
        expect(result.current.processIndex?.processes).toEqual([]);
        const saved = mock.appData.get("process-index") as ProcessIndex | undefined;
        expect(saved?.processes).toEqual([]);
      });
  });

  it("初期 process index 読み込み中のゴミ箱移動でも削除済み entry を復活させない", async () => {
      const original = mockProcessDoc("削除対象");
      const mock = setupProvider({ "note-1": original });
      const prior = buildProcessEntry(
        "note-1",
        original,
        { modifiedTime: original.modifiedAt ?? "2026-01-02T00:00:00.000Z" },
      );
      if (!prior) throw new Error("テスト用プロセスの投影に失敗");
      mock.appData.set("process-index", {
        version: PROCESS_INDEX_VERSION,
        updatedAt: "2026-01-02T00:00:00.000Z",
        processes: [prior],
      } satisfies ProcessIndex);

      let releaseRead!: () => void;
      let markReadStarted!: () => void;
      const readGate = new Promise<void>((resolve) => {
        releaseRead = resolve;
      });
      const readStarted = new Promise<void>((resolve) => {
        markReadStarted = resolve;
      });
      const readAppData = mock.provider.readAppData!.bind(mock.provider);
      vi.spyOn(mock.provider, "readAppData").mockImplementation(async (key) => {
        const value = await readAppData(key);
        if (key === "process-index") {
          markReadStarted();
          await readGate;
        }
        return value;
      });

      const { result } = await renderFileManager();
      await readStarted;
      await act(async () => {
        await result.current.handleDelete("note-1");
      });
      await act(async () => {
        releaseRead();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(result.current.processIndex?.processes).toEqual([]);
      });
  });

  it("削除後に遅延保存が完了しても process entry を再追加しない", async () => {
    const original = mockProcessDoc("保存前");
    const edited = mockProcessDoc("保存後");
    const mock = setupProvider({ "note-1": original });
    const prior = buildProcessEntry(
      "note-1",
      original,
      { modifiedTime: original.modifiedAt ?? "2026-01-02T00:00:00.000Z" },
    );
    if (!prior) throw new Error("テスト用プロセスの投影に失敗");
    mock.appData.set("process-index", {
      version: PROCESS_INDEX_VERSION,
      updatedAt: "2026-01-02T00:00:00.000Z",
      processes: [prior],
    } satisfies ProcessIndex);

    const { result } = await renderFileManager();
    await waitFor(() => {
      expect(result.current.processIndex?.processes).toHaveLength(1);
    });
    await act(async () => {
      await result.current.handleOpenFile("note-1");
    });

    let releaseSave!: () => void;
    let markSaveStarted!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const saveStarted = new Promise<void>((resolve) => {
      markSaveStarted = resolve;
    });
    const saveFile = mock.provider.saveFile.bind(mock.provider);
    vi.spyOn(mock.provider, "saveFile").mockImplementation(async (fileId, content) => {
      markSaveStarted();
      await saveGate;
      await saveFile(fileId, content);
    });

    let savePromise!: Promise<void>;
    act(() => {
      savePromise = result.current.handleSave(edited);
    });
    await saveStarted;
    await act(async () => {
      await result.current.handleDelete("note-1");
    });
    await act(async () => {
      releaseSave();
      await savePromise;
    });

    await waitFor(() => {
      expect(result.current.processIndex?.processes).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------
// 不変条件 2: refreshFiles は一覧取得失敗時に files を空にしない（PR #454）
// ---------------------------------------------------------------------------

describe("useFileManager: refreshFiles は list 失敗時に files を空にしない（PR #454 再発防止）", () => {
  it("listFiles が失敗しても直前のノート一覧を保持する", async () => {
    const mock = setupProvider({
      "note-1": mockDoc("ノート 1"),
      "note-2": mockDoc("ノート 2"),
    });
    const { result } = await renderFileManager();
    await waitFor(() => {
      expect(result.current.files).toHaveLength(2);
    });

    mock.flags.failListFiles = true;
    await act(async () => {
      await result.current.refreshFiles();
    });

    // 一覧が空に上書きされていない（空に見えると上書き/複製事故につながる）
    expect(result.current.files).toHaveLength(2);
    expect(result.current.files.map((f) => f.id).sort()).toEqual(["note-1", "note-2"]);
    // ローディング状態も解除されている（張り付くと UI が固まる）
    expect(result.current.filesLoading).toBe(false);
  });

  it("失敗から復帰した refreshFiles で一覧が最新化される", async () => {
    const mock = setupProvider({ "note-1": mockDoc("ノート 1") });
    const { result } = await renderFileManager();
    await waitFor(() => {
      expect(result.current.files).toHaveLength(1);
    });

    // 失敗 → 保持
    mock.flags.failListFiles = true;
    await act(async () => {
      await result.current.refreshFiles();
    });
    expect(result.current.files).toHaveLength(1);

    // 復帰 + サーバー側に 1 件増えている → 正常に反映される
    mock.flags.failListFiles = false;
    mock.files.set("note-2", {
      doc: mockDoc("ノート 2"),
      createdTime: "2026-01-03T00:00:00Z",
      modifiedTime: "2026-01-03T00:00:00Z",
    });
    await act(async () => {
      await result.current.refreshFiles();
    });
    await waitFor(() => {
      expect(result.current.files).toHaveLength(2);
    });
  });
});

describe("useFileManager: Skill一覧失敗時はsystem Skillを上書きしない", () => {
  it("listSkillFilesが失敗したrefreshではKnowledge Schemaを作成・同期しない", async () => {
    const mock = setupProvider();
    const base = SYSTEM_SKILLS.find((skill) => skill.id === "knowledge-schema")!;
    const schema = {
      ...await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "ja")),
      version: 6 as const,
    };
    const skillStorage = enableSkillStorage(mock, { "knowledge-schema": schema });
    const hook = await renderFileManager();

    await waitFor(() => {
      expect(hook.result.current.skillMetas.get("knowledge-schema")?.language).toBe("ja");
    });
    const previousFiles = hook.result.current.skillFiles;
    const previousMetas = hook.result.current.skillMetas;
    skillStorage.calls.saveSkillFile.length = 0;
    skillStorage.flags.failListSkillFiles = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await act(async () => {
      await hook.result.current.refreshFiles();
    });

    await waitFor(() => {
      expect(warn).toHaveBeenCalledWith(
        "listSkillFiles failed; keeping previous skill list:",
        expect.any(Error),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(hook.result.current.skillFiles).toEqual(previousFiles);
    expect(hook.result.current.skillMetas).toEqual(previousMetas);
    expect(skillStorage.calls.saveSkillFile).toEqual([]);
  });

  it("固定IDのload失敗時はSchemaの正規化・作成・同期を保留する", async () => {
    const mock = setupProvider();
    const base = SYSTEM_SKILLS.find((skill) => skill.id === "knowledge-schema")!;
    const duplicate = await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "ja"));
    const outdatedDuplicate: GraphiumDocument = {
      ...duplicate,
      modifiedAt: "2027-01-01T00:00:00Z",
      skillMeta: {
        ...duplicate.skillMeta!,
        systemSkillVersion: 1,
      },
    };
    const skillStorage = enableSkillStorage(mock, {
      "knowledge-schema": duplicate,
      "schema-duplicate": outdatedDuplicate,
    });
    const originalLoad = mock.provider.loadSkillFile!.bind(mock.provider);
    mock.provider.loadSkillFile = async (id: string) => {
      if (id === "knowledge-schema") throw new Error("transient schema load failure");
      return originalLoad(id);
    };

    await renderFileManager();

    await waitFor(() => {
      expect(skillStorage.calls.saveSkillFile.some(({ id }) => id !== "knowledge-schema")).toBe(true);
    });
    expect(skillStorage.calls.saveSkillFile.some(({ id }) => id === "knowledge-schema")).toBe(false);
    expect(skillStorage.calls.saveSkillFile.some(({ id }) => id === "schema-duplicate")).toBe(false);
    expect(skillStorage.calls.deleteSkillFile).not.toContain("schema-duplicate");
  });

  it("Resetは保存済みの日本語を維持して日本語既定本文を保存する", async () => {
    const mock = setupProvider();
    const base = SYSTEM_SKILLS.find((skill) => skill.id === "knowledge-schema")!;
    const schema = await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "ja"));
    const skillStorage = enableSkillStorage(mock, { "knowledge-schema": schema });
    const hook = await renderFileManager();

    await waitFor(() => {
      expect(hook.result.current.skillMetas.get("knowledge-schema")?.language).toBe("ja");
    });
    skillStorage.calls.saveSkillFile.length = 0;

    await act(async () => {
      await hook.result.current.handleResetSystemSkill("knowledge-schema");
    });

    const saved = skillStorage.calls.saveSkillFile.find(({ id }) => id === "knowledge-schema")?.doc;
    expect(saved?.skillMeta?.language).toBe("ja");
    expect(JSON.stringify(saved?.pages)).toContain("安全に変更してよい");
  });

  it("明示切替は英語既定本文・metadata・専用Revisionを一括保存し、以後のResetも英語を使う", async () => {
    const mock = setupProvider();
    const base = SYSTEM_SKILLS.find((skill) => skill.id === "knowledge-schema")!;
    const schema = {
      ...await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "ja")),
      version: 6 as const,
    };
    const skillStorage = enableSkillStorage(mock, { "knowledge-schema": schema });
    const hook = await renderFileManager();

    await waitFor(() => {
      expect(hook.result.current.skillMetas.get("knowledge-schema")?.language).toBe("ja");
    });

    await act(async () => {
      await hook.result.current.handleSwitchKnowledgeSchemaLanguage("en");
    });

    const switched = skillStorage.skills.get("knowledge-schema")!;
    expect(switched.version).toBe(6);
    expect(switched.skillMeta?.language).toBe("en");
    expect(switched.skillMeta?.systemSkillVersion).toBe(base.version);
    expect(switched.skillMeta?.defaultPromptHash).toBeTruthy();
    expect(JSON.stringify(switched.pages)).toContain("Safe to change");
    const activities = switched.documentProvenance?.activities ?? [];
    const activity = activities[activities.length - 1];
    expect(activity?.type).toBe("knowledge_schema_language_switch");
    expect(switched.documentProvenance?.agents.find((agent) => agent.id === activity?.wasAssociatedWith)?.label)
      .toBe("user-language-switch:en");
    const revisions = switched.documentProvenance?.revisions ?? [];
    expect(revisions[revisions.length - 1]?.summary.contentDiff?.some(
      (diff) => diff.before?.includes("安全に変更してよい"),
    )).toBe(true);
    const snapshotIndex = mock.appData.get("snapshot-index:knowledge-schema") as Array<{ id: string; label?: string }>;
    expect(snapshotIndex).toHaveLength(1);
    expect(snapshotIndex[0].label).toBe("Knowledge Schema backup (ja)");
    const snapshot = mock.appData.get(`snapshot:${snapshotIndex[0].id}`) as GraphiumDocument;
    expect(snapshot.version).toBe(6);
    expect(snapshot.skillMeta?.language).toBe("ja");
    expect(JSON.stringify(snapshot.pages)).toContain("安全に変更してよい");
    expect(hook.result.current.skillMetas.get("knowledge-schema")?.language).toBe("en");

    skillStorage.calls.saveSkillFile.length = 0;
    await act(async () => {
      await hook.result.current.handleResetSystemSkill("knowledge-schema");
    });
    const reset = skillStorage.calls.saveSkillFile[skillStorage.calls.saveSkillFile.length - 1]?.doc;
    expect(reset?.skillMeta?.language).toBe("en");
    expect(JSON.stringify(reset?.pages)).toContain("Safe to change");
  });

  it("言語切替の保存失敗時は本文・metadata・表示状態を更新しない", async () => {
    const mock = setupProvider();
    const base = SYSTEM_SKILLS.find((skill) => skill.id === "knowledge-schema")!;
    const schema = await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "ja"));
    const skillStorage = enableSkillStorage(mock, { "knowledge-schema": schema });
    const hook = await renderFileManager();

    await waitFor(() => {
      expect(hook.result.current.skillMetas.get("knowledge-schema")?.language).toBe("ja");
    });
    const previous = structuredClone(skillStorage.skills.get("knowledge-schema"));
    skillStorage.flags.failSaveSkillFile = true;
    vi.spyOn(console, "error").mockImplementation(() => {});

    await act(async () => {
      await expect(hook.result.current.handleSwitchKnowledgeSchemaLanguage("en"))
        .rejects.toThrow("skill save failure");
    });

    expect(skillStorage.skills.get("knowledge-schema")).toEqual(previous);
    expect(hook.result.current.skillMetas.get("knowledge-schema")?.language).toBe("ja");
    expect(mock.appData.get("snapshot-index:knowledge-schema")).toHaveLength(1);
  });

  describe("関所: 新しい版のスキルは作り直さない", () => {
    // 同梱の既定より古い版（systemSkillVersion: 1）で、起動時に自動更新が走る形の Knowledge Schema
    async function outdatedSchema(version: number): Promise<GraphiumDocument> {
      const base = SYSTEM_SKILLS.find((skill) => skill.id === "knowledge-schema")!;
      const doc = await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "ja"));
      return {
        ...doc,
        version: version as GraphiumDocument["version"],
        skillMeta: { ...doc.skillMeta!, systemSkillVersion: 1 },
      };
    }

    it("対照: 版 6 の古い Schema は、起動時に自動更新で書き直す", async () => {
      const mock = setupProvider();
      const skillStorage = enableSkillStorage(mock, { "knowledge-schema": await outdatedSchema(6) });
      await renderFileManager();
      await waitFor(() => {
        expect(skillStorage.calls.saveSkillFile.some(({ id }) => id === "knowledge-schema")).toBe(true);
      });
    });

    it("版が新しい Schema は、起動時の自動更新・既定に戻す・言語の切り替えのどれでも書かない", async () => {
      const mock = setupProvider();
      const skillStorage = enableSkillStorage(mock, { "knowledge-schema": await outdatedSchema(MAX_DOCUMENT_VERSION + 1) });
      const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
      const hook = await renderFileManager();
      await waitFor(() => {
        expect(hook.result.current.skillMetas.get("knowledge-schema")?.language).toBe("ja");
      });
      await act(async () => {
        await Promise.resolve();
      });
      const schemaWrites = () => skillStorage.calls.saveSkillFile.filter(({ id }) => id === "knowledge-schema");
      expect(schemaWrites()).toEqual([]);

      await act(async () => {
        await hook.result.current.handleResetSystemSkill("knowledge-schema");
      });
      await act(async () => {
        await hook.result.current.handleSwitchKnowledgeSchemaLanguage("en");
      });
      expect(schemaWrites()).toEqual([]);
      expect(alertSpy).toHaveBeenCalledTimes(2);
      expect(mock.appData.get("snapshot-index:knowledge-schema")).toBeUndefined();
    });
  });

  it("Schemaの版復元保存ではsnapshot_restoreに通常編集Revisionを重ねない", async () => {
    const mock = setupProvider();
    const base = SYSTEM_SKILLS.find((skill) => skill.id === "knowledge-schema")!;
    const schema = await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "ja"));
    const english = await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "en"));
    const skillStorage = enableSkillStorage(mock, { "knowledge-schema": schema });
    const hook = await renderFileManager();
    const restored = await recordRevision(
      { ...schema, pages: english.pages },
      schema.pages[0],
      "snapshot_restore",
      { force: true },
    );

    await act(async () => {
      await hook.result.current.handleSaveSkillFile(
        "knowledge-schema",
        restored,
        { skipKnowledgeSchemaRevision: true },
      );
    });

    const saved = skillStorage.skills.get("knowledge-schema")!;
    expect(saved.documentProvenance?.activities.map((activity) => activity.type))
      .toEqual(["snapshot_restore"]);
  });
});

// ---------------------------------------------------------------------------
// 同梱のスキルを既定の本文で置き換える 3 つの経路は、このアプリが知らないものを残す
// （知らない欄・2 ページ目以降・新しい版の番号。見本は lib/document-unknown-fields.test-helpers.ts。
//   組み立ての細部は features/skill/system-skill-replace.test.ts）
// ---------------------------------------------------------------------------

describe("useFileManager: 同梱のスキルの置き換えは、このアプリが知らないものを残す", () => {
  // 関所があるので、新しい版の番号（d）は外す。ふつうの利用者のファイルと同じ、この版の番号（6）で足す
  const atOwnVersion = (doc: GraphiumDocument): GraphiumDocument => ({ ...doc, version: 6 });

  const paragraph = (id: string, text: string) => ({
    id,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text, styles: {} }],
    children: [],
  });

  it("既定に戻す（ランダムな ID の同梱スキル）: 本文は既定に戻り、足したものは残る", async () => {
    const mock = setupProvider();
    const base = SYSTEM_SKILLS.find((skill) => skill.id === "default-voice-ja")!;
    const built = await buildSystemSkillDocument(base);
    const edited: GraphiumDocument = {
      ...built,
      pages: [{ ...built.pages[0], blocks: [...built.pages[0].blocks, paragraph("user-block", "利用者が足した行")] }],
    };
    const seeded = atOwnVersion(withFutureFields(edited, { newerVersion: false }));
    const skillStorage = enableSkillStorage(mock, { "voice-file-1": seeded });
    const hook = await renderFileManager();

    await waitFor(() => {
      expect(hook.result.current.skillMetas.get("voice-file-1")?.systemSkillId).toBe("default-voice-ja");
    });
    // 起動時の同期は、最新の既定を持つスキルを書き直さない
    expect(skillStorage.calls.saveSkillFile.some(({ id }) => id === "voice-file-1")).toBe(false);

    await act(async () => {
      await hook.result.current.handleResetSystemSkill("voice-file-1");
    });

    const saved = skillStorage.skills.get("voice-file-1")!;
    expect(JSON.stringify(saved.pages[0])).not.toContain("利用者が足した行");
    expect(extractSkillPrompt(saved)).toBe(extractSkillPrompt(built));
    const activities = saved.documentProvenance?.activities ?? [];
    expect(activities[activities.length - 1]?.type).toBe("skill_default_update");
    expect(lostFutureFields(saved, seeded)).toEqual([]);
  });

  it("Knowledge Schema の言語の切り替え: 本文は切り替え先の既定になり、足したものは残る", async () => {
    const mock = setupProvider();
    const base = SYSTEM_SKILLS.find((skill) => skill.id === "knowledge-schema")!;
    const seeded = atOwnVersion(withFutureFields(await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "ja")), { newerVersion: false }));
    const skillStorage = enableSkillStorage(mock, { "knowledge-schema": seeded });
    const hook = await renderFileManager();

    await waitFor(() => {
      expect(hook.result.current.skillMetas.get("knowledge-schema")?.language).toBe("ja");
    });

    await act(async () => {
      await hook.result.current.handleSwitchKnowledgeSchemaLanguage("en");
    });

    const saved = skillStorage.skills.get("knowledge-schema")!;
    expect(saved.skillMeta?.language).toBe("en");
    expect(JSON.stringify(saved.pages[0])).toContain("Safe to change");
    expect(JSON.stringify(saved.pages[0])).not.toContain("安全に変更してよい");
    const activities = saved.documentProvenance?.activities ?? [];
    expect(activities[activities.length - 1]?.type).toBe("knowledge_schema_language_switch");
    expect(lostFutureFields(saved, seeded)).toEqual([]);

    // 続けて既定に戻しても、残る
    await act(async () => {
      await hook.result.current.handleResetSystemSkill("knowledge-schema");
    });
    const reset = skillStorage.skills.get("knowledge-schema")!;
    expect(reset.skillMeta?.language).toBe("en");
    expect(lostFutureFields(reset, seeded)).toEqual([]);
  });

  it("起動時の自動更新（未編集の古い既定）: 本文は新しい既定になり、足したものは残る", async () => {
    const mock = setupProvider();
    const base = SYSTEM_SKILLS.find((skill) => skill.id === "knowledge-schema")!;
    const current = await buildSystemSkillDocument(resolveSystemSkillDefinition(base, "ja"));
    // 1 つ前の版の既定のまま、利用者は編集していない（本文のハッシュが、記録した既定のハッシュと一致する）
    const outdatedBody: GraphiumDocument = {
      ...current,
      pages: [{ ...current.pages[0], blocks: [current.pages[0].blocks[0], paragraph("old-body", "古い既定の本文")] }],
    };
    const outdated: GraphiumDocument = {
      ...outdatedBody,
      skillMeta: {
        ...current.skillMeta!,
        systemSkillVersion: base.version - 1,
        defaultPromptHash: await hashSkillPrompt(extractSkillPrompt(outdatedBody)),
      },
    };
    const seeded = atOwnVersion(withFutureFields(outdated, { newerVersion: false }));
    const skillStorage = enableSkillStorage(mock, { "knowledge-schema": seeded });
    vi.spyOn(console, "info").mockImplementation(() => {});

    await renderFileManager();

    await waitFor(() => {
      expect(skillStorage.calls.saveSkillFile.some(({ id }) => id === "knowledge-schema")).toBe(true);
    });
    const saved = skillStorage.skills.get("knowledge-schema")!;
    expect(saved.skillMeta?.systemSkillVersion).toBe(base.version);
    expect(saved.skillMeta?.defaultPromptHash).toBe(current.skillMeta!.defaultPromptHash);
    expect(JSON.stringify(saved.pages[0])).toContain("安全に変更してよい");
    expect(JSON.stringify(saved.pages[0])).not.toContain("古い既定の本文");
    const activities = saved.documentProvenance?.activities ?? [];
    expect(activities[activities.length - 1]?.type).toBe("knowledge_schema_default_update");
    expect(lostFutureFields(saved, seeded)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 不変条件 3: 空の保管庫でも mediaIndex は確定する
// ---------------------------------------------------------------------------

describe("useFileManager: 空状態でも mediaIndex が確定する（素材ギャラリー固着 再発防止）", () => {
  it("ノート 0 件・素材 0 件でも mediaIndex が空インデックスとして確定する", async () => {
    // 実バグ: 完全構築の effect が files.length === 0 で早期 return していたため、
    // DL 直後（ノートも media-index ファイルも無い）は mediaIndex が null のまま
    // 残り、AssetGalleryView が「読み込み中」を出し続けていた。
    setupProvider();
    const { result } = await renderFileManager();

    await waitFor(() => {
      expect(result.current.mediaIndex).not.toBeNull();
    });
    expect(result.current.mediaIndex?.media).toEqual([]);
  });

  it("ノートが 1 件も無くてもアップロード済み素材が mediaIndex に載る", async () => {
    // 素材はノートと独立にアップロードできるので、ノート 0 件でも走査は必要。
    const mock = setupProvider();
    mock.mediaFiles.push({
      id: "media-1",
      name: "sample.png",
      mimeType: "image/png",
      createdTime: "2026-01-01T00:00:00Z",
    });
    const { result } = await renderFileManager();

    await waitFor(() => {
      expect(result.current.mediaIndex?.media).toHaveLength(1);
    });
    expect(result.current.mediaIndex?.media[0]).toMatchObject({
      fileId: "media-1",
      name: "sample.png",
      type: "image",
      usedIn: [],
    });
  });
});

// ---------------------------------------------------------------------------
// 不変条件 4: 同じ中身のファイルは素材を増やさない
// ---------------------------------------------------------------------------

describe("useFileManager: 同じ中身の素材を二度登録しない", () => {
  const imageFile = (name: string, bytes: number[]) =>
    new File([new Uint8Array(bytes)], name, { type: "image/png" });

  it("同じ画像を 2 回上げても素材は 1 件のまま、既存の url を返す", async () => {
    const mock = setupProvider();
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());

    let first!: { url: string; fileId: string };
    let second!: { url: string; fileId: string };
    await act(async () => {
      first = await result.current.handleUploadAsset(imageFile("IMG_0001.jpg", [1, 2, 3]));
    });
    await act(async () => {
      // 名前が違っても中身が同じなら同じ素材
      second = await result.current.handleUploadAsset(imageFile("コピー.jpg", [1, 2, 3]));
    });

    expect(second.fileId).toBe(first.fileId);
    expect(second.url).toBe(first.url);
    expect(mock.calls.uploadMedia).toHaveLength(1);
    expect(result.current.mediaIndex?.media).toHaveLength(1);
  });

  it("同じ中身が同時に来ても（1 回のドロップの二重処理）素材は 1 件、両方が同じ素材を受け取る", async () => {
    const mock = setupProvider();
    // アップロードを止めておき、2 本目が照合する時点では 1 本目がまだ登録中の状態を作る
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const upload = mock.provider.uploadMedia.bind(mock.provider);
    mock.provider.uploadMedia = async (file: File) => {
      await gate;
      return upload(file);
    };
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());

    let settled!: { fileId: string; url: string; duplicate: boolean }[];
    await act(async () => {
      const both = Promise.all([
        result.current.handleUploadAsset(imageFile("スクリーンショット.png", [4, 5, 6])),
        result.current.handleUploadAsset(imageFile("スクリーンショット.png", [4, 5, 6])),
      ]);
      // 両方がハッシュを計算し終えて照合まで進むのを待ってから、アップロードを通す
      await new Promise((r) => setTimeout(r, 20));
      release();
      settled = await both;
    });

    expect(mock.calls.uploadMedia).toHaveLength(1);
    expect(result.current.mediaIndex?.media).toHaveLength(1);
    expect(settled[1].fileId).toBe(settled[0].fileId);
    expect(settled[1].url).toBe(settled[0].url);
    // どちらが先に登録するかはハッシュが終わった順で決まる。見るのは「片方だけが重複」
    expect(settled.map((s) => s.duplicate).sort()).toEqual([false, true]);
  });

  it("先に始めた登録が失敗したら、待っていた方が登録し直す", async () => {
    const mock = setupProvider();
    let reject!: (err: Error) => void;
    const failing = new Promise<never>((_, r) => {
      reject = r;
    });
    const upload = mock.provider.uploadMedia.bind(mock.provider);
    let attempt = 0;
    mock.provider.uploadMedia = async (file: File) => {
      if (++attempt === 1) return failing;
      return upload(file);
    };
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());

    let outcomes!: PromiseSettledResult<{ fileId: string }>[];
    await act(async () => {
      const both = Promise.allSettled([
        result.current.handleUploadAsset(imageFile("a.png", [8, 8])),
        result.current.handleUploadAsset(imageFile("a.png", [8, 8])),
      ]);
      await new Promise((r) => setTimeout(r, 20));
      reject(new Error("network"));
      outcomes = await both;
    });

    // どちらが登録役になるかは中身のハッシュが先に終わった順で決まり、負荷しだいで
    // 呼んだ順と入れ替わる。見るのは「片方が失敗し、待っていた方が登録し直した」こと
    expect(outcomes.map((o) => o.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(mock.calls.uploadMedia).toHaveLength(1);
    expect(result.current.mediaIndex?.media).toHaveLength(1);
  });

  it("中身が違えば同名でも別の素材になる", async () => {
    const mock = setupProvider();
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());

    await act(async () => {
      await result.current.handleUploadAsset(imageFile("IMG_0001.jpg", [1, 2, 3]));
    });
    await act(async () => {
      await result.current.handleUploadAsset(imageFile("IMG_0001.jpg", [9, 9, 9]));
    });

    expect(mock.calls.uploadMedia).toHaveLength(2);
    expect(result.current.mediaIndex?.media).toHaveLength(2);
  });

  it("使い回した素材には後から来た派生元を足す（出どころを捨てない）", async () => {
    setupProvider();
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());

    let reused!: { fileId: string };
    await act(async () => {
      await result.current.handleUploadAsset(imageFile("logo.png", [7]), {
        derivedFromAssets: ["pdf-a"],
      });
    });
    await act(async () => {
      // 同じロゴが別の PDF からも抽出された
      reused = await result.current.handleUploadAsset(imageFile("logo.png", [7]), {
        derivedFromAssets: ["pdf-b"],
      });
    });

    const entry = result.current.mediaIndex?.media.find((m) => m.fileId === reused.fileId);
    expect(entry?.derivedFromAssets).toEqual(["pdf-a", "pdf-b"]);
  });

  it("新しい版として足した素材は、登録した時点で前の版につながっている。ふつうの登録では欄を作らない", async () => {
    setupProvider();
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());

    let first!: { fileId: string; entry: object };
    let next!: { fileId: string; entry: object };
    await act(async () => {
      first = await result.current.handleUploadAsset(imageFile("図.png", [1]));
      next = await result.current.handleUploadAsset(imageFile("図.png", [1, 2]), {
        derivedFromAssets: [first.fileId],
        revisionOf: first.fileId,
      });
    });
    expect(first.entry).not.toHaveProperty("revisionOf");
    expect(next.entry).toMatchObject({ revisionOf: first.fileId, derivedFromAssets: [first.fileId] });
  });

  it("アーカイブ済みの素材は使い回さない（一覧から外したものを戻さない）", async () => {
    const mock = setupProvider();
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());

    let uploaded!: { entry: MediaIndexEntry };
    await act(async () => {
      uploaded = await result.current.handleUploadAsset(imageFile("old.png", [4, 5]));
    });
    await act(async () => {
      await result.current.handleArchiveMedia(uploaded.entry);
    });
    await act(async () => {
      await result.current.handleUploadAsset(imageFile("old.png", [4, 5]));
    });

    expect(mock.calls.uploadMedia).toHaveLength(2);
  });

  it("装置が吐くデータファイルも同じ入口で守られる（取り込みをやり直しても増えない）", async () => {
    const mock = setupProvider();
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());

    const csv = (name: string) => new File(["time,value\n1,2\n"], name, { type: "text/csv" });

    let first!: { fileId: string; entry: MediaIndexEntry };
    let second!: { fileId: string };
    await act(async () => {
      first = await result.current.handleUploadAsset(csv("run.csv"));
    });
    await act(async () => {
      second = await result.current.handleUploadAsset(csv("run.csv"));
    });

    // data 型が重複判定から外れていないこと（外れるとデータ取り込みだけ素材が増える）
    expect(first.entry.type).toBe("data");
    expect(second.fileId).toBe(first.fileId);
    expect(mock.calls.uploadMedia).toHaveLength(1);
    expect(result.current.mediaIndex?.media).toHaveLength(1);
  });

  it("既存素材（ハッシュ無し）にも起動後の後追いでハッシュが付き、以後は重複しない", async () => {
    const mock = setupProvider();
    // この仕組みより前に登録された素材を模す（contentHash を持たない）
    mock.mediaFiles.push({
      id: "legacy-1",
      name: "legacy.png",
      mimeType: "image/png",
      createdTime: "2026-01-01T00:00:00Z",
    });
    mock.mediaBytes.set("legacy-1", new Uint8Array([1, 1, 2]));

    const { result } = await renderFileManager();
    await waitFor(() => {
      expect(
        result.current.mediaIndex?.media.find((m) => m.fileId === "legacy-1")?.contentHash,
      ).toMatch(/^sha256:/);
    });

    await act(async () => {
      await result.current.handleUploadAsset(imageFile("legacy.png", [1, 1, 2]));
    });
    expect(mock.calls.uploadMedia).toHaveLength(0);
    expect(result.current.mediaIndex?.media).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// メインエディタの保存先の固定（saveEditorDoc / shouldFlushEditor）
// ノートを切り替えた瞬間のアンマウント時の書き出しは、切り替え先ではなく
// エディタが開いていたノートへ書く。保存中でも捨てない。
// ---------------------------------------------------------------------------

describe("useFileManager: メインエディタの保存先は開いた時点で固定する", () => {
  function editorTarget(
    key: string | null,
    session: number,
    kind: EditorSaveTarget["kind"] = "note",
  ): EditorSaveTarget {
    return { key, kind, session, provider: getActiveProvider() };
  }

  async function openNote(result: { current: ReturnType<typeof useFileManager> }, id: string) {
    await act(async () => {
      await result.current.handleOpenFile(id);
    });
    await waitFor(() => expect(result.current.activeFileId).toBe(id));
    return result.current.editorKey;
  }

  it("B へ移った後の書き出しは A に書き、B にも開いているノートにも触れない", async () => {
    const mock = setupProvider({ "note-a": mockDoc("A"), "note-b": mockDoc("B") });
    const { result } = await renderFileManager();
    const sessionA = await openNote(result, "note-a");
    const targetA = editorTarget("note-a", sessionA);
    await openNote(result, "note-b");

    let ok = false;
    await act(async () => {
      ok = await result.current.saveEditorDoc(targetA, mockDoc("A 切替直前の編集"), { unmounting: true });
    });

    expect(ok).toBe(true);
    expect(mock.calls.saveFile).toEqual(["note-a"]);
    expect(mock.files.get("note-a")?.doc.title).toBe("A 切替直前の編集");
    expect(mock.files.get("note-b")?.doc.title).toBe("B");
    expect(result.current.activeFileId).toBe("note-b");
    expect(result.current.activeDoc?.title).toBe("B");
    // 最近のノートの並びは移った先（B）が先頭のまま。A はタイトルだけ追従する
    expect(result.current.recentNotes.map((n) => [n.noteId, n.title])).toEqual([
      ["note-b", "B"],
      ["note-a", "A 切替直前の編集"],
    ]);
  });

  it("書き込み中の保存があっても、アンマウント時の書き出しは捨てずに書く", async () => {
    const mock = setupProvider({ "note-a": mockDoc("A") });
    const { result } = await renderFileManager();
    const target = editorTarget("note-a", await openNote(result, "note-a"));
    // 1 本目の保存を書き込みの途中で止める
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const originalSave = mock.provider.saveFile.bind(mock.provider);
    let first = true;
    mock.provider.saveFile = async (id: string, doc: GraphiumDocument) => {
      if (first) {
        first = false;
        await held;
      }
      return originalSave(id, doc);
    };

    let firstSave!: Promise<boolean>;
    act(() => {
      firstSave = result.current.saveEditorDoc(target, mockDoc("A 1 本目"));
    });
    // 保存中の通常保存は従来どおり捨てる（false を返し、エディタが未保存のまま持つ）
    let second = true;
    await act(async () => {
      second = await result.current.saveEditorDoc(target, mockDoc("A 保存中に打った分"));
    });
    expect(second).toBe(false);

    let flushed = false;
    await act(async () => {
      flushed = await result.current.saveEditorDoc(target, mockDoc("A 書き出し"), { unmounting: true });
    });
    expect(flushed).toBe(true);
    expect(mock.files.get("note-a")?.doc.title).toBe("A 書き出し");

    await act(async () => {
      release();
      await firstSave;
    });
  });

  it("新規ノートの書き出しは作ったノートを開かない（移った先を奪わない）。同じ回の次の保存は同じノートへ", async () => {
    const mock = setupProvider({ "note-b": mockDoc("B") });
    const { result } = await renderFileManager();
    const newTarget = editorTarget(null, result.current.editorKey);
    await openNote(result, "note-b");

    await act(async () => {
      await result.current.saveEditorDoc(newTarget, mockDoc("書きかけの新規ノート"), { unmounting: true });
    });
    expect(mock.calls.createFile).toEqual(["created-1"]);
    expect(result.current.activeFileId).toBe("note-b");
    expect(result.current.activeDoc?.title).toBe("B");

    await act(async () => {
      await result.current.saveEditorDoc(newTarget, mockDoc("書きかけの新規ノート 2"), { unmounting: true });
    });
    expect(mock.calls.createFile).toEqual(["created-1"]);
    expect(mock.calls.saveFile).toEqual(["created-1"]);
    expect(mock.files.get("created-1")?.doc.title).toBe("書きかけの新規ノート 2");
  });

  it("画面のままの新規ノートは、最初の保存で作ったノートを開く（従来どおり）", async () => {
    setupProvider();
    const { result } = await renderFileManager();
    const target = editorTarget(null, result.current.editorKey);
    await act(async () => {
      await result.current.saveEditorDoc(target, mockDoc("新しいノート"));
    });
    await waitFor(() => expect(result.current.activeFileId).toBe("created-1"));
  });

  it("書き出してよいか: 別のノートへ移った後は書く。同じノートを作り直した・完全削除した・保存先が変わったら書かない", async () => {
    setupProvider({ "note-a": mockDoc("A"), "note-b": mockDoc("B") });
    const { result } = await renderFileManager();
    const sessionA = await openNote(result, "note-a");
    const targetA = editorTarget("note-a", sessionA);

    // 一覧・ギャラリーを開いただけ（同じ回）なら書く
    expect(result.current.shouldFlushEditor(targetA)).toBe(true);

    // 新しい doc を持ち込んで同じノートを開き直す（外の更新でエディタを作り直す経路）
    await act(async () => {
      await result.current.handleOpenFile("note-a", {
        ...mockDoc("外から更新した A"),
        modifiedAt: "2026-12-31T00:00:00Z",
      });
    });
    await waitFor(() => expect(result.current.editorKey).not.toBe(sessionA));
    expect(result.current.shouldFlushEditor(targetA)).toBe(false);

    // 別のノートへ移った後は書く
    const targetA2 = editorTarget("note-a", result.current.editorKey);
    await openNote(result, "note-b");
    expect(result.current.shouldFlushEditor(targetA2)).toBe(true);

    // 保存先が切り替わった
    expect(
      result.current.shouldFlushEditor({ ...targetA2, provider: {} as EditorSaveTarget["provider"] }),
    ).toBe(false);

    // 完全削除したノート（書くとファイルとインデックスを蘇らせる）
    await act(async () => {
      await result.current.handlePermanentDelete("note-a");
    });
    expect(result.current.shouldFlushEditor(targetA2)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// サイドピークで編集した直後に、同じノートをメインで開く
// ---------------------------------------------------------------------------

describe("useFileManager: サイドピークで編集した直後に同じノートを開く", () => {
  function firstText(doc: GraphiumDocument | null | undefined): string {
    const block = doc?.pages[0]?.blocks[0] as { content?: Array<{ text?: string }> } | undefined;
    return block?.content?.[0]?.text ?? "";
  }

  /** ピークで打った doc（まだ保存に渡していない）を持つ開いているピーク。onSaved でキャッシュに載せる */
  function registerEditedPeek(
    key: string,
    edited: GraphiumDocument,
    write: () => Promise<void>,
    onSaved: () => void,
  ) {
    let unsaved = true;
    return registerLivePeek(key, {
      hasUnsaved: () => unsaved,
      flush: () => {
        unsaved = false;
        void queuePeekSave(key, edited, async () => {
          await new Promise((r) => setTimeout(r, 20));
          await write();
          onSaved();
        });
      },
    });
  }

  it("ピークに書き出させ、書き終わってからその本文で開く（書き出し前のキャッシュから開かない）", async () => {
    const mock = setupProvider({ "note-1": mockDoc("ノート1"), "note-2": mockDoc("ノート2") });
    const { result } = await renderFileManager();
    // note-1 をキャッシュに載せてから別のノートへ移る（ピークはこのキャッシュから開いている）
    await act(async () => {
      await result.current.handleOpenFile("note-1");
    });
    await act(async () => {
      await result.current.handleOpenFile("note-2");
    });
    const edited = mockDoc("ノート1", { modifiedAt: "2026-09-25T00:00:00Z" });
    edited.pages[0].blocks = [
      { id: "b1", type: "paragraph", content: [{ type: "text", text: "ピークで打った本文" }] },
    ] as GraphiumDocument["pages"][number]["blocks"];
    const unregister = registerEditedPeek(
      "note-1",
      edited,
      () => mock.provider.saveFile("note-1", edited),
      () => result.current.reindexNoteFromDoc("note-1", edited),
    );

    await act(async () => {
      await result.current.handleOpenFile("note-1");
    });

    expect(result.current.activeFileId).toBe("note-1");
    expect(firstText(result.current.activeDoc)).toBe("ピークで打った本文");
    expect(firstText(mock.files.get("note-1")?.doc)).toBe("ピークで打った本文");
    // 裏の読み直し（書き出しの後に始まる）でもキャッシュは戻らない
    await waitFor(() =>
      expect(firstText(result.current.getCachedDoc("note-1"))).toBe("ピークで打った本文"),
    );
    unregister();
  });

  it("書き出しを待つ間に別のノートを開いたら、待っていた方は開かない", async () => {
    const mock = setupProvider({ "note-1": mockDoc("ノート1"), "note-2": mockDoc("ノート2") });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("note-1");
    });
    await act(async () => {
      await result.current.handleOpenFile("note-2");
    });
    const edited = mockDoc("ノート1", { modifiedAt: "2026-09-25T00:00:00Z" });
    const unregister = registerEditedPeek(
      "note-1",
      edited,
      () => mock.provider.saveFile("note-1", edited),
      () => result.current.reindexNoteFromDoc("note-1", edited),
    );

    await act(async () => {
      const waiting = result.current.handleOpenFile("note-1");
      // 書き出しを待っている間に、別のノートを押した
      await result.current.handleOpenFile("note-2");
      await waiting;
    });

    expect(result.current.activeFileId).toBe("note-2");
    expect(result.current.activeDoc?.title).toBe("ノート2");
    unregister();
  });

  it("Wiki も同じ（キーは wiki: 付き）", async () => {
    setupProvider();
    const { result } = await renderFileManager();
    const edited = mockDoc("知見", { modifiedAt: "2026-09-25T00:00:00Z" });
    edited.pages[0].blocks = [
      { id: "b1", type: "paragraph", content: [{ type: "text", text: "ピークで打った知見" }] },
    ] as GraphiumDocument["pages"][number]["blocks"];
    const unregister = registerEditedPeek(
      "wiki:w1",
      edited,
      async () => {},
      () => result.current.reindexNoteFromDoc("wiki:w1", edited),
    );

    await act(async () => {
      await result.current.handleOpenWikiFile("w1");
    });

    expect(result.current.activeFileId).toBe("wiki:w1");
    expect(firstText(result.current.activeDoc)).toBe("ピークで打った知見");
    unregister();
  });
});

// ---------------------------------------------------------------------------
// mention-live: propagateMentionRename は「参照元 R が開いているか」で分ける
//
// R が開いている（registerLivePeek に applyMentionRename を持つ口が登録されている）
// なら、その口を呼んでファイルは直接書き換えない。開いていない・見つからなかった
// ら、書き込み中の保存を待ってから今までどおりファイルを書き換える。
// ---------------------------------------------------------------------------

describe("useFileManager: propagateMentionRename（参照元が開いているかで分ける）", () => {
  /** target を @旧タイトル で参照する参照元ノートの doc */
  function referrerDoc(title: string, targetId: string, oldTitle: string): GraphiumDocument {
    const doc = mockDoc(title);
    doc.pages[0].blocks = [
      {
        id: "mention-block",
        type: "paragraph",
        content: [{ type: "text", text: `@${oldTitle}`, styles: { textColor: "blue" } }],
      },
    ] as GraphiumDocument["pages"][number]["blocks"];
    doc.pages[0].knowledgeLinks = [
      {
        id: `link-${targetId}`,
        sourceBlockId: "mention-block",
        targetBlockId: "",
        type: "reference",
        layer: "knowledge",
        createdBy: "human",
        targetNoteId: targetId,
      },
    ] as GraphiumDocument["pages"][number]["knowledgeLinks"];
    return doc;
  }

  async function renderWithReferrers(seed: Record<string, GraphiumDocument>) {
    const mock = setupProvider(seed);
    const { result } = await renderFileManager();
    // ensureIndex（fullRebuild）が全ファイルを読み込んで outgoingLinks を構築するまで待つ
    await waitFor(() => {
      expect(result.current.noteIndex?.notes.length).toBe(Object.keys(seed).length);
    });
    return { mock, result };
  }

  it("R が開いていて口がある → 口が呼ばれ、R のファイルへの直接の書き込みが起きない", async () => {
    const { mock, result } = await renderWithReferrers({
      target: mockDoc("旧タイトル"),
      "ref-open": referrerDoc("R", "target", "旧タイトル"),
    });
    const apply = vi.fn(() => true);
    const unregister = registerLivePeek("ref-open", { hasUnsaved: () => false, flush: () => {}, applyMentionRename: apply });

    await act(async () => {
      await result.current.propagateMentionRename("target", "旧タイトル", "新タイトル");
    });

    expect(apply).toHaveBeenCalledWith("target", "旧タイトル", "新タイトル", false);
    expect(mock.calls.saveFile).not.toContain("ref-open");
    unregister();
  });

  it("R が開いていない → 今までどおりファイルを書き換える", async () => {
    const { mock, result } = await renderWithReferrers({
      target: mockDoc("旧タイトル"),
      "ref-closed": referrerDoc("R", "target", "旧タイトル"),
    });

    await act(async () => {
      await result.current.propagateMentionRename("target", "旧タイトル", "新タイトル");
    });

    expect(mock.calls.saveFile).toContain("ref-closed");
    const saved = mock.files.get("ref-closed")!.doc;
    expect((saved.pages[0].blocks[0] as any).content[0].text).toBe("@新タイトル");
  });

  it("R が開いていない・書き込み中の保存がある → それを待ってから書き換える", async () => {
    const { mock, result } = await renderWithReferrers({
      target: mockDoc("旧タイトル"),
      "ref-pending": referrerDoc("R", "target", "旧タイトル"),
    });
    let resolveGate!: () => void;
    const gate = new Promise<void>((res) => {
      resolveGate = res;
    });
    let queuedWriteStarted = false;
    void queuePeekSave("ref-pending", mockDoc("書き込み中"), async () => {
      queuedWriteStarted = true;
      await gate;
    });

    let propagateDone = false;
    // act() が返す thenable は素の Promise ではなくチェーンできないため、
    // async 関数で包んで await する（.then() を直接チェーンしない）
    const propagate = (async () => {
      await act(async () => {
        await result.current.propagateMentionRename("target", "旧タイトル", "新タイトル");
      });
      propagateDone = true;
    })();
    await new Promise((r) => setTimeout(r, 0));
    expect(queuedWriteStarted).toBe(true);
    // 列に残っている書き込みが終わるまで、参照元のファイルへは書かない
    expect(propagateDone).toBe(false);
    expect(mock.calls.saveFile).not.toContain("ref-pending");

    resolveGate();
    await propagate;
    expect(propagateDone).toBe(true);
    expect(mock.calls.saveFile).toContain("ref-pending");
  });

  it("口が「直せなかった」（false）を返した → ファイルを書き換える", async () => {
    const { mock, result } = await renderWithReferrers({
      target: mockDoc("旧タイトル"),
      "ref-notfound": referrerDoc("R", "target", "旧タイトル"),
    });
    const apply = vi.fn(() => false);
    const unregister = registerLivePeek("ref-notfound", {
      hasUnsaved: () => false,
      flush: () => {},
      applyMentionRename: apply,
    });

    await act(async () => {
      await result.current.propagateMentionRename("target", "旧タイトル", "新タイトル");
    });

    expect(apply).toHaveBeenCalled();
    expect(mock.calls.saveFile).toContain("ref-notfound");
    unregister();
  });

  it("参照元が複数あり、開いているものと開いていないものが混ざる → それぞれ正しく分かれる", async () => {
    const { mock, result } = await renderWithReferrers({
      target: mockDoc("旧タイトル"),
      "ref-open-2": referrerDoc("R1", "target", "旧タイトル"),
      "ref-closed-2": referrerDoc("R2", "target", "旧タイトル"),
    });
    const apply = vi.fn(() => true);
    const unregister = registerLivePeek("ref-open-2", { hasUnsaved: () => false, flush: () => {}, applyMentionRename: apply });

    await act(async () => {
      await result.current.propagateMentionRename("target", "旧タイトル", "新タイトル");
    });

    expect(apply).toHaveBeenCalled();
    expect(mock.calls.saveFile).not.toContain("ref-open-2");
    expect(mock.calls.saveFile).toContain("ref-closed-2");
    const saved = mock.files.get("ref-closed-2")!.doc;
    expect((saved.pages[0].blocks[0] as any).content[0].text).toBe("@新タイトル");
    unregister();
  });
});

// ---------------------------------------------------------------------------
// 設定「新しいノートを A4 の幅で始める」: 自分で始めるノート（白紙・テンプレート・取り込み）に効く。
// 派生は元の幅に従い、共有の fork は設定を当てない
// ---------------------------------------------------------------------------

describe("useFileManager: 新しいノートを A4 の幅で始める（自分で始めるノート）", () => {
  function setNewNotesOnA4(on: boolean) {
    localStorage.setItem("graphium-settings", JSON.stringify({ newNotesOnA4: on }));
  }

  it("設定が OFF: フォルダ付きの新規ノートの種に paperSize は付かない", async () => {
    setupProvider();
    setNewNotesOnA4(false);
    const { result } = await renderFileManager();

    act(() => result.current.handleNewNote(["実験"]));

    expect(result.current.activeDoc).not.toBeNull();
    expect(result.current.activeDoc?.noteContexts).toEqual(["実験"]);
    expect(result.current.activeDoc?.paperSize).toBeUndefined();
  });

  it("設定が ON: フォルダ付きの新規ノートの種は A4（フォルダも保つ）", async () => {
    setupProvider();
    setNewNotesOnA4(true);
    const { result } = await renderFileManager();

    act(() => result.current.handleNewNote(["実験"]));

    expect(result.current.activeDoc?.paperSize).toBe("a4");
    expect(result.current.activeDoc?.noteContexts).toEqual(["実験"]);
  });

  it("設定が ON でもフォルダ無しの新規ノートは種を作らない（エディタが設定を読んで A4 にする）", async () => {
    setupProvider();
    setNewNotesOnA4(true);
    const { result } = await renderFileManager();

    act(() => result.current.handleNewNote());

    expect(result.current.activeDoc).toBeNull();
  });

  it("@ で作るタイトルだけの白紙ノート: ON なら paperSize: a4、OFF なら付かない", async () => {
    const mock = setupProvider();
    const { result } = await renderFileManager();

    setNewNotesOnA4(true);
    let onId: string | null = null;
    await act(async () => {
      onId = await result.current.handleCreateLinkedNote("白紙 A");
    });
    expect(mock.files.get(onId!)?.doc.paperSize).toBe("a4");

    setNewNotesOnA4(false);
    let offId: string | null = null;
    await act(async () => {
      offId = await result.current.handleCreateLinkedNote("白紙 B");
    });
    expect(mock.files.get(offId!)?.doc.paperSize).toBeUndefined();
  });

  it("テンプレート（PROV）から: ON なら A4、OFF なら標準", async () => {
    setupProvider();
    const { result } = await renderFileManager();

    setNewNotesOnA4(true);
    await act(async () => {
      await result.current.handleNewFromTemplate();
    });
    expect(result.current.activeDoc?.paperSize).toBe("a4");

    setNewNotesOnA4(false);
    await act(async () => {
      await result.current.handleNewFromTemplate();
    });
    expect(result.current.activeDoc?.paperSize).toBeUndefined();
  });

  it("取り込み（handleCreateNoteFromImport）: ON なら A4、OFF なら標準", async () => {
    const mock = setupProvider();
    const { result } = await renderFileManager();

    setNewNotesOnA4(true);
    let onId = "";
    await act(async () => {
      onId = await result.current.handleCreateNoteFromImport(mockDoc("取り込み A"));
    });
    expect(mock.files.get(onId)?.doc.paperSize).toBe("a4");

    setNewNotesOnA4(false);
    let offId = "";
    await act(async () => {
      offId = await result.current.handleCreateNoteFromImport(mockDoc("取り込み B"));
    });
    expect(mock.files.get(offId)?.doc.paperSize).toBeUndefined();
  });

  it("取り込んだ doc が幅を持っていればそれを優先する（幅いっぱいは A4 に上書きしない）", async () => {
    const mock = setupProvider();
    setNewNotesOnA4(true);
    const { result } = await renderFileManager();

    let id = "";
    await act(async () => {
      id = await result.current.handleCreateNoteFromImport(mockDoc("幅いっぱいの雛形", { fullWidth: true }));
    });
    expect(mock.files.get(id)?.doc.fullWidth).toBe(true);
    expect(mock.files.get(id)?.doc.paperSize).toBeUndefined();
  });

  it("共有の fork（widthFromSettings: false）は設定が ON でも変えない", async () => {
    const mock = setupProvider();
    setNewNotesOnA4(true);
    const { result } = await renderFileManager();

    let id = "";
    await act(async () => {
      id = await result.current.handleCreateNoteFromImport(mockDoc("fork"), {
        sources: ["shared:x"],
        widthFromSettings: false,
      });
    });
    expect(mock.files.get(id)?.doc.paperSize).toBeUndefined();
  });

  it("URL・PDF・翻訳のノート（handleCreateNoteFromDocument）: ON なら A4、OFF なら標準", async () => {
    const mock = setupProvider();
    const { result } = await renderFileManager();

    setNewNotesOnA4(true);
    let onId = "";
    await act(async () => {
      onId = await result.current.handleCreateNoteFromDocument(mockDoc("URL から A"));
    });
    expect(mock.files.get(onId)?.doc.paperSize).toBe("a4");

    setNewNotesOnA4(false);
    let offId = "";
    await act(async () => {
      offId = await result.current.handleCreateNoteFromDocument(mockDoc("URL から B"));
    });
    expect(mock.files.get(offId)?.doc.paperSize).toBeUndefined();
  });

  it("派生（ノート全体）は設定に関わらず元のノートの幅に従う", async () => {
    const mock = setupProvider({
      a4src: mockDoc("A4 の元", { paperSize: "a4" }),
      stdsrc: mockDoc("標準の元"),
    });
    const { result } = await renderFileManager();

    // 設定 ON でも標準の元からは標準、OFF でも A4 の元からは A4
    setNewNotesOnA4(true);
    await act(async () => {
      await result.current.handleOpenFile("stdsrc");
    });
    let stdChild: string | null = null;
    await act(async () => {
      stdChild = await result.current.handleDeriveWholeNote();
    });
    expect(mock.files.get(stdChild!)?.doc.paperSize).toBeUndefined();

    setNewNotesOnA4(false);
    await act(async () => {
      await result.current.handleOpenFile("a4src");
    });
    let a4Child: string | null = null;
    await act(async () => {
      a4Child = await result.current.handleDeriveWholeNote();
    });
    expect(mock.files.get(a4Child!)?.doc.paperSize).toBe("a4");
  });

  it("ブロックからの派生は渡された元の幅に従い、設定は見ない", async () => {
    const mock = setupProvider({ src: mockDoc("元") });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("src");
    });

    // 設定 OFF・元が A4 → A4
    setNewNotesOnA4(false);
    await act(async () => {
      await result.current.handleDeriveNote("a4", "b1", { fullWidth: false, paperSize: "a4" });
    });
    // 設定 ON・元が標準 → 標準
    setNewNotesOnA4(true);
    await act(async () => {
      await result.current.handleDeriveNote("std", "b1", { fullWidth: false, paperSize: undefined });
    });
    // 設定 ON・元が幅いっぱい → 幅いっぱい
    await act(async () => {
      await result.current.handleDeriveNote("full", "b1", { fullWidth: true, paperSize: undefined });
    });

    const byTitle = (title: string) =>
      [...mock.files.values()].find((f) => f.doc.title === `↳ ${title}`)?.doc;
    expect(byTitle("a4")?.paperSize).toBe("a4");
    expect(byTitle("std")?.paperSize).toBeUndefined();
    expect(byTitle("std")?.fullWidth).toBeUndefined();
    expect(byTitle("full")?.fullWidth).toBe(true);
    expect(byTitle("full")?.paperSize).toBeUndefined();
  });

  it("AI 派生（handleAiDeriveNote）は渡された doc の幅のまま、設定は当てない", async () => {
    const mock = setupProvider();
    setNewNotesOnA4(true);
    const { result } = await renderFileManager();

    let id = "";
    await act(async () => {
      id = await result.current.handleAiDeriveNote(mockDoc("AI 派生"));
    });
    expect(mock.files.get(id)?.doc.paperSize).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 設定「これまでのノートも A4 にする / A4 のノートをすべて標準に戻す」（bulkChangeBodyWidth）
// 幅の 2 項目だけを provider の読み書きで差し替える。modifiedAt・版の履歴・ノート索引は変えず、
// 開いているノート（メイン・サイドピーク）には新しい幅を知らせる
// ---------------------------------------------------------------------------

describe("useFileManager: これまでのノートの幅をまとめて変える", () => {
  it("対象の件数は、ゴミ箱を除いてアーカイブを含む（読み込む前にノート索引から数える）", async () => {
    setupProvider({ a: mockDoc("a"), b: mockDoc("b"), c: mockDoc("c"), d: mockDoc("d") });
    const { result } = await renderFileManager();
    expect(result.current.countBulkBodyWidthTargets()).toBe(4);

    await act(async () => {
      await result.current.handleDelete("c");
      await result.current.handleArchiveNote("d");
    });
    // ゴミ箱の c を除き、アーカイブの d は含む
    expect(result.current.countBulkBodyWidthTargets()).toBe(3);
  });

  it("A4 にする: 標準だけ書き、幅いっぱい・すでに A4・ゴミ箱は書かない。更新日時・版の履歴・索引は変わらない", async () => {
    const withHistory = (title: string, extra: Partial<GraphiumDocument> = {}) =>
      mockDoc(title, {
        documentProvenance: { revisions: [{ id: "r1" }], activities: [] },
        ...extra,
      } as Partial<GraphiumDocument>);
    const mock = setupProvider({
      std: withHistory("標準"),
      archived: withHistory("アーカイブ"),
      full: withHistory("幅いっぱい", { fullWidth: true }),
      a4: withHistory("すでに A4", { paperSize: "a4" }),
      trashed: withHistory("ゴミ箱"),
    });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleDelete("trashed");
      await result.current.handleArchiveNote("archived");
    });
    mock.calls.saveFile.length = 0;
    const indexBefore = JSON.stringify(
      result.current.rawNoteIndex?.notes.map((n) => [n.noteId, n.modifiedAt]).sort(),
    );
    const before = Object.fromEntries([...mock.files].map(([id, f]) => [id, structuredClone(f.doc)]));

    let r!: Awaited<ReturnType<typeof result.current.bulkChangeBodyWidth>>;
    const progress: string[] = [];
    await act(async () => {
      r = await result.current.bulkChangeBodyWidth("a4", {
        onProgress: (p) => progress.push(`${p.done}/${p.total}`),
      });
    });

    expect(r).toMatchObject({ total: 4, changed: 2, skippedFullWidth: 1, skippedAlready: 1, failed: 0 });
    expect(progress[0]).toBe("0/4");
    expect(progress[progress.length - 1]).toBe("4/4");
    expect(mock.calls.saveFile.sort()).toEqual(["archived", "std"]);
    for (const id of ["std", "archived"]) {
      const after = mock.files.get(id)!.doc;
      expect(after.paperSize).toBe("a4");
      const { paperSize: _p, ...rest } = after as unknown as Record<string, unknown>;
      expect(rest).toEqual(before[id]);
    }
    for (const id of ["full", "a4", "trashed"]) expect(mock.files.get(id)!.doc).toEqual(before[id]);
    // ノート索引は変えない（更新日時が動かない）
    expect(
      JSON.stringify(result.current.rawNoteIndex?.notes.map((n) => [n.noteId, n.modifiedAt]).sort()),
    ).toBe(indexBefore);
    // createFile には落とさない（複製しない）
    expect(mock.calls.createFile).toEqual([]);
  });

  it("読み込み時の整え（loadFile）を通さない: 幅の 2 項目以外は 1 つも変わらない", async () => {
    const old = mockDoc("古い形式", { version: 5 } as Partial<GraphiumDocument>);
    delete (old.pages[0] as { provLinks?: unknown }).provLinks;
    delete (old.pages[0] as { knowledgeLinks?: unknown }).knowledgeLinks;
    const mock = setupProvider({ old });
    // 本物の loadFile は migrateToLatest で version を上げ provLinks などを補う。それを再現する
    const plainLoad = mock.provider.loadFile.bind(mock.provider);
    mock.provider.loadFile = async (id: string) => {
      const d = (await plainLoad(id)) as GraphiumDocument & { pages: Array<Record<string, unknown>> };
      d.version = 6;
      d.pages[0].provLinks = [];
      d.pages[0].knowledgeLinks = [];
      return d;
    };
    const { result } = await renderFileManager();
    const before = structuredClone(mock.files.get("old")!.doc);
    await act(async () => {
      await result.current.bulkChangeBodyWidth("a4");
    });
    const { paperSize, ...rest } = mock.files.get("old")!.doc as unknown as Record<string, unknown>;
    expect(paperSize).toBe("a4");
    expect(rest).toEqual(before);
  });

  it("標準に戻す: A4 のノートの paperSize だけを外す", async () => {
    const mock = setupProvider({
      a4: mockDoc("A4", { paperSize: "a4" }),
      std: mockDoc("標準"),
      full: mockDoc("幅いっぱい", { fullWidth: true }),
    });
    const { result } = await renderFileManager();
    mock.calls.saveFile.length = 0;

    let r!: Awaited<ReturnType<typeof result.current.bulkChangeBodyWidth>>;
    await act(async () => {
      r = await result.current.bulkChangeBodyWidth("standard");
    });

    expect(r).toMatchObject({ changed: 1, skippedOther: 2 });
    expect(mock.calls.saveFile).toEqual(["a4"]);
    expect(mock.files.get("a4")!.doc.paperSize).toBeUndefined();
    expect(mock.files.get("a4")!.doc.modifiedAt).toBe("2026-01-02T00:00:00Z");
    expect(mock.files.get("full")!.doc.fullWidth).toBe(true);
  });

  it("開いているノート: doc キャッシュ・activeDoc を新しい幅へ合わせ、開いているエディタ（メイン・サイドピーク）に知らせる", async () => {
    const mock = setupProvider({ open: mockDoc("開いている"), other: mockDoc("別") });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("open");
    });
    await waitFor(() => expect(result.current.activeFileId).toBe("open"));
    const received: Array<{ paperSize: unknown; fullWidth: boolean; title: string }> = [];
    const unregister = registerLivePeek("open", {
      hasUnsaved: () => false,
      flush: () => {},
      applyBodyWidth: (w, d) => received.push({ paperSize: w.paperSize, fullWidth: w.fullWidth, title: d.title }),
    });
    const unregisterOther = registerLivePeek("not-open", {
      hasUnsaved: () => false,
      flush: () => {},
      applyBodyWidth: () => received.push({ paperSize: "?", fullWidth: false, title: "wrong" }),
    });

    await act(async () => {
      await result.current.bulkChangeBodyWidth("a4");
    });

    expect(received).toEqual([{ paperSize: "a4", fullWidth: false, title: "開いている" }]);
    expect(result.current.activeDoc?.paperSize).toBe("a4");
    expect(result.current.getCachedDoc("open")?.paperSize).toBe("a4");
    expect(mock.files.get("open")!.doc.paperSize).toBe("a4");
    unregister();
    unregisterOther();
  });

  it("1 件の書き込み失敗で止めず、失敗を数える。止めればそこまで", async () => {
    const mock = setupProvider({ a: mockDoc("a"), b: mockDoc("b") });
    const { result } = await renderFileManager();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mock.flags.failSaveFile = true;

    let r!: Awaited<ReturnType<typeof result.current.bulkChangeBodyWidth>>;
    await act(async () => {
      r = await result.current.bulkChangeBodyWidth("a4");
    });
    expect(r).toMatchObject({ changed: 0, failed: 2 });

    mock.flags.failSaveFile = false;
    const controller = new AbortController();
    controller.abort();
    await act(async () => {
      r = await result.current.bulkChangeBodyWidth("a4", { signal: controller.signal });
    });
    expect(r).toMatchObject({ changed: 0, aborted: true });
  });
});

// ---------------------------------------------------------------------------
// 関所: 完全削除は、新しい版の親・子を書き換えず飛ばして、削除そのものは進める
// ---------------------------------------------------------------------------

describe("useFileManager: 完全削除と、新しい版の親・子（関所）", () => {
  const link = (id: string) => ({ targetNoteId: id, type: "derived" }) as unknown as NonNullable<GraphiumDocument["noteLinks"]>[number];

  async function setup(parentVersion: number, childVersion: number) {
    const mock = setupProvider({
      parent: mockDoc("親", { version: parentVersion as GraphiumDocument["version"], noteLinks: [link("child")] }),
      child: mockDoc("子", { version: childVersion as GraphiumDocument["version"], derivedFromNoteId: "parent", noteLinks: [link("grand")] }),
      grand: mockDoc("孫", { version: 6, derivedFromNoteId: "child" }),
    });
    const { result } = await renderFileManager();
    return { mock, result };
  }

  it("対照: 版 6 の親は、リンクを外して書き直す", async () => {
    const { mock, result } = await setup(6, 6);
    await act(async () => {
      await result.current.handlePermanentDelete("child");
    });
    expect(mock.calls.saveFile).toContain("parent");
    expect(mock.calls.saveFile).toContain("grand");
  });

  it("新しい版の親・子は書き換えず、削除は進む", async () => {
    const NEWER = (MAX_DOCUMENT_VERSION + 1) as number;
    const { mock, result } = await setup(NEWER, 6);
    await act(async () => {
      await result.current.handlePermanentDelete("child");
    });
    expect(mock.calls.saveFile).not.toContain("parent");
    expect(mock.files.has("child")).toBe(false);
  });

  it("まとめて消すとき、1 件失敗しても残りは消し、失敗は呼び出し元に伝える", async () => {
    const mock = setupProvider({ a: mockDoc("A"), b: mockDoc("B"), c: mockDoc("C") });
    const { result } = await renderFileManager();
    const original = mock.provider.deleteFile;
    mock.provider.deleteFile = async (id: string) => {
      if (id === "b") throw new Error("保存先に届かない");
      return original.call(mock.provider, id);
    };
    let failure: unknown = null;
    await act(async () => {
      await result.current.handlePermanentDeleteMany(["a", "b", "c"]).catch((err: unknown) => { failure = err; });
    });
    expect(failure).toBeInstanceOf(Error);
    expect([...mock.files.keys()]).toEqual(["b"]);
  });

  it("新しい版の子（派生先）は書き換えず、削除は進む", async () => {
    const NEWER = (MAX_DOCUMENT_VERSION + 1) as number;
    const mock = setupProvider({
      base: mockDoc("元", { version: 6, noteLinks: [link("kid")] }),
      kid: mockDoc("派生先", { version: NEWER as GraphiumDocument["version"], derivedFromNoteId: "base" }),
    });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handlePermanentDelete("base");
    });
    expect(mock.calls.saveFile).not.toContain("kid");
    expect(mock.files.has("base")).toBe(false);
  });
});

describe("useFileManager: 新しい版のノートからは派生しない（関所）", () => {
  const NEWER = (MAX_DOCUMENT_VERSION + 1) as GraphiumDocument["version"];

  it("ノート全体の派生・ブロックからの派生は、作る前に止めて知らせる。対照: 版 6 は作る", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const mock = setupProvider({ newer: mockDoc("新しい", { version: NEWER }), old: mockDoc("古い", { version: 6 }) });
    const { result } = await renderFileManager();

    await act(async () => {
      await result.current.handleOpenFile("newer");
    });
    await waitFor(() => expect(result.current.activeFileId).toBe("newer"));
    await act(async () => {
      await result.current.handleDeriveWholeNote("派生");
    });
    await act(async () => {
      await result.current.handleDeriveNote("ブロック派生", "b1");
    });
    expect(mock.calls.createFile).toEqual([]);
    expect(alertSpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      await result.current.handleOpenFile("old");
    });
    await waitFor(() => expect(result.current.activeFileId).toBe("old"));
    await act(async () => {
      await result.current.handleDeriveWholeNote("派生");
    });
    expect(mock.calls.createFile.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// フォルダの変更は、横に開いているノートにも知らせる（知らせないと、次の保存が元のフォルダに戻す）
// ---------------------------------------------------------------------------

describe("useFileManager: フォルダの変更を、横に開いているノートに知らせる", () => {
  it("付け外し・改名・削除のどれでも、新しいフォルダの入った doc が届く", async () => {
    setupProvider({ n1: mockDoc("N", { noteContexts: ["焼成"] }) });
    const { result } = await renderFileManager();
    const got: (string[] | undefined)[] = [];
    const unregister = registerLivePeek("n1", {
      hasUnsaved: () => false,
      flush: () => {},
      applyNoteContexts: (doc) => got.push(doc.noteContexts),
    });
    try {
      await waitFor(() => expect(result.current.noteIndex?.notes.length).toBe(1));
      await act(async () => {
        await result.current.updateNoteContexts("n1", ["焼成", "試作"]);
      });
      await act(async () => {
        await result.current.renameNoteContextEverywhere("焼成", "焼き上げ");
      });
      await act(async () => {
        await result.current.deleteNoteContextEverywhere("試作");
      });
    } finally {
      unregister();
    }
    expect(got).toEqual([["焼成", "試作"], ["焼き上げ", "試作"], ["焼き上げ"]]);
  });
});

// ---------------------------------------------------------------------------
// ブロックからの派生は、元のノートを保存しきってから作る。保存前の新しいノートには id が無く、
// 待たずに作ると派生の線が両側とも付かない
// ---------------------------------------------------------------------------

describe("useFileManager: ブロックからの派生は元のノートを保存してから作る", () => {
  const targetOf = (key: string | null, session: number): EditorSaveTarget => ({
    key,
    kind: "note",
    session,
    provider: getActiveProvider(),
  });

  it("まだ保存していない新しいノートからでも、元と先の両方に線が付く", async () => {
    const mock = setupProvider();
    const { result } = await renderFileManager();
    await act(async () => {
      result.current.handleNewNote();
    });
    const target = targetOf(null, result.current.editorKey);
    await act(async () => {
      await result.current.handleDeriveNote("派生", "b1", undefined, {
        target,
        save: () => result.current.saveEditorDoc(target, mockDoc("書きかけの元")),
      });
    });

    const [sourceId, source] = [...mock.files].find(([, f]) => f.doc.title === "書きかけの元")!;
    const [derivedId, derived] = [...mock.files].find(([, f]) => f.doc.title === "↳ 派生")!;
    expect(derived.doc.derivedFromNoteId).toBe(sourceId);
    expect(source.doc.noteLinks).toEqual([{ targetNoteId: derivedId, sourceBlockId: "b1", type: "derived_from" }]);
  });

  it("元を保存できなければ派生を作らず、伝える", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const mock = setupProvider();
    const { result } = await renderFileManager();
    await act(async () => {
      result.current.handleNewNote();
    });
    const target = targetOf(null, result.current.editorKey);
    await act(async () => {
      await result.current.handleDeriveNote("派生", "b1", undefined, { target, save: async () => false });
    });
    expect(mock.calls.createFile).toEqual([]);
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  it("保存の失敗を保存側が知らせたときは、重ねて出さない", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const mock = setupProvider();
    mock.provider.createFile = async () => {
      throw new Error("offline");
    };
    const { result } = await renderFileManager();
    await act(async () => {
      result.current.handleNewNote();
    });
    const target = targetOf(null, result.current.editorKey);
    await act(async () => {
      await result.current.handleDeriveNote("派生", "b1", undefined, {
        target,
        save: () => result.current.saveEditorDoc(target, mockDoc("元")),
      });
    });
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  async function openSource(mock: ReturnType<typeof setupProvider>) {
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("note-a");
    });
    await waitFor(() => expect(result.current.activeFileId).toBe("note-a"));
    const derive = async () => {
      await act(async () => {
        await result.current.handleDeriveNote("派生", "b1", undefined, {
          target: targetOf("note-a", result.current.editorKey),
          save: async () => true,
        });
      });
    };
    return { mock, result, derive };
  }

  it("元を読めなければ、作らずに伝える", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { mock, derive } = await openSource(setupProvider({ "note-a": mockDoc("A") }));
    mock.provider.loadFile = async () => {
      throw new Error("offline");
    };
    await derive();
    expect(mock.calls.createFile).toEqual([]);
    expect(alertSpy.mock.calls).toEqual([[tStatic("editor.deriveFailed")]]);
  });

  it("作ったノートは開かず、id を返す。フォルダを引き継ぎ、計画の表には足さない", async () => {
    const mock = setupProvider({ "note-a": mockDoc("A", { noteContexts: ["合成"] }) });
    const { result } = await openSource(mock);
    let made: Awaited<ReturnType<typeof result.current.handleDeriveNote>> = null;
    await act(async () => {
      made = await result.current.handleDeriveNote("派生", "b1", undefined, {
        target: targetOf("note-a", result.current.editorKey),
        save: async () => true,
      });
    });
    expect(result.current.activeFileId).toBe("note-a");
    expect(made!.title).toBe("↳ 派生");
    expect(mock.files.get(made!.newId)?.doc.noteContexts).toEqual(["合成"]);
    expect(result.current.files.map((f) => f.id)).toContain(made!.newId);
  });

  it("作ったばかりのノートは取り消せる。書き足してあれば取り消さない", async () => {
    const mock = setupProvider({ "note-a": mockDoc("A") });
    const { result } = await openSource(mock);
    const derive = async (title: string) => {
      let made: Awaited<ReturnType<typeof result.current.handleDeriveNote>> = null;
      await act(async () => {
        made = await result.current.handleDeriveNote(title, "b1");
      });
      return made!;
    };
    const undo = async (note: { newId: string; title: string }) => {
      let answer = "";
      await act(async () => {
        answer = await result.current.handleUndoNewNote(note);
      });
      return answer;
    };
    // 一覧に見えている（ゴミ箱に無い）か
    const listed = (id: string) => result.current.noteIndex!.notes.some((n) => n.noteId === id);

    const blank = await derive("空");
    // 開いただけのエディタが保存した、空の段落 1 つは「書いていない」に数える
    mock.files.get(blank.newId)!.doc.pages[0].blocks = [{ id: "p", type: "paragraph", content: [], children: [] }] as any;
    expect(await undo(blank)).toBe("done");
    expect(listed(blank.newId)).toBe(false);

    const written = await derive("書いた");
    mock.files.get(written.newId)!.doc.pages[0].blocks = [
      { id: "p", type: "paragraph", content: [{ type: "text", text: "x", styles: {} }], children: [] },
    ] as any;
    expect(await undo(written)).toBe("edited");
    expect(listed(written.newId)).toBe(true);

    const renamed = await derive("改題");
    mock.files.get(renamed.newId)!.doc.title = "別の題";
    expect(await undo(renamed)).toBe("edited");
    expect(listed(renamed.newId)).toBe(true);
  });

  it("作った後で元に線を書けなければ、一覧に載せて伝える", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { mock, result, derive } = await openSource(setupProvider({ "note-a": mockDoc("A") }));
    mock.flags.failSaveFile = true;
    await derive();
    expect(result.current.activeFileId).toBe("note-a");
    expect(result.current.files.map((f) => f.name)).toContain("↳ 派生.graphium.json");
    expect(alertSpy.mock.calls).toEqual([[tStatic("editor.deriveUnlinked")]]);
  });

  it("ナレッジのページからは作らない", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const mock = setupProvider();
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleDeriveNote("派生", "b1", undefined, {
        target: targetOf("wiki:w1", result.current.editorKey),
        save: async () => true,
      });
    });
    expect(mock.calls.createFile).toEqual([]);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("保存を待つあいだに別のノートへ移っても、線は元のノートに付き、移った先は差し替えない", async () => {
    const mock = setupProvider({ "note-a": mockDoc("A"), "note-b": mockDoc("B") });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("note-a");
    });
    await waitFor(() => expect(result.current.activeFileId).toBe("note-a"));
    const target = targetOf("note-a", result.current.editorKey);
    await act(async () => {
      await result.current.handleDeriveNote("派生", "b1", undefined, {
        target,
        save: async () => {
          await result.current.handleOpenFile("note-b");
          return true;
        },
      });
    });
    expect(mock.files.get("note-a")?.doc.noteLinks).toHaveLength(1);
    expect(mock.files.get("note-b")?.doc.noteLinks).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// ノート全体の複製。打った直後の内容は、まだ保存先に無い。書き切ってから写す
// ---------------------------------------------------------------------------

describe("useFileManager: ノート全体の複製は元のノートを保存してから作る", () => {
  const temp = (value: string) => {
    const doc = mockDoc("試作");
    doc.pages[0].blocks = [{ id: "b1", type: "paragraph", content: [{ type: "text", text: value }] }] as any;
    return doc;
  };
  const textOf = (mock: ReturnType<typeof setupProvider>, id: string) =>
    (mock.files.get(id)!.doc.pages[0].blocks[0] as any).content[0].text as string;

  async function openSource(seed: Record<string, GraphiumDocument> = { src: temp("900℃") }) {
    const mock = setupProvider(seed);
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("src");
    });
    const target: EditorSaveTarget = {
      key: "src",
      kind: "note",
      session: result.current.editorKey,
      provider: getActiveProvider(),
    };
    return { mock, result, target };
  }

  it("保存の順番待ちがあっても、元と写しの両方に直前の入力が入り、互いにつながる", async () => {
    const { mock, result, target } = await openSource();
    const written = vi.fn();
    let copy: string | null = null;
    await act(async () => {
      copy = await result.current.handleDeriveWholeNote(undefined, {
        target,
        save: () => result.current.saveEditorDoc(target, temp("920℃")),
        onSourceWritten: written,
      });
    });
    expect([textOf(mock, "src"), textOf(mock, copy!)]).toEqual(["920℃", "920℃"]);
    expect(mock.files.get(copy!)!.doc.derivedFromNoteId).toBe("src");
    const source = mock.files.get("src")!.doc;
    expect(source.noteLinks).toEqual([{ targetNoteId: copy, sourceBlockId: "", type: "derived_from" }]);
    expect(written.mock.calls).toEqual([[{ link: source.noteLinks![0], documentProvenance: source.documentProvenance }]]);
    expect(result.current.activeFileId).toBe(copy);
  });

  it("元を保存できなければ写しを作らず、1 回だけ伝える", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { mock, result, target } = await openSource();
    mock.flags.failSaveFile = true;
    let copy: string | null = "未実行";
    await act(async () => {
      copy = await result.current.handleDeriveWholeNote(undefined, {
        target,
        save: () => result.current.saveEditorDoc(target, temp("920℃")),
      });
    });
    expect(copy).toBeNull();
    expect(mock.calls.createFile).toEqual([]);
    expect(textOf(mock, "src")).toBe("900℃");
    expect(result.current.activeFileId).toBe("src");
    expect(result.current.deriving).toBe(false);
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  it("保存を待つあいだに別のノートへ移ったら、元のノートを写し、移った先は奪わない", async () => {
    const { mock, result, target } = await openSource({ src: temp("900℃"), other: temp("別") });
    let copy: string | null = null;
    await act(async () => {
      copy = await result.current.handleDeriveWholeNote(undefined, {
        target,
        save: async () => {
          const saved = await result.current.saveEditorDoc(target, temp("920℃"));
          await result.current.handleOpenFile("other");
          return saved;
        },
      });
    });
    expect(textOf(mock, copy!)).toBe("920℃");
    expect(mock.files.get(copy!)!.doc.derivedFromNoteId).toBe("src");
    expect(mock.files.get("other")!.doc.noteLinks).toBeUndefined();
    expect(result.current.activeFileId).toBe("other");
  });

  // ステップの一覧へ移った直後など、閉じたエディタの書き出しがまだ終わっていないとき
  for (const [name, duplicate] of [
    ["横のパネル", "handleDuplicateNote"],
    ["ステップの一覧", "handleForkProcess"],
  ] as const) {
    it(`${name}からの複製は、閉じたエディタの書き出しを待つ`, async () => {
      const { mock, result, target } = await openSource();
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const draft = temp("920℃");
      const flushed = queuePeekSave("src", draft, async () => {
        await held;
        await result.current.saveEditorDoc(target, draft, { unmounting: true });
      });
      let copy: string | null = null;
      await act(async () => {
        const making = result.current[duplicate]("src");
        await Promise.resolve();
        expect(mock.calls.createFile).toEqual([]);
        release();
        copy = await making;
        await flushed;
      });
      expect([textOf(mock, "src"), textOf(mock, copy!)]).toEqual(["920℃", "920℃"]);
      expect(mock.files.get("src")!.doc.noteLinks).toHaveLength(1);
    });
  }

  it("写しが使う画像は、写しを保存し直さなくても使用先に載る", async () => {
    const mock = setupProvider({ src: mockDoc("試作") });
    let { result, unmount } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());
    await act(async () => {
      await result.current.handleOpenFile("src");
    });
    let image!: { url: string; fileId: string };
    await act(async () => {
      image = (await result.current.handleUploadAsset(new File([new Uint8Array([1])], "dummy.png", { type: "image/png" })))!;
    });
    const withImage = mockDoc("試作");
    withImage.pages[0].blocks.push({ id: "image1", type: "image", props: { url: image.url, name: "dummy.png" } } as any);
    await act(async () => {
      await result.current.handleSave(withImage);
    });
    // 画面の件数と同じ数え方（ゴミ箱のノートは数えない）
    const usedBy = () =>
      (noteRefsByAsset(null, result.current.mediaIndex?.media, result.current.noteIndex).get(image.fileId) ?? [])
        .map((ref) => ref.noteId)
        .sort();
    await waitFor(() => expect(usedBy()).toEqual(["src"]));

    let copy = "";
    await act(async () => {
      copy = (await result.current.handleDeriveWholeNote())!;
    });
    expect(JSON.stringify(mock.files.get(copy)!.doc.pages[0].blocks)).toContain(image.url);
    await waitFor(() => expect(usedBy()).toEqual([copy, "src"].sort()));

    // 開き直しても残る（写しは 1 度も保存し直していない）
    unmount();
    clearMediaIndexCache();
    ({ result, unmount } = await renderFileManager());
    await waitFor(() => expect(usedBy()).toEqual([copy, "src"].sort()));

    await act(async () => {
      await result.current.handleOpenFile(copy);
      await result.current.handleDelete("src");
    });
    expect(usedBy()).toEqual([copy]);
    await act(async () => {
      await result.current.handleSave({ ...structuredClone(mock.files.get(copy)!.doc), title: "試作2" });
    });
    await waitFor(() => expect(result.current.mediaIndex?.media[0].usedIn.find((u) => u.noteId === copy)?.noteTitle).toBe("試作2"));
    expect(usedBy()).toEqual([copy]);
    unmount();
  });

  it.each(["前の版から複製した", "AI の回答から作った"] as const)("%sノートも、作った直後から画像の使用先に載る", async (kind) => {
    const mock = setupProvider({ src: mockDoc("試作") });
    const { result, unmount } = await renderFileManager();
    await waitFor(() => expect(result.current.mediaIndex).not.toBeNull());
    await act(async () => {
      await result.current.handleOpenFile("src");
    });
    const upload = async (name: string, byte: number) => {
      let image!: { url: string; fileId: string };
      await act(async () => {
        image = (await result.current.handleUploadAsset(new File([new Uint8Array([byte])], name, { type: "image/png" })))!;
      });
      const doc = mockDoc(name);
      doc.pages[0].blocks.push({ id: `block-${byte}`, type: "image", props: { url: image.url, name } } as any);
      return { doc, fileId: image.fileId };
    };
    const old = await upload("前の版の画像.png", 1);
    mock.appData.set("snapshot:v1", structuredClone(old.doc));
    // いまの本文は別の画像を使っている。使われている素材が 1 つでもあると、全件の読み直しは走らない
    const current = await upload("いまの画像.png", 2);
    await act(async () => {
      await result.current.handleSave(current.doc);
    });
    const usedBy = (fileId: string) =>
      result.current.mediaIndex?.media.find((m) => m.fileId === fileId)?.usedIn.map((u) => u.noteId);
    await waitFor(() => expect(usedBy(current.fileId)).toEqual(["src"]));
    await act(async () => {
      if (kind === "前の版から複製した") await result.current.handleDeriveFromSnapshot("v1");
      else await result.current.handleAiDeriveNote({ ...old.doc, derivedFromNoteId: "src" });
    });
    const made = [...mock.files.keys()].find((id) => id !== "src")!;
    await waitFor(() => expect(usedBy(old.fileId)).toEqual([made]));
    unmount();
  });
});

// ---------------------------------------------------------------------------
// 「参照しない」のノートの写し。印はノートの id に付くので、写しにも付けないと、
// 外したはずの本文が、複製した先から AI に渡る
// ---------------------------------------------------------------------------

describe("useFileManager: 「参照しない」のノートの写しにも印を付ける", () => {
  const EXCLUDED_FOLDER = "過去の記録";

  function setupMarked(seed: Record<string, GraphiumDocument>, marks: Partial<TrustFile>) {
    const mock = setupProvider(seed);
    // 印の読み込みと索引はモジュールに覚えられるので、前の試験の分を捨てる
    __setTrustFileForTest(null);
    __resetAiGateForTest();
    mock.appData.set(TRUST_APP_DATA_KEY, { version: 1, folders: {}, notes: {}, media: {}, ...marks });
    const writes: string[] = [];
    const flags = { failReadTrust: false, failWriteTrust: false };
    const { readAppData, writeAppData } = mock.provider;
    Object.assign(mock.provider, {
      async readAppData(key: string) {
        if (key === TRUST_APP_DATA_KEY && flags.failReadTrust) throw new Error("trust read failure");
        return readAppData!.call(mock.provider, key);
      },
      async writeAppData(key: string, data: unknown) {
        if (key === TRUST_APP_DATA_KEY) {
          if (flags.failWriteTrust) throw new Error("trust write failure");
          writes.push(key);
        }
        return writeAppData!.call(mock.provider, key, data);
      },
    });
    const marksNow = () => (mock.appData.get(TRUST_APP_DATA_KEY) as TrustFile).notes;
    return { mock, flags, writes, marksNow };
  }

  async function openAndDuplicate(id: string) {
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile(id);
    });
    let copyId: string | null = null;
    await act(async () => {
      copyId = await result.current.handleDeriveWholeNote();
    });
    return { result, copyId: copyId as string | null };
  }

  it("ノートの複製: 自分の印でも、フォルダの印でも、写しは「参照しない」で始まる", async () => {
    const own = setupMarked({ src: mockDoc("外したノート") }, { notes: { src: "excluded" } });
    const first = await openAndDuplicate("src");
    expect(own.marksNow()).toEqual({ src: "excluded", [first.copyId!]: "excluded" });

    // 写しは同じフォルダに入るが、フォルダを移しても外れたままになるよう、写し自身にも印を付ける
    const inFolder = setupMarked(
      { src: mockDoc("フォルダの中のノート", { noteContexts: [EXCLUDED_FOLDER] }) },
      { folders: { [EXCLUDED_FOLDER]: "excluded" } },
    );
    const second = await openAndDuplicate("src");
    expect(inFolder.mock.files.get(second.copyId!)?.doc.noteContexts).toEqual([EXCLUDED_FOLDER]);
    expect(inFolder.marksNow()).toEqual({ [second.copyId!]: "excluded" });
  });

  it("印の無いノート・「信頼できる」のノートの写しには、何も付けない", async () => {
    const { marksNow, writes } = setupMarked(
      { src: mockDoc("信頼できるノート") },
      { folders: { [EXCLUDED_FOLDER]: "excluded" }, notes: { src: "trusted" } },
    );
    const { copyId } = await openAndDuplicate("src");
    expect(copyId).not.toBeNull();
    expect(marksNow()).toEqual({ src: "trusted" });
    expect(writes).toEqual([]);
  });

  it("印を付けられなければ、写しを残さずに知らせる。元のノートも変えない", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const { mock, flags } = setupMarked({ src: mockDoc("外したノート") }, { notes: { src: "excluded" } });
    flags.failWriteTrust = true;
    const { result, copyId } = await openAndDuplicate("src");
    expect(copyId).toBeNull();
    expect([...mock.files.keys()]).toEqual(["src"]);
    expect(mock.files.get("src")?.doc.noteLinks).toBeUndefined();
    expect(result.current.activeFileId).toBe("src");
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  it("印を読めなければ、写しを作らずに知らせる", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const { mock, flags } = setupMarked({ src: mockDoc("ノート") }, {});
    flags.failReadTrust = true;
    const { copyId } = await openAndDuplicate("src");
    expect(copyId).toBeNull();
    expect(mock.calls.createFile).toEqual([]);
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  /** 開いているノートの会話の回答から、新しいノートを作る（引用・質問・回答が本文に入る） */
  function answerNote(sourceNoteId: string) {
    return mockDoc("🤖 回答", { derivedFromNoteId: sourceNoteId, derivedFromBlockId: "b1" });
  }

  it("会話の回答から作ったノート: 元のノートが外れていれば（フォルダの印でも）、「参照しない」で始まる", async () => {
    const { mock, marksNow } = setupMarked(
      {
        own: mockDoc("外したノート"),
        inFolder: mockDoc("フォルダの中のノート", { noteContexts: [EXCLUDED_FOLDER] }),
        free: mockDoc("ふつうのノート"),
      },
      { folders: { [EXCLUDED_FOLDER]: "excluded" }, notes: { own: "excluded" } },
    );
    setAiGateIndexes({
      notes: [{ noteId: "own" }, { noteId: "inFolder", noteContexts: [EXCLUDED_FOLDER] }, { noteId: "free" }],
      media: [],
      memos: [],
    });
    const { result } = await renderFileManager();
    const made: Record<string, string> = {};
    for (const id of ["own", "inFolder", "free"]) {
      await act(async () => {
        await result.current.handleOpenFile(id);
      });
      await act(async () => {
        made[id] = await result.current.handleAiDeriveNote(answerNote(id));
      });
      expect(mock.files.get(id)?.doc.noteLinks).toHaveLength(1);
    }
    expect(marksNow()).toEqual({ own: "excluded", [made.own]: "excluded", [made.inFolder]: "excluded" });
  });

  it("会話の回答から作ったノート: 印を付けられない・読めないなら、残さずに知らせる。元のノートも変えない", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const { mock, flags } = setupMarked({ src: mockDoc("外したノート") }, { notes: { src: "excluded" } });
    setAiGateIndexes({ notes: [{ noteId: "src" }], media: [], memos: [] });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("src");
    });

    flags.failWriteTrust = true;
    await act(async () => {
      await expect(result.current.handleAiDeriveNote(answerNote("src"))).rejects.toThrow("trust write failure");
    });
    expect(mock.calls.createFile).toHaveLength(1);

    flags.failReadTrust = true;
    __setTrustFileForTest(null);
    await act(async () => {
      await expect(result.current.handleAiDeriveNote(answerNote("src"))).rejects.toThrow("trust read failure");
    });
    expect(mock.calls.createFile).toHaveLength(1);

    expect([...mock.files.keys()]).toEqual(["src"]);
    expect(mock.files.get("src")?.doc.noteLinks).toBeUndefined();
    expect(alertSpy).toHaveBeenCalledTimes(2);
  });

  it("会話の回答から作ったノート: 元のノートを保存できなければ、残さずに知らせる（やり直しても 2 つにならない）", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const { mock } = setupMarked({ src: mockDoc("元のノート") }, {});
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("src");
    });

    mock.flags.failSaveFile = true;
    await act(async () => {
      await expect(result.current.handleAiDeriveNote(answerNote("src"))).rejects.toThrow("save failure");
    });
    expect(mock.calls.createFile).toHaveLength(1);
    expect([...mock.files.keys()]).toEqual(["src"]);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][0]).toContain("save failure");

    mock.flags.failSaveFile = false;
    let made = "";
    await act(async () => {
      made = await result.current.handleAiDeriveNote(answerNote("src"));
    });
    expect([...mock.files.keys()].sort()).toEqual(["src", made].sort());
    expect(mock.files.get("src")?.doc.noteLinks).toHaveLength(1);
  });

  it("前の版からの複製は、版の控えではなく、いまのノートのフォルダに置く", async () => {
    const { mock } = setupMarked({ src: { ...mockDoc("いまの内容"), noteContexts: ["いまのフォルダ"] } }, {});
    mock.appData.set("snapshot:v1", { ...mockDoc("前の内容"), noteContexts: ["前のフォルダ"] });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("src");
    });
    await act(async () => {
      await result.current.handleDeriveFromSnapshot("v1");
    });
    const copyId = [...mock.files.keys()].find((id) => id !== "src")!;
    expect(mock.files.get(copyId)?.doc.noteContexts).toEqual(["いまのフォルダ"]);
  });

  it("前の版からの複製も、同じように付ける・残さない", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const { mock, flags, marksNow } = setupMarked({ src: mockDoc("いまの内容") }, { notes: { src: "excluded" } });
    mock.appData.set("snapshot:v1", mockDoc("前の内容"));
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("src");
    });

    flags.failWriteTrust = true;
    await act(async () => {
      await result.current.handleDeriveFromSnapshot("v1");
    });
    expect([...mock.files.keys()]).toEqual(["src"]);
    expect(alertSpy).toHaveBeenCalledTimes(1);

    flags.failWriteTrust = false;
    await act(async () => {
      await result.current.handleDeriveFromSnapshot("v1");
    });
    const copyId = [...mock.files.keys()].find((id) => id !== "src")!;
    expect(mock.files.get(copyId)?.doc.title).toBe("↳ 前の内容");
    expect(marksNow()).toEqual({ src: "excluded", [copyId]: "excluded" });
  });

  it("前の版からの複製は、元のノートの書きかけを書き切ってから線を足す（打った分も線も残る）", async () => {
    const { mock } = setupMarked({ src: mockDoc("いまの内容") }, {});
    mock.appData.set("snapshot:v1", mockDoc("前の内容"));
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("src");
    });
    let unsaved = true;
    const typed = mockDoc("打った直後の題");
    const unregister = registerLivePeek("src", {
      hasUnsaved: () => unsaved,
      flush: () => {
        unsaved = false;
        void queuePeekSave("src", typed, () => mock.provider.saveFile("src", typed));
      },
    });
    try {
      await act(async () => {
        await result.current.handleDeriveFromSnapshot("v1");
      });
    } finally {
      unregister();
    }
    const source = mock.files.get("src")!.doc;
    expect(source.title).toBe("打った直後の題");
    expect(source.noteLinks).toHaveLength(1);
  });

  it("前の版からの複製: 元のノートを保存できなければ、写しを残さずに知らせる（やり直しても 1 つ）", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const { mock } = setupMarked({ src: mockDoc("いまの内容") }, {});
    mock.appData.set("snapshot:v1", mockDoc("前の内容"));
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleOpenFile("src");
    });

    mock.flags.failSaveFile = true;
    await act(async () => {
      await result.current.handleDeriveFromSnapshot("v1");
    });
    expect(mock.calls.createFile).toHaveLength(1);
    expect([...mock.files.keys()]).toEqual(["src"]);
    expect(alertSpy).toHaveBeenCalledTimes(1);

    mock.flags.failSaveFile = false;
    await act(async () => {
      await result.current.handleDeriveFromSnapshot("v1");
    });
    expect([...mock.files.keys()]).toHaveLength(2);
    expect(mock.files.get("src")?.doc.noteLinks).toHaveLength(1);
    expect(alertSpy).toHaveBeenCalledTimes(1);
  });

  it("共有の写しから作るとき: 印を付けて始める指定が、ノートにもナレッジのページにも効く", async () => {
    const { mock, flags, marksNow } = setupMarked({}, {});
    const wiki = new Map<string, GraphiumDocument>();
    Object.assign(mock.provider, {
      listWikiFiles: async () => [],
      createWikiFile: async (_title: string, doc: GraphiumDocument) => {
        const id = `wiki-${wiki.size + 1}`;
        wiki.set(id, doc);
        return id;
      },
      deleteWikiFile: async (id: string) => void wiki.delete(id),
    });
    const { result } = await renderFileManager();

    let noteId = "";
    let pageId = "";
    await act(async () => {
      noteId = await result.current.handleCreateNoteFromImport(mockDoc("写し"), { excludeFromAi: true });
      pageId = await result.current.handleCreateWikiFile(mockDoc("ページの写し"), { excludeFromAi: true });
      await result.current.handleCreateNoteFromImport(mockDoc("ふつうの取り込み"));
    });
    expect(marksNow()).toEqual({ [noteId]: "excluded", [pageId]: "excluded" });

    // 印を付けられなければ、どちらも残さない
    flags.failWriteTrust = true;
    const notesBefore = mock.files.size;
    await act(async () => {
      await expect(
        result.current.handleCreateNoteFromImport(mockDoc("写し 2"), { excludeFromAi: true }),
      ).rejects.toThrow("trust write failure");
      await expect(
        result.current.handleCreateWikiFile(mockDoc("ページの写し 2"), { excludeFromAi: true }),
      ).rejects.toThrow("trust write failure");
    });
    expect(mock.files.size).toBe(notesBefore);
    expect([...wiki.keys()]).toEqual([pageId]);
  });
});

// ---------------------------------------------------------------------------
// ゴミ箱へ送る操作の「元に戻す」が使う往復
// ---------------------------------------------------------------------------

describe("useFileManager: まとめてゴミ箱へ送って戻す", () => {
  it("handleDeleteMany で送り、handleRestoreMany で元に戻る", async () => {
    setupProvider({ a: mockDoc("a"), b: mockDoc("b"), c: mockDoc("c") });
    const { result } = await renderFileManager();

    let moved = false;
    await act(async () => {
      moved = await result.current.handleDeleteMany(["a", "b"]);
    });
    expect(moved).toBe(true);
    expect([...result.current.trashedIdSet].sort()).toEqual(["a", "b"]);

    await act(async () => {
      await result.current.handleRestoreMany(["a", "b"]);
    });
    expect(result.current.trashedIdSet.size).toBe(0);
  });

  it("アーカイブからゴミ箱へ送ったものは、アーカイブへ戻せる", async () => {
    setupProvider({ a: mockDoc("a") });
    const { result } = await renderFileManager();
    await act(async () => {
      await result.current.handleArchiveNote("a");
    });
    await act(async () => {
      await result.current.handleSendArchiveToTrash(["a"]);
    });
    expect(result.current.trashedIdSet.has("a")).toBe(true);

    await act(async () => {
      await result.current.handleReturnToArchive(["a"]);
    });
    expect(result.current.trashedIdSet.has("a")).toBe(false);
    expect(result.current.archivedIdSet.has("a")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// フォルダの付け外し・改名・削除は置き場を変えるだけで、更新日時は進めない
// ---------------------------------------------------------------------------

describe("useFileManager: フォルダの操作は更新日時を変えない", () => {
  const stamp = "2026-01-02T03:04:05.000Z";

  it("付ける・改名・削除のあとも modifiedAt は元のまま", async () => {
    const mock = setupProvider({ a: mockDoc("a", { modifiedAt: stamp }) });
    const { result } = await renderFileManager();
    const saved = () => mock.files.get("a")!.doc;
    const indexed = () => result.current.rawNoteIndex?.notes.find((n) => n.noteId === "a");

    await act(async () => {
      await result.current.updateNoteContexts("a", ["研究"]);
    });
    expect(saved().noteContexts).toEqual(["研究"]);
    expect(saved().modifiedAt).toBe(stamp);
    expect(indexed()?.modifiedAt).toBe(stamp);

    await act(async () => {
      await result.current.renameNoteContextEverywhere("研究", "実験");
    });
    expect(saved().noteContexts).toEqual(["実験"]);
    expect(saved().modifiedAt).toBe(stamp);

    await act(async () => {
      await result.current.deleteNoteContextEverywhere("実験");
    });
    expect(saved().noteContexts ?? []).toEqual([]);
    expect(saved().modifiedAt).toBe(stamp);
    expect(indexed()?.modifiedAt).toBe(stamp);
  });
});

// ---------------------------------------------------------------------------
// フォルダの改名・削除はノートを 1 件ずつ保存する。その間の操作を、始めに取った索引で巻き戻さない
// ---------------------------------------------------------------------------

describe("useFileManager: フォルダの改名・削除の途中の操作を巻き戻さない", () => {
  /** id の保存を 1 回だけ止める。entered = 保存に入った / release = 通す */
  function holdSave(mock: ReturnType<typeof setupProvider>, id: string) {
    const original = mock.provider.saveFile.bind(mock.provider);
    let release!: () => void;
    let enter!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const entered = new Promise<void>((r) => (enter = r));
    let held = false;
    mock.provider.saveFile = async (fileId: string, doc: GraphiumDocument) => {
      if (fileId === id && !held) {
        held = true;
        enter();
        await gate;
      }
      await original(fileId, doc);
    };
    return { entered, release };
  }
  const storedIndex = (mock: ReturnType<typeof setupProvider>) =>
    [...mock.appData.values()].find(
      (v): v is { notes: { noteId: string; title: string; deletedAt?: string; noteContexts?: string[] }[] } =>
        Array.isArray((v as { notes?: unknown[] })?.notes),
    )!;

  it.each([
    ["改名", ["実験"]],
    ["削除", undefined],
  ] as const)("%s の保存を待つ間のゴミ箱入り・題の変更が残る", async (op, expected) => {
    const mock = setupProvider({
      a: mockDoc("a", { noteContexts: ["研究"] }),
      b: mockDoc("b"),
      c: mockDoc("c"),
    });
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.noteIndex?.notes.length).toBe(3));
    const hold = holdSave(mock, "a");
    let running!: Promise<number>;
    await act(async () => {
      running =
        op === "改名"
          ? result.current.renameNoteContextEverywhere("研究", "実験")
          : result.current.deleteNoteContextEverywhere("研究");
      await hold.entered;
      await result.current.handleDelete("b");
      await result.current.patchNoteDocument("c", (d) => ({ ...d, title: "新しい題" }));
    });
    await act(async () => {
      hold.release();
      await running;
    });

    const entry = (id: string) => result.current.rawNoteIndex!.notes.find((n) => n.noteId === id)!;
    expect(entry("a").noteContexts).toEqual(expected);
    expect(entry("b").deletedAt).toBeTruthy();
    expect(entry("c").title).toBe("新しい題");
    await waitFor(() => {
      const notes = storedIndex(mock).notes;
      expect(notes.find((n) => n.noteId === "a")?.noteContexts).toEqual(expected);
      expect(notes.find((n) => n.noteId === "b")?.deletedAt).toBeTruthy();
      expect(notes.find((n) => n.noteId === "c")?.title).toBe("新しい題");
    });
  });

  it("対象のノート自身が途中でゴミ箱へ入っても、印とフォルダの変更の両方が残る", async () => {
    const mock = setupProvider({ a: mockDoc("a", { noteContexts: ["研究"] }) });
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.noteIndex?.notes.length).toBe(1));
    const hold = holdSave(mock, "a");
    let running!: Promise<number>;
    await act(async () => {
      running = result.current.renameNoteContextEverywhere("研究", "実験");
      await hold.entered;
      await result.current.handleDelete("a");
    });
    await act(async () => {
      hold.release();
      await running;
    });
    const entry = result.current.rawNoteIndex!.notes.find((n) => n.noteId === "a")!;
    expect(entry.deletedAt).toBeTruthy();
    expect(entry.noteContexts).toEqual(["実験"]);
  });

  it("まだ順番の来ていないノートの編集は、改名で古い中身に戻らない", async () => {
    const mock = setupProvider({
      a: mockDoc("a", { noteContexts: ["研究"] }),
      b: mockDoc("b", { noteContexts: ["研究"] }),
    });
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.noteIndex?.notes.length).toBe(2));
    // 索引の並びで先に来る方を止める
    const [first, second] = result.current.rawNoteIndex!.notes.map((n) => n.noteId);
    const hold = holdSave(mock, first);
    let running!: Promise<number>;
    await act(async () => {
      running = result.current.renameNoteContextEverywhere("研究", "実験");
      await hold.entered;
      await result.current.patchNoteDocument(second, (d) => ({ ...d, title: "直した題" }));
    });
    await act(async () => {
      hold.release();
      expect(await running).toBe(2);
    });
    expect(mock.files.get(second)!.doc.title).toBe("直した題");
    expect(mock.files.get(second)!.doc.noteContexts).toEqual(["実験"]);
  });
});

// ---------------------------------------------------------------------------
// "/" の前後に空白のあるフォルダは、改名・削除でもツリーと同じフォルダ
// ---------------------------------------------------------------------------

describe("useFileManager: 区切りの空白の違うフォルダも改名・削除の対象", () => {
  it("親を改名すると子も移り、子の「参照しない」が残る", async () => {
    const mock = setupProvider({
      a: mockDoc("a", { noteContexts: ["研究 / XRD"] }),
      other: mockDoc("other", { noteContexts: ["研究室"] }),
    });
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.noteIndex?.notes.length).toBe(2));
    // 改名の画面は、印を新しい名前へ移してからノートを書き直す
    await act(async () => {
      mock.appData.set(TRUST_APP_DATA_KEY, { version: 1, folders: { "研究/xrd": "excluded" }, notes: {} });
      __setTrustFileForTest(null);
      await dropFolderTrustKeys(await copyFolderTrust("研究", "実験", mock.provider), mock.provider);
      expect(await result.current.renameNoteContextEverywhere("研究", "実験")).toBe(1);
    });
    const contexts = mock.files.get("a")!.doc.noteContexts!;
    expect(contexts).toEqual(["実験/XRD"]);
    const marks = folderMarksOf(getTrustFileSnapshot());
    expect(resolveFolderTrust(contexts[0], marks)?.trust).toBe("excluded");
    expect(mock.files.get("other")!.doc.noteContexts).toEqual(["研究室"]);
  });

  it("削除でも子が残らない", async () => {
    const mock = setupProvider({ a: mockDoc("a", { noteContexts: ["研究 / XRD", "別"] }) });
    const { result } = await renderFileManager();
    await waitFor(() => expect(result.current.noteIndex?.notes.length).toBe(1));
    await act(async () => {
      expect(await result.current.deleteNoteContextEverywhere("研究")).toBe(1);
    });
    expect(mock.files.get("a")!.doc.noteContexts).toEqual(["別"]);
  });
});
