// @vitest-environment jsdom
// 共有をやめた後も手元の記録（sharedRef）は残る。写しがどこにも無いと言い切れるときだけ
// 未共有に見せ、写しが見えないまま黙って書き直さない
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __setSharedLibraryLoaderForTest,
  groupSharedEntriesByType,
  isSharedCopyGone,
  refreshSharedLibrary,
} from "./shared-library-store";
import { planShare } from "./share-target";
import { rememberOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import type { SharedLibraryLoadResult } from "./shared-library-loader";
import type { SharedEntry, SharedEntryType } from "../../lib/storage/shared";

const ORG = "/mnt/org";
const DEPT = "/mnt/dept";

const entry = (id: string): SharedEntry =>
  ({
    id,
    type: "note",
    author: { name: "Ada", email: "a@b.co" },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    hash: "sha256:dummy",
    prov: { derived_from: [] },
  }) as SharedEntry;

const result = (
  entries: SharedEntry[],
  errors: Partial<Record<SharedEntryType, string>> = {},
): SharedLibraryLoadResult => ({ entries: groupSharedEntriesByType(entries), errors });

function folders(...roots: string[]) {
  localStorage.setItem(
    "graphium-shared-folders",
    JSON.stringify(roots.map((root, i) => ({ id: String(i), name: "", root }))),
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  __setSharedLibraryLoaderForTest(null, { root: null });
  localStorage.clear();
});

describe("isSharedCopyGone", () => {
  it("すべて読めて写しが無ければ true、あれば false", async () => {
    folders(ORG, DEPT);
    __setSharedLibraryLoaderForTest(async (r) => result(r === DEPT ? [entry("here")] : []), { roots: [ORG, DEPT] });
    await refreshSharedLibrary();
    expect(isSharedCopyGone("gone")).toBe(true);
    expect(isSharedCopyGone("here")).toBe(false);
  });

  it("まだ読んでいなければ false", () => {
    __setSharedLibraryLoaderForTest(async () => result([]), { roots: [ORG] });
    expect(isSharedCopyGone("gone")).toBe(false);
  });

  it.each([
    ["丸ごと読めないフォルダがある", async () => { throw new Error("not mounted"); }],
    ["読めない種類がある", async () => result([], { note: "broken" })],
    ["その id のファイルが読めない", async () => ({ ...result([]), skippedIds: ["gone"] })],
    ["どれか分からないファイルが読めない", async () => ({ ...result([]), unreadable: 1 })],
  ] as const)("%sなら false", async (_name, dept) => {
    folders(ORG, DEPT);
    __setSharedLibraryLoaderForTest(async (r) => (r === DEPT ? dept() : result([])), { roots: [ORG, DEPT] });
    await refreshSharedLibrary();
    expect(isSharedCopyGone("gone")).toBe(false);
  });
});

describe("planShare（共有ボタン・メニューを押したときの分岐）", () => {
  const load = async (roots: string[], entries: (root: string) => SharedEntry[]) => {
    folders(...roots);
    __setSharedLibraryLoaderForTest(async (r) => result(entries(r)), { roots });
    await refreshSharedLibrary();
  };

  it("写しがあれば押すだけで更新する", async () => {
    await load([ORG], () => [entry("mine")]);
    expect(await planShare({ id: "mine" })).toMatchObject({ kind: "write", target: { root: ORG }, asFirst: false });
  });

  it("前に読んだ後に写しが消えていたら、書かずに確かめる", async () => {
    let present = [entry("mine")];
    await load([ORG], () => present);
    present = [];
    expect(await planShare({ id: "mine" })).toEqual({ kind: "confirm" });
  });

  it("確かめて押したら、初めての共有として書く", async () => {
    await load([ORG], () => []);
    expect(await planShare({ id: "gone" }, ORG)).toMatchObject({ kind: "write", target: { root: ORG }, asFirst: true });
  });

  it("写しが無いものは、前の出し先の控えより選んだフォルダへ書く", async () => {
    await load([ORG, DEPT], () => []);
    rememberOwnCopyRoot("gone", ORG);
    expect(await planShare({ id: "gone" }, DEPT)).toMatchObject({ kind: "write", target: { root: DEPT } });
  });

  it("一部が読めず写しが見えないときも、黙って書かない", async () => {
    folders(ORG);
    __setSharedLibraryLoaderForTest(async () => result([], { comment: "broken" }), { roots: [ORG] });
    expect(await planShare({ id: "mine" })).toEqual({ kind: "confirm" });
  });

  it("行き先が決まらないときは blocked（従来どおり失敗を知らせる）", async () => {
    folders(ORG, DEPT);
    __setSharedLibraryLoaderForTest(
      async (r) => {
        if (r === DEPT) throw new Error("not mounted");
        return result([]);
      },
      { roots: [ORG, DEPT] },
    );
    expect(await planShare({ id: "mine" })).toEqual({ kind: "blocked" });
  });

  it("置き場が決まらない再共有は、書く前に選んでもらう", async () => {
    await load([ORG, DEPT], () => []);
    expect(await planShare({ id: "gone" })).toEqual({ kind: "confirm" });
  });

  it("初めての共有は、フォルダが 1 件ならそのまま、2 件以上なら選んでもらう", async () => {
    await load([ORG], () => []);
    expect(await planShare(undefined)).toMatchObject({ kind: "write", asFirst: true });
    await load([ORG, DEPT], () => []);
    expect(await planShare(undefined)).toEqual({ kind: "confirm" });
  });
});
