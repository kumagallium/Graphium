// @vitest-environment jsdom
// フォルダの共有: 共有先の控えと、ノートの仕分け
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { setSharedFolders } from "../../lib/storage/shared";
import {
  forgetFolderShareRoot,
  getFolderShareMemory,
  getFolderShareRoot,
  parseFolderShareMemory,
  rememberSkippedNotes,
  removeFolderShareLinksUnder,
  renameFolderShareLinks,
  setFolderShareRoot,
} from "./folder-share-link";
import { collectFolderShareNotes, countFolderSharePending, markMissingCopies, scanFolderShare, statusOf } from "./folder-share-plan";
import { computeSharedContentHash } from "./shared-content";

const ROOT = "/nas/bakery";
const doc = (title: string, extra: Partial<GraphiumDocument> = {}) =>
  ({ version: 5, title, pages: [], createdAt: "2026-12-01", modifiedAt: "2026-12-01", ...extra }) as unknown as GraphiumDocument;
const note = (noteId: string, noteContexts: string[], extra = {}) => ({
  noteId, title: noteId, noteContexts, modifiedAt: "2026-12-01", ...extra,
});

beforeEach(() => {
  localStorage.clear();
  setSharedFolders([{ id: "a", name: "工房", root: ROOT, blobRoot: null, remote: null }]);
});

const links = () => getFolderShareMemory().links;

describe("共有先の控え", () => {
  it("大文字小文字と前後の空白が違っても同じフォルダとして引ける", () => {
    setFolderShareRoot("Bread / Rye", ROOT);
    expect(getFolderShareRoot("bread/rye")).toBe(ROOT);
  });

  it("共有フォルダの登録が消えたら、結び付きは効かない", () => {
    setFolderShareRoot("食パン", ROOT);
    setSharedFolders([]);
    expect(getFolderShareRoot("食パン")).toBeNull();
  });

  it("改名に子フォルダごと追従し、名前が前方一致するだけのフォルダは動かさない", () => {
    for (const f of ["食パン", "食パン/小麦", "食パンメモ"]) setFolderShareRoot(f, ROOT);
    renameFolderShareLinks("食パン", "角食");
    expect(Object.keys(links()).sort()).toEqual(["角食", "角食/小麦", "食パンメモ"].sort());
  });

  it("削除したら子の結び付きも消える", () => {
    for (const f of ["食パン", "食パン/小麦"]) setFolderShareRoot(f, ROOT);
    removeFolderShareLinksUnder("食パン");
    expect(links()).toEqual({});
  });

  it("外したノートは、改名・合流・削除・「忘れる」・登録の変更のあとも外したまま", () => {
    for (const f of ["食パン", "角食"]) setFolderShareRoot(f, ROOT);
    rememberSkippedNotes(["secret"], ["ok"]);
    renameFolderShareLinks("食パン", "角食");
    forgetFolderShareRoot("角食");
    removeFolderShareLinksUnder("角食");
    setSharedFolders([]);
    expect(getFolderShareMemory()).toEqual({ links: {}, skipped: ["secret"] });
  });

  it("チェックを付け直したら控えを消し、一覧に無かったノートの控えは残す", () => {
    rememberSkippedNotes(["a", "b"], []);
    rememberSkippedNotes(["c"], ["a"]);
    expect([...getFolderShareMemory().skipped].sort()).toEqual(["b", "c"]);
  });

  it("壊れた控えは無いものとして扱う", () => {
    for (const raw of ["{oops", "null", "[]", '"x"']) expect(parseFolderShareMemory(raw)).toEqual({ links: {}, skipped: [] });
    expect(parseFolderShareMemory('{"links":{"a":3,"b":"/x"},"skipped":[1,"n"]}')).toEqual({ links: { b: "/x" }, skipped: ["n"] });
  });
});

