// @vitest-environment jsdom
// 共有をやめた後も手元の記録（sharedRef）は残る。写しがどこにも無いと言い切れるときだけ
// 未共有に見せ、写しが見えないまま黙って書き直さない
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// 1 件読み（shared_read）の偽の共有フォルダ: フォルダ → 置いてある id。offline は届かないフォルダ
const fs = vi.hoisted(() => ({ files: new Map<string, string[]>(), offline: new Set<string>(), reads: [] as string[] }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args: { root: string; entryType: string; id: string }) => {
    if (command !== "shared_read") return null;
    fs.reads.push(`${args.root}/${args.entryType}/${args.id}`);
    if (fs.offline.has(args.root)) throw "共有フォルダに接続できません: x (No such file or directory (os error 2))";
    if (args.entryType !== "notes" || !fs.files.get(args.root)?.includes(args.id)) {
      throw "ファイル読み取り失敗: No such file or directory (os error 2)";
    }
    return JSON.stringify({ entry: { id: args.id, type: "note" }, body_base64: "" });
  }),
}));
import {
  __setSharedLibraryLoaderForTest,
  goneSharedIds,
  noteSharedCopyWritten,
  groupSharedEntriesByType,
  isSharedCopyGone,
  refreshSharedLibrary,
} from "./shared-library-store";
import { planShare, prepareMove, prepareThenRecheck, probeMoveSource, reshareInitialRoot } from "./share-target";
import { copyElsewhereNotice } from "./own-copy-message";
import { resolveBulkTarget } from "./bulk-share-plan";
import { collectFolderSource } from "../note-context/folder-tree-model";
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

beforeEach(() => {
  localStorage.clear();
  fs.files.clear();
  fs.offline.clear();
  fs.reads.length = 0;
});
afterEach(() => {
  __setSharedLibraryLoaderForTest(null, { root: null });
  localStorage.clear();
});

// id は 1 件読みで受け付ける形（uuidv7）にする
const uid = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const MINE = uid(1);
const GONE = uid(2);
const ref = (id: string) => ({ id, type: "note" as const });

/** 共有フォルダの中身を置き、一覧も読んでおく */
async function place(layout: Record<string, string[]>) {
  const roots = Object.keys(layout);
  folders(...roots);
  for (const root of roots) fs.files.set(root, layout[root]);
  let loads = 0;
  __setSharedLibraryLoaderForTest(
    async (r) => {
      loads++;
      if (fs.offline.has(r)) throw new Error("not mounted");
      return result((fs.files.get(r) ?? []).map(entry));
    },
    { roots },
  );
  await refreshSharedLibrary();
  return { loads: () => loads };
}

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

describe("見せ方", () => {
  it("控えが登録を外したフォルダを指すときは「無い」と言わず、押すと選び直しの小窓になる", async () => {
    await place({ [ORG]: [] });
    rememberOwnCopyRoot(GONE, "/mnt/removed");
    expect(isSharedCopyGone(GONE)).toBe(false);
    expect(await planShare(ref(GONE))).toEqual({ kind: "confirm" });
  });

  it("読み直しの間も、直前の答えのまま（往復しない）", async () => {
    folders(ORG);
    let release = () => {};
    let slow = false;
    __setSharedLibraryLoaderForTest(
      async () => {
        if (slow) await new Promise<void>((r) => (release = r));
        return result([]);
      },
      { roots: [ORG] },
    );
    await refreshSharedLibrary();
    slow = true;
    const loading = refreshSharedLibrary();
    expect(isSharedCopyGone(GONE)).toBe(true);
    release();
    await loading;
    expect(isSharedCopyGone(GONE)).toBe(true);
  });

  it("書いた直後は、読み直すまで「無い」と言わない", async () => {
    await place({ [ORG]: [] });
    noteSharedCopyWritten(GONE);
    expect(isSharedCopyGone(GONE)).toBe(false);
    await refreshSharedLibrary();
    expect(isSharedCopyGone(GONE)).toBe(true);
  });

  it("一覧の印と左ナビの件数も同じ判定", async () => {
    await place({ [ORG]: [MINE] });
    const gone = new Set(goneSharedIds([MINE, GONE]));
    expect([...gone]).toEqual([GONE]);
    const notes = [MINE, GONE].map((sharedEntryId) => ({ noteContexts: ["実験"], sharedEntryId }));
    expect(collectFolderSource(notes, gone).sharedFolders).toEqual([{ value: "実験", count: 1 }]);
  });
});

