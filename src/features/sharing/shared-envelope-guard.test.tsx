// @vitest-environment jsdom
// 共有フォルダの封筒は、読む入口で形を確かめる。型の違う値が一覧・コメント・引用カードの描画まで
// 届かないこと、ふつうの封筒は今までどおり読めること、同じ id が 2 つのフォルダにあるときは
// 出した先の控えのフォルダにだけ書くことを固定する。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { LocalFolderSharedProvider } from "../../lib/storage/shared/local-folder";
import { normalizeEnvelope } from "../../lib/storage/shared/normalize";
import { computeSharedEntryHash } from "../../lib/storage/shared/hash";
import { newSharedId } from "../../lib/storage/shared/id";
import type { SharedEntry } from "../../lib/storage/shared";
import { entryToCachedProps, readCachedProps } from "../../blocks/shared-citation/props";
import { SharedCitationCard } from "./SharedCitationCard";
import { SharedItemBoundary } from "./SharedItemBoundary";
import { commentsFor } from "./shared-comments";
import { loadAllSharedEntries } from "./shared-library-loader";
import {
  __setSharedLibraryLoaderForTest,
  getSharedEntryRoot,
  getSharedLibrarySnapshot,
  refreshSharedLibrary,
  resolveOwnCopyRoot,
} from "./shared-library-store";
import { SharedLibraryTable } from "./SharedLibraryTable";
import { LocaleProvider } from "../../i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ME = { name: "Ada", email: "ada@example.com" };

/** root ごとのインメモリの共有フォルダ（key = `${root}|${type}/${id}`） */
const files = new Map<string, string>();

beforeEach(() => {
  files.clear();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, a: any) => {
    const key = `${a.root}|${a.entryType}/${a.id}`;
    switch (cmd) {
      case "shared_list":
        return [...files].filter(([k]) => k.startsWith(`${a.root}|${a.entryType}/`)).map(([, v]) => v);
      case "shared_read": {
        const v = files.get(key);
        if (!v) throw new Error("not found");
        return v;
      }
      case "shared_write":
        files.set(key, a.content);
        return null;
      case "shared_delete":
        files.delete(key);
        return null;
      default:
        return null;
    }
  });
});

afterEach(() => {
  cleanup();
  __setSharedLibraryLoaderForTest(null);
});

const envelope = (over: Record<string, unknown> = {}) => ({
  id: newSharedId(),
  type: "note",
  author: ME,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  hash: "sha256:x",
  prov: { derived_from: [] },
  extra: { title: "実験メモ" },
  ...over,
});

const put = (root: string, entry: Record<string, unknown>) =>
  files.set(`${root}|${entry.type}s/${entry.id}`, JSON.stringify({ entry, body_base64: "" }));

const BROKEN: Record<string, unknown>[] = [
  { author: { name: { a: 1 }, email: ["x"] } },
  { created_at: 5, updated_at: 7 },
  { history: "いくつも" },
  { extra: ["a"] },
  { prov: null, hash: { a: 1 } },
  { author: { name: "長".repeat(100_000), email: "e".repeat(100_000) } },
  { extra: { title: { a: 1 }, blobs: [{ hash: "sha256:a", uri: "u", filename: { a: 1 }, size: {} }] } },
];

describe("封筒の形の検査", () => {
  it("形の合う封筒は同じ参照のまま（知らない欄も残る）", () => {
    const ok = envelope({ future: { a: 1 }, history: [] });
    expect(normalizeEnvelope(ok)).toBe(ok);
  });

  it("必須の欄が壊れていれば読まない", () => {
    expect(normalizeEnvelope(null)).toBeNull();
    expect(normalizeEnvelope(envelope({ id: 3 }))).toBeNull();
    expect(normalizeEnvelope(envelope({ type: "constructor" }))).toBeNull();
  });

  it("型の違う欄だけを捨て、長すぎる文字列は切る", () => {
    const e = normalizeEnvelope(envelope(BROKEN[5]))!;
    expect(e.author.name).toHaveLength(200);
    expect(e.author.email).toHaveLength(320);
    // 上限の位置に絵文字があるときは、その字ごと落とす（片割れが残ると、書き戻した封筒を殻が読めない）
    const cut = normalizeEnvelope(envelope({ author: { name: `${"長".repeat(199)}🍞`, email: "a@lab.jp" } }))!;
    expect(cut.author.name).toBe("長".repeat(199));
    const e2 = normalizeEnvelope(envelope(BROKEN[1]))!;
    expect(e2.created_at).toBe("");
    expect(e2.updated_at).toBe("");
  });

  it("細工した封筒が並んでいても、一覧・表・引用カードが描ける", async () => {
    for (const b of BROKEN) put("/r", envelope(b));
    put("/r", envelope({ extra: { title: "ふつうのノート" } }));
    files.set(`/r|notes/${newSharedId()}`, JSON.stringify({ entry: envelope({ id: 1 }), body_base64: "" }));

    const loaded = await loadAllSharedEntries("/r");
    expect(loaded.errors).toEqual({});
    expect(loaded.entries.note).toHaveLength(BROKEN.length + 1);
    expect(loaded.unreadable).toBe(1);

    const view = render(
      <LocaleProvider>
        <SharedLibraryTable
          tab="note"
          entries={loaded.entries.note}
          currentIdentity={ME}
          hashStatus={{}}
          selectedId={null}
          busyId={null}
          copiedId={null}
          onSelect={() => {}}
          onVerifyHash={() => {}}
          onCopyCitation={() => {}}
          onUnshare={() => {}}
        />
        {loaded.entries.note.map((e) => {
          const p = entryToCachedProps(e);
          return (
            <SharedCitationCard
              key={e.id}
              title={p.cachedTitle}
              entryType={e.type}
              authorName={p.cachedAuthor}
              updatedAt={p.cachedUpdatedAt}
              status="verified"
            />
          );
        })}
      </LocaleProvider>,
    );
    expect(view.container.textContent).toContain("ふつうのノート");
  });

  it("ノートに保存済みの壊れた控えは、描ける形に直す", () => {
    const p = readCachedProps({ cachedAuthor: { a: 1 }, entryType: "constructor", citedVersion: "2" });
    expect(p).toMatchObject({ cachedAuthor: "", entryType: "note", citedVersion: 1 });
  });

  it("作成日時が数値のコメントがあっても、スレッドを組める", () => {
    const comment = () =>
      envelope({ type: "comment", created_at: 1, author: { name: {} }, extra: { target: "t1" } });
    const threads = commentsFor("t1", [comment(), comment()] as unknown as SharedEntry[]);
    expect(threads).toHaveLength(2);
    expect(threads[0].root.author.name).toBe("");
  });

  it("描画に失敗した 1 件だけが「表示できません」になる", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const Boom = (): never => {
      throw new Error("boom");
    };
    const view = render(
      <>
        <SharedItemBoundary>
          <Boom />
        </SharedItemBoundary>
        <span>ほかの部分</span>
      </>,
    );
    expect(view.getByRole("alert")).toBeTruthy();
    expect(view.container.textContent).toContain("ほかの部分");
    vi.restoreAllMocks();
  });
});

