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
import { resolveSilentUpdateTarget } from "./share-target";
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

describe("resolveSilentUpdateTarget（確認の小窓を通さない更新）", () => {
  it("写しがあればそのフォルダへ書ける", async () => {
    folders(ORG);
    __setSharedLibraryLoaderForTest(async () => result([entry("mine")]), { roots: [ORG] });
    expect(await resolveSilentUpdateTarget({ id: "mine" })).toMatchObject({ root: ORG });
  });

  it("前に読んだ後に写しが消えていたら、読み直して確かめる側に倒す", async () => {
    folders(ORG);
    let present = [entry("mine")];
    __setSharedLibraryLoaderForTest(async () => result(present), { roots: [ORG] });
    await refreshSharedLibrary();
    present = [];
    expect(await resolveSilentUpdateTarget({ id: "mine" })).toBe("confirm");
  });

  it("一部が読めず写しが見えないときも、黙って書かない", async () => {
    folders(ORG);
    __setSharedLibraryLoaderForTest(async () => result([], { comment: "broken" }), { roots: [ORG] });
    expect(await resolveSilentUpdateTarget({ id: "mine" })).toBe("confirm");
  });

  it("行き先が決まらないときは null（従来どおり失敗を知らせる）", async () => {
    folders(ORG, DEPT);
    __setSharedLibraryLoaderForTest(
      async (r) => {
        if (r === DEPT) throw new Error("not mounted");
        return result([]);
      },
      { roots: [ORG, DEPT] },
    );
    expect(await resolveSilentUpdateTarget({ id: "mine" })).toBeNull();
  });
});