describe("planShare（画面で見えている共有先のほかには書かない）", () => {
  it("写しがあれば、一覧を読み直さず 1 件だけ読んで更新する", async () => {
    const library = await place({ [ORG]: [MINE], [DEPT]: [] });
    const before = library.loads();
    expect(await planShare(ref(MINE))).toMatchObject({ kind: "write", target: { root: ORG }, asFirst: false });
    expect(library.loads()).toBe(before);
    expect(fs.reads).toEqual([`${ORG}/notes/${MINE}`]);
  });

  it("前に読んだ後に写しが消えていたら、書かずに確かめる", async () => {
    await place({ [ORG]: [MINE] });
    fs.files.set(ORG, []);
    expect(await planShare(ref(MINE))).toEqual({ kind: "confirm" });
  });

  it("画面が未共有に見せているときは、1 件が読めなくても確かめる", async () => {
    await place({ [ORG]: [] });
    fs.offline.add(ORG);
    expect(await planShare(ref(GONE))).toEqual({ kind: "confirm" });
  });

  it("1 件が読めないときは「無い」とせず、従来どおりの行き先へ", async () => {
    await place({ [ORG]: [MINE] });
    fs.offline.add(ORG);
    expect(await planShare(ref(MINE))).toMatchObject({ kind: "write", target: { root: ORG } });
  });

  it("選んで押したら、写しが無ければ初めての共有として書く", async () => {
    await place({ [ORG]: [], [DEPT]: [] });
    rememberOwnCopyRoot(GONE, ORG);
    expect(await planShare(ref(GONE), DEPT)).toMatchObject({ kind: "write", target: { root: DEPT }, asFirst: true });
  });

  it("B を選んだ後に A の写しが見つかったら、A にも B にも書かず小窓に戻る", async () => {
    await place({ [ORG]: [], [DEPT]: [] });
    rememberOwnCopyRoot(MINE, ORG);
    fs.files.set(ORG, [MINE]);
    expect(await planShare(ref(MINE), DEPT)).toEqual({ kind: "confirm", foundIn: [ORG] });
  });

  it("置き場が決まらない再共有は、書く前に選んでもらう", async () => {
    await place({ [ORG]: [], [DEPT]: [] });
    expect(await planShare(ref(GONE))).toEqual({ kind: "confirm" });
  });

  it("行き先が決まらないときは blocked（従来どおり失敗を知らせる）", async () => {
    folders(ORG, DEPT);
    fs.offline.add(DEPT);
    __setSharedLibraryLoaderForTest(
      async (r) => {
        if (r === DEPT) throw new Error("not mounted");
        return result([]);
      },
      { roots: [ORG, DEPT] },
    );
    await refreshSharedLibrary();
    expect(await planShare(ref(GONE))).toEqual({ kind: "blocked" });
  });

  it("初めての共有は、フォルダが 1 件ならそのまま、2 件以上なら選んでもらう", async () => {
    await place({ [ORG]: [] });
    expect(await planShare(undefined)).toMatchObject({ kind: "write", asFirst: true });
    await place({ [ORG]: [], [DEPT]: [] });
    expect(await planShare(undefined)).toEqual({ kind: "confirm" });
  });
});