describe("同じ id の封筒が 2 つのフォルダにあるとき", () => {
  const roots = ["/wide", "/private"];

  async function write(root: string, entry: Record<string, unknown>) {
    const e = { ...entry } as unknown as SharedEntry;
    e.hash = await computeSharedEntryHash(e, new Uint8Array());
    await new LocalFolderSharedProvider(root, { email: ME.email }).write(e, new Uint8Array());
  }

  it("出した先の控えのフォルダに書き、一覧もそちらを採る", async () => {
    const entry = envelope();
    __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots });
    await write("/private", entry);
    put("/wide", entry);
    await refreshSharedLibrary();
    expect(getSharedLibrarySnapshot().entryRoots[entry.id as string]).toBe("/private");
    expect(resolveOwnCopyRoot(entry.id as string)).toBe("/private");
  });

  it("控えが無ければ書き込み先を決めない", async () => {
    const entry = envelope();
    __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots });
    put("/wide", entry);
    put("/private", entry);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(entry.id as string)).toBeNull();
  });

  it("控えが無くても 1 か所だけならそこへ書き、あとで植えられても変わらない", async () => {
    const entry = envelope();
    __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots });
    put("/private", entry);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(entry.id as string)).toBe("/private");
    put("/wide", entry);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(entry.id as string)).toBe("/private");
  });

  it("既定の共有先の一部が読めない間の推定は、書き込みにも控えにも使わない", async () => {
    const entry = envelope();
    const id = entry.id as string;
    let notesDown = true;
    __setSharedLibraryLoaderForTest(
      async (root) => {
        const loaded = await loadAllSharedEntries(root);
        if (root !== "/private" || !notesDown) return loaded;
        return { ...loaded, entries: { ...loaded.entries, note: [] }, errors: { note: "unreadable" } };
      },
      { roots: ["/private", "/wide"] },
    );
    put("/private", entry);
    put("/wide", entry);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(id)).toBeNull();
    notesDown = false;
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(id)).toBeNull(); // 控えが固定されず、重複として止まる
  });

  it("別のフォルダに読めないファイルがある間は、控えの無い共有物を書かない", async () => {
    const entry = envelope();
    const id = entry.id as string;
    __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots: ["/private", "/wide"] });
    files.set(`/private|notes/${id}`, '{"entry":'); // 同期の書きかけ
    put("/wide", entry);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(id)).toBeNull();
    put("/private", entry);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(id)).toBeNull();
  });

  it("控えのフォルダが読めない間、解除などの操作もほかのフォルダへ向けない", async () => {
    const entry = envelope();
    const id = entry.id as string;
    let down = false;
    __setSharedLibraryLoaderForTest(
      async (root) => {
        if (down && root === "/private") throw new Error("not mounted");
        return loadAllSharedEntries(root);
      },
      { roots },
    );
    await write("/private", entry);
    put("/wide", entry);
    down = true;
    await refreshSharedLibrary();
    expect(getSharedEntryRoot(id)).toBe("/private");
    expect(resolveOwnCopyRoot(id)).toBeNull();
  });

  it("1 つのフォルダの中の 2 種類は重複にせず、一覧の項目も差し替えない", async () => {
    const entry = envelope();
    const id = entry.id as string;
    __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots });
    await write("/private", entry);
    put("/private", { ...entry, type: "comment" });
    await refreshSharedLibrary();
    expect(getSharedLibrarySnapshot().duplicateRoots?.[id]).toBeUndefined();
    expect(getSharedLibrarySnapshot().entries.some((e) => e.id === id && e.type === "note")).toBe(true);
    expect(resolveOwnCopyRoot(id)).toBe("/private");
  });

  it("別のフォルダへ移すと、控えは移した先になる", async () => {
    const entry = envelope();
    __setSharedLibraryLoaderForTest(loadAllSharedEntries, { roots });
    await write("/wide", entry);
    await write("/private", entry);
    await new LocalFolderSharedProvider("/wide", { email: ME.email }).delete(entry.id as string);
    await refreshSharedLibrary();
    expect(resolveOwnCopyRoot(entry.id as string)).toBe("/private");
  });
});