describe("対象のノート", () => {
  it("子フォルダを含み、ナレッジ・ゴミ箱・アーカイブ・ほかのフォルダは含めない", () => {
    const got = collectFolderShareNotes(
      [
        note("a", ["食パン"]),
        note("b", ["食パン/小麦"]),
        note("c", ["食パンメモ"]),
        note("d", ["食パン"], { deletedAt: "x" }),
        note("e", ["食パン"], { archivedAt: "x" }),
        note("f", ["食パン"], { wikiKind: "claim" }),
        note("g", ["食パン"], { source: "skill" }),
        note("h", []),
      ] as never[],
      "食パン",
      {},
    );
    expect(got.notes.map((n) => [(n.entry as { noteId: string }).noteId, n.subfolder])).toEqual([["a", undefined], ["b", "小麦"]]);
  });

  it("自分の共有先を持つ子フォルダのノートは、親の側では扱わない", () => {
    setFolderShareRoot("食パン/小麦", "/nas/all");
    const got = collectFolderShareNotes(
      [note("a", ["食パン/小麦"]), note("b", ["食パン/小麦", "食パン"])] as never[],
      "食パン",
      links(),
    );
    expect(got.notes.map((n) => (n.entry as { noteId: string }).noteId)).toEqual(["b"]);
    expect(got.separateFolders).toEqual(["小麦"]);
  });
});

describe("仕分け", () => {
  const shared = async (d: GraphiumDocument) => ({
    ...d,
    sharedRef: { id: "s", type: "note" as const, sharedAt: "x", hash: "h", contentHash: await computeSharedContentHash(d) },
  });

  it("未共有・変更あり・最新・提案・読めないを見分ける", async () => {
    const base = await shared(doc("a"));
    expect(await statusOf(doc("a"))).toBe("new");
    expect(await statusOf(base)).toBe("current");
    expect(await statusOf({ ...base, title: "b" })).toBe("changed");
    expect(await statusOf({ ...base, sharedRef: { ...base.sharedRef, type: "proposal" } })).toBe("proposal");
    expect(await statusOf(null)).toBe("unreadable");
  });

  it("保存されていないノートは読み直さず、読めなかったノートは次に読み直す", async () => {
    const load = vi.fn(async (id: string) => (id === "bad" ? null : doc(id)));
    const cache = new Map();
    const target = [{ entry: note("a", []) }, { entry: note("bad", []) }] as never[];
    await scanFolderShare(target, load, { cache });
    await scanFolderShare(target, load, { cache });
    expect(load.mock.calls.map((c) => c[0])).toEqual(["a", "bad", "bad"]);
    await scanFolderShare([{ entry: note("a", [], { modifiedAt: "2026-12-02" }) }] as never[], load, { cache });
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("途中でやめたら結果を返さない", async () => {
    expect(await scanFolderShare([{ entry: note("a", []) }] as never[], async () => doc("a"), { isCancelled: () => true })).toBeNull();
  });

  it("外したノートは、未共有でも変更ありでも数に入れない", () => {
    const items = [
      { noteId: "a", title: "", status: "new" as const },
      { noteId: "b", title: "", status: "new" as const },
      { noteId: "c", title: "", status: "changed" as const },
      { noteId: "d", title: "", status: "changed" as const },
    ];
    expect(countFolderSharePending(items, ["b", "d"])).toEqual({ fresh: 1, changed: 1 });
  });

  it("共有フォルダに写しが無いノートは、変更ありにも最新にもしない", () => {
    const items = (["changed", "current", "new"] as const).map((status) => ({ noteId: status, title: "", status, sharedId: `s-${status}` }));
    expect(markMissingCopies(items, { "s-current": ROOT }).map((i) => i.status)).toEqual(["missing", "current", "new"]);
  });

  it("共有の id がオブジェクトが元から持つ名前（constructor など）でも、写しがあるとは数えない", () => {
    // 控えの表を素の添字で引くと、継承した関数が返って「写しがある」に化け、やめた共有が「変更あり」として戻る
    for (const sharedId of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      const items = [{ noteId: "n", title: "", status: "changed" as const, sharedId }];
      expect(markMissingCopies(items, {}).map((i) => i.status), sharedId).toEqual(["missing"]);
      expect(markMissingCopies(items, { other: ROOT }).map((i) => i.status), sharedId).toEqual(["missing"]);
    }
  });
});