describe("出し直しの初期選択・一括共有・移動", () => {
  it("前の出し先が分からなければ、2 件以上では選ばない", async () => {
    await place({ [ORG]: [], [DEPT]: [] });
    expect(reshareInitialRoot(GONE)).toBeNull();
    rememberOwnCopyRoot(GONE, DEPT);
    expect(reshareInitialRoot(GONE)).toBe(DEPT);
  });

  it("一括共有: 控えの先に写しが無ければ、画面で選んだ先へ初めての共有として書く", async () => {
    await place({ [ORG]: [], [DEPT]: [] });
    rememberOwnCopyRoot(GONE, ORG);
    expect(await resolveBulkTarget({ root: DEPT, blobRoot: undefined }, ref(GONE))).toMatchObject({
      root: DEPT,
      gone: true,
    });
  });

  it("移す元の写しが無ければ absent", async () => {
    await place({ [ORG]: [MINE] });
    expect(await probeMoveSource(ref(MINE), ORG)).toBe("present");
    fs.files.set(ORG, []);
    expect(await probeMoveSource(ref(MINE), ORG)).toBe("absent");
  });
});

describe("読めないフォルダがあるとき（写しの有無を確かめられない）", () => {
  const offlineDept = async () => {
    await place({ [ORG]: [], [DEPT]: [] });
    fs.offline.add(DEPT);
  };

  it("前の共有の記録があり、選んだ先に写しが無ければ書かない", async () => {
    await offlineDept();
    expect(await planShare(ref(GONE), ORG)).toEqual({ kind: "unverified" });
  });

  it("一括共有も書かない", async () => {
    await offlineDept();
    rememberOwnCopyRoot(GONE, ORG);
    expect(await resolveBulkTarget({ root: ORG, blobRoot: undefined }, ref(GONE))).toBe("unverified");
  });

  it("一度も共有していないノートの初回共有は止めない", async () => {
    await offlineDept();
    expect(await planShare(undefined, ORG)).toMatchObject({ kind: "write" });
    expect(await resolveBulkTarget({ root: ORG, blobRoot: undefined }, undefined)).toMatchObject({ root: ORG });
  });
});

describe("確認の小窓の後の確かめ直し", () => {
  const planned = async () => {
    await place({ [ORG]: [MINE] });
    const plan = await planShare(ref(MINE));
    if (plan.kind !== "write") throw new Error("write になるはず");
    return plan;
  };

  it("変わっていなければ書いてよい", async () => {
    const plan = await planned();
    expect(await prepareThenRecheck(ref(MINE), undefined, plan, async () => "ok")).toEqual({
      kind: "ready",
      prepared: "ok",
    });
  });

  it("小窓を開いている間に写しが消えたら書かない", async () => {
    const plan = await planned();
    const checked = await prepareThenRecheck(ref(MINE), undefined, plan, async () => {
      fs.files.set(ORG, []);
      return "ok";
    });
    expect(checked).toEqual({ kind: "stop", plan: { kind: "confirm" } });
  });

  it("小窓でやめたら取りやめ", async () => {
    const plan = await planned();
    expect(await prepareThenRecheck(ref(MINE), undefined, plan, async () => null)).toEqual({ kind: "cancelled" });
  });

  it("移すときも、小窓の間に元の写しが消えたら移さない", async () => {
    await place({ [ORG]: [MINE] });
    const checked = await prepareMove(ref(MINE), ORG, async () => {
      fs.files.set(ORG, []);
      return "ok";
    });
    expect(checked).toEqual({ kind: "stop", source: "absent" });
  });
});

describe("写しが別のフォルダにあるときの知らせ", () => {
  it("どれを選べばよいかを言い、置き換えの漏れが無い", () => {
    localStorage.setItem("graphium-shared-folders", JSON.stringify([{ id: "a", name: "B班", root: DEPT }]));
    const text = copyElsewhereNotice([DEPT]);
    expect(text.match(/B班/g)).toHaveLength(2);
    expect(text).not.toContain("{");
  });
});
