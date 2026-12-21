// 共有ストア（読み出しの単一入口）のテスト
// - refresh は同時に呼ばれても 1 回しか読まない
// - 読み出し中の変更通知は取りこぼさない（終わってからもう一度読む）
// - readSharedEntryBody は hash を照合し、不一致を mismatched に残す
// - 本文は id|hash でキャッシュされ、二度読まない
// - 本文から拾った派生メタ（フォルダ）は hash 付きで残り、消えた id は落ちる

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SharedEntry, SharedEntryContent, SharedEntryType } from "../../lib/storage/shared";
import { computeSharedEntryHash } from "../../lib/storage/shared/hash";
import type { SharedLibraryLoadResult } from "./shared-library-loader";
import {
  __setSharedLibraryLoaderForTest,
  getSharedLibrarySnapshot,
  notifySharedLibraryChanged,
  readSharedEntryBody,
  refreshSharedLibrary,
  subscribeSharedLibrary,
  groupSharedEntriesByType,
  getSharedNoteContexts,
  parseDerivedMetaStore,
  getSharedEntryRoot,
  ensureSharedEntryRoots,
} from "./shared-library-store";

const ROOT = "/tmp/shared-root";

const entry = (over: Partial<SharedEntry>): SharedEntry =>
  ({
    id: "0195e000-0000-7000-8000-000000000001",
    type: "note",
    author: { name: "Ada", email: "a@b.co" },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    hash: "sha256:dummy",
    prov: { derived_from: [] },
    ...over,
  }) as SharedEntry;

const result = (entries: SharedEntry[], errors: Partial<Record<SharedEntryType, string>> = {}): SharedLibraryLoadResult => {
  const byType = groupSharedEntriesByType(entries);
  return { entries: byType, errors };
};

/** hash が本文と整合した entry を作る（provider が返すもの） */
async function signedEntry(body: Uint8Array, over: Partial<SharedEntry> = {}): Promise<SharedEntry> {
  const base = entry({ hash: "", ...over });
  const hash = await computeSharedEntryHash(base, body);
  return { ...base, hash };
}

beforeEach(() => {
  __setSharedLibraryLoaderForTest(null, { root: ROOT });
});

describe("refreshSharedLibrary", () => {
  it("同時に呼んでもローダーは 1 回だけ走る", async () => {
    const load = vi.fn(async () => result([entry({ id: "a" })]));
    __setSharedLibraryLoaderForTest(load, { root: ROOT });
    const [s1, s2] = await Promise.all([refreshSharedLibrary(), refreshSharedLibrary()]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(s1).toBe(s2);
    expect(getSharedLibrarySnapshot().entries.map((e) => e.id)).toEqual(["a"]);
    expect(getSharedLibrarySnapshot().loadedAt).not.toBeNull();
    expect(getSharedLibrarySnapshot().loading).toBe(false);
  });

  it("ルート未設定なら読まずに空スナップショットになる", async () => {
    const load = vi.fn(async () => result([entry({ id: "a" })]));
    __setSharedLibraryLoaderForTest(load, { root: null });
    const snap = await refreshSharedLibrary();
    expect(load).not.toHaveBeenCalled();
    expect(snap.entries).toEqual([]);
    expect(snap.root).toBeNull();
  });

  it("購読者に変化が伝わる", async () => {
    const load = vi.fn(async () => result([entry({ id: "a" })]));
    __setSharedLibraryLoaderForTest(load, { root: ROOT });
    const seen: number[] = [];
    const unsubscribe = subscribeSharedLibrary(() => seen.push(getSharedLibrarySnapshot().entries.length));
    await refreshSharedLibrary();
    unsubscribe();
    // loading=true → 読み終わり の 2 回
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[seen.length - 1]).toBe(1);
    const afterUnsubscribe = seen.length;
    await refreshSharedLibrary();
    expect(seen.length).toBe(afterUnsubscribe); // 解除後は呼ばれない
  });

  it("type ごとのエラーをそのまま持つ", async () => {
    __setSharedLibraryLoaderForTest(async () => result([], { knowledge: "boom" }), { root: ROOT });
    const snap = await refreshSharedLibrary();
    expect(snap.errors.knowledge).toBe("boom");
  });

  it("ローダー自体が落ちたら、note だけでなく全 type にエラーを立てる", async () => {
    __setSharedLibraryLoaderForTest(async () => {
      throw new Error("boom");
    }, { root: ROOT });
    const snap = await refreshSharedLibrary();
    // どの type も読めていないので、どのタブを見てもエラーが見える状態にする
    expect(snap.errors).toEqual({
      note: "boom",
      reference: "boom",
      "data-manifest": "boom",
      template: "boom",
      knowledge: "boom",
      report: "boom",
      comment: "boom",
      proposal: "boom",
      signature: "boom",
    });
    expect(snap.loading).toBe(false);
    // 読めていないので「読み終えた時刻」は付かない（索引側が空一覧で走らないため）
    expect(snap.loadedAt).toBeNull();
  });

  it("読み出し中に来た変更通知は、終わってからもう一度読み直す", async () => {
    let calls = 0;
    const load = vi.fn(async () => {
      calls++;
      // 1 回目の読み出しの最中に共有操作が起きた状況を作る
      if (calls === 1) notifySharedLibraryChanged();
      await new Promise((r) => setTimeout(r, 0));
      return result([entry({ id: `a${calls}` })]);
    });
    __setSharedLibraryLoaderForTest(load, { root: ROOT });
    const snap = await refreshSharedLibrary();
    expect(load).toHaveBeenCalledTimes(2);
    expect(snap.entries.map((e) => e.id)).toEqual(["a2"]);
  });
});

describe("readSharedEntryBody", () => {
  it("hash が一致すれば verified、本文はキャッシュされ二度読まない", async () => {
    const body = new TextEncoder().encode('{"title":"x","pages":[]}');
    const e = await signedEntry(body, { id: "0195e000-0000-7000-8000-00000000000a" });
    const reader = vi.fn(async (): Promise<SharedEntryContent> => ({ entry: e, body }));
    __setSharedLibraryLoaderForTest(async () => result([e]), { root: ROOT, reader });

    const first = await readSharedEntryBody(e);
    const second = await readSharedEntryBody(e);
    expect(first.verified).toBe(true);
    expect(second.body).toBe(first.body);
    expect(reader).toHaveBeenCalledTimes(1);
    expect(getSharedLibrarySnapshot().mismatched).toEqual([]);
  });

  it("hash が合わなければ verified=false で mismatched に載る", async () => {
    const body = new TextEncoder().encode("tampered");
    const stored = await signedEntry(body, { id: "0195e000-0000-7000-8000-00000000000b" });
    // 一覧が持っている hash（fingerprint）と実体が食い違っている状態
    const listed = { ...stored, hash: "sha256:stale" };
    let listing: SharedEntry[] = [listed];
    __setSharedLibraryLoaderForTest(async () => result(listing), {
      root: ROOT,
      reader: async () => ({ entry: stored, body }),
    });
    await refreshSharedLibrary();
    const read = await readSharedEntryBody(listed);
    expect(read.verified).toBe(false);
    expect(getSharedLibrarySnapshot().mismatched).toEqual([listed.id]);

    // エントリが共有ルートから消えたら不一致の記録も落とす
    listing = [];
    await refreshSharedLibrary();
    expect(getSharedLibrarySnapshot().mismatched).toEqual([]);
  });

  it("ルート未設定では読めない", async () => {
    __setSharedLibraryLoaderForTest(null, { root: null });
    await expect(readSharedEntryBody(entry({}))).rejects.toThrow(/shared root/);
  });
});

describe("派生メタ（本文由来のフォルダ）", () => {
  const NOTE_ID = "0195e000-0000-7000-8000-00000000000c";
  const docBody = (contexts: string[]) =>
    new TextEncoder().encode(JSON.stringify({ title: "x", pages: [], noteContexts: contexts }));

  it("本文を読むと派生メタが入る", async () => {
    const body = docBody(["卒論/焼結"]);
    const e = await signedEntry(body, { id: NOTE_ID });
    __setSharedLibraryLoaderForTest(async () => result([e]), {
      root: ROOT,
      reader: async () => ({ entry: e, body }),
    });
    await refreshSharedLibrary();
    await readSharedEntryBody(e);

    expect(getSharedLibrarySnapshot().derived[NOTE_ID]).toEqual({
      hash: e.hash,
      noteContexts: ["卒論/焼結"],
    });
  });

  it("本文にチェックリストがあれば、件数も派生メタに入る", async () => {
    const check = (id: string, checked: boolean) => ({
      id,
      type: "checkListItem",
      props: { checked },
      content: [{ type: "text", text: "粉を量る" }],
      children: [],
    });
    const body = new TextEncoder().encode(
      JSON.stringify({ title: "x", pages: [{ id: "p1", blocks: [check("c1", true), check("c2", false)] }] }),
    );
    const e = await signedEntry(body, { id: NOTE_ID });
    __setSharedLibraryLoaderForTest(async () => result([e]), {
      root: ROOT,
      reader: async () => ({ entry: e, body }),
    });
    await refreshSharedLibrary();
    await readSharedEntryBody(e);

    expect(getSharedLibrarySnapshot().derived[NOTE_ID]).toEqual({
      hash: e.hash,
      noteContexts: [],
      checklist: { checked: 1, total: 2 },
    });
  });

  it("共有から消えた id の派生メタは refresh で落ちる", async () => {
    const body = docBody(["共通/装置"]);
    const e = await signedEntry(body, { id: NOTE_ID });
    let listing: SharedEntry[] = [e];
    __setSharedLibraryLoaderForTest(async () => result(listing), {
      root: ROOT,
      reader: async () => ({ entry: e, body }),
    });
    await refreshSharedLibrary();
    await readSharedEntryBody(e);
    expect(getSharedLibrarySnapshot().derived[NOTE_ID]).toBeDefined();

    listing = [];
    await refreshSharedLibrary();
    expect(getSharedLibrarySnapshot().derived[NOTE_ID]).toBeUndefined();
  });

  it("hash が合わない本文からは派生メタを作らない", async () => {
    const body = docBody(["卒論/焼結"]);
    const stored = await signedEntry(body, { id: NOTE_ID });
    const listed = { ...stored, hash: "sha256:stale" };
    __setSharedLibraryLoaderForTest(async () => result([listed]), {
      root: ROOT,
      reader: async () => ({ entry: stored, body }),
    });
    await refreshSharedLibrary();
    await readSharedEntryBody(listed);
    expect(getSharedLibrarySnapshot().derived[NOTE_ID]).toBeUndefined();
  });
});

describe("getSharedNoteContexts", () => {
  const snapshot = (derived: Record<string, { hash: string; noteContexts: string[] }>) =>
    ({ ...getSharedLibrarySnapshot(), derived }) as ReturnType<typeof getSharedLibrarySnapshot>;

  it("extra.noteContexts があればそれを使う（派生メタより優先）", () => {
    const e = entry({ id: "x", hash: "sha256:h", extra: { noteContexts: ["extra 側"] } });
    const contexts = getSharedNoteContexts(e, snapshot({ x: { hash: "sha256:h", noteContexts: ["派生側"] } }));
    expect(contexts).toEqual(["extra 側"]);
  });

  it("extra が無ければ hash 一致の派生メタで補う", () => {
    const e = entry({ id: "x", hash: "sha256:h" });
    expect(getSharedNoteContexts(e, snapshot({ x: { hash: "sha256:h", noteContexts: ["派生側"] } }))).toEqual([
      "派生側",
    ]);
  });

  it("派生メタの hash が違えば使わない（別の版の値だから）", () => {
    const e = entry({ id: "x", hash: "sha256:new" });
    expect(getSharedNoteContexts(e, snapshot({ x: { hash: "sha256:old", noteContexts: ["古い"] } }))).toEqual([]);
  });

  it("どちらも無ければ空配列", () => {
    expect(getSharedNoteContexts(entry({ id: "x" }), snapshot({}))).toEqual([]);
  });

  it("extra.noteContexts が配列でなければ無視する（古い / 壊れたエントリ）", () => {
    const e = entry({ id: "x", hash: "sha256:h", extra: { noteContexts: "卒論" } });
    expect(getSharedNoteContexts(e, snapshot({ x: { hash: "sha256:h", noteContexts: ["派生側"] } }))).toEqual([
      "派生側",
    ]);
  });
});

describe("parseDerivedMetaStore（localStorage からの復元）", () => {
  it("正しい形だけを取り込む", () => {
    const raw = JSON.stringify({
      ok: { hash: "sha256:h", noteContexts: ["卒論", 1] },
      hashなし: { noteContexts: ["x"] },
      配列でない: { hash: "sha256:h", noteContexts: "x" },
      objectでない: 3,
    });
    expect(parseDerivedMetaStore(raw)).toEqual({ ok: { hash: "sha256:h", noteContexts: ["卒論"] } });
  });

  it("チェックの件数は形が合うものだけ残す（合わなければ件数だけ落とし、フォルダは残す）", () => {
    const raw = JSON.stringify({
      a: { hash: "sha256:h", noteContexts: [], checklist: { checked: 2, total: 3 } },
      b: { hash: "sha256:h", noteContexts: ["卒論"], checklist: { checked: 9, total: 3 } },
      c: { hash: "sha256:h", noteContexts: [], checklist: "2/3" },
    });
    expect(parseDerivedMetaStore(raw)).toEqual({
      a: { hash: "sha256:h", noteContexts: [], checklist: { checked: 2, total: 3 } },
      b: { hash: "sha256:h", noteContexts: ["卒論"] },
      c: { hash: "sha256:h", noteContexts: [] },
    });
  });

  it("壊れた JSON・未保存では空", () => {
    expect(parseDerivedMetaStore("{")).toEqual({});
    expect(parseDerivedMetaStore(null)).toEqual({});
    expect(parseDerivedMetaStore("[1,2]")).toEqual({});
  });
});

describe("共有フォルダを複数読む（§26）", () => {
  const ORG = "/tmp/org";
  const DEPT = "/tmp/dept-a";

  it("全フォルダの一覧を合わせ、エントリごとの置き場所を覚える", async () => {
    __setSharedLibraryLoaderForTest(
      async (root) => (root === ORG ? result([entry({ id: "t1", type: "template" })]) : result([entry({ id: "k1", type: "knowledge" })])),
      { roots: [ORG, DEPT] },
    );
    const snap = await refreshSharedLibrary();
    expect(snap.root).toBe(ORG);
    expect(snap.roots).toEqual([ORG, DEPT]);
    expect(snap.entries.map((e) => e.id).sort()).toEqual(["k1", "t1"]);
    expect(snap.entryRoots).toEqual({ t1: ORG, k1: DEPT });
    expect(getSharedEntryRoot("k1")).toBe(DEPT);
    // まだ読んでいない id は既定の共有先
    expect(getSharedEntryRoot("unknown")).toBe(ORG);
  });

  it("既定以外のフォルダが届かなくても、他のフォルダは出す", async () => {
    __setSharedLibraryLoaderForTest(
      async (root) => {
        if (root === DEPT) throw new Error("not mounted");
        return result([entry({ id: "t1" })]);
      },
      { roots: [ORG, DEPT] },
    );
    const snap = await refreshSharedLibrary();
    expect(snap.entries.map((e) => e.id)).toEqual(["t1"]);
    expect(snap.folderErrors).toEqual({ [DEPT]: "not mounted" });
    // 既定の共有先のエラー欄は汚さない（届かないときの案内は既定の共有先のもの）
    expect(snap.errors).toEqual({});
    expect(snap.loadedAt).not.toBeNull();
  });

  it("一時的に届かなくなったフォルダの分は、前回読めた一覧を残す", async () => {
    let deptUp = true;
    __setSharedLibraryLoaderForTest(
      async (root) => {
        if (root === DEPT && !deptUp) throw new Error("gone");
        return root === ORG ? result([entry({ id: "t1" })]) : result([entry({ id: "k1" })]);
      },
      { roots: [ORG, DEPT] },
    );
    await refreshSharedLibrary();
    deptUp = false;
    const snap = await refreshSharedLibrary();
    expect(snap.entries.map((e) => e.id).sort()).toEqual(["k1", "t1"]);
    expect(snap.entryRoots.k1).toBe(DEPT);
  });

  it("同じ id が 2 つのフォルダにあれば先に登録した方を採る", async () => {
    __setSharedLibraryLoaderForTest(async () => result([entry({ id: "dup" })]), { roots: [ORG, DEPT] });
    const snap = await refreshSharedLibrary();
    expect(snap.entries).toHaveLength(1);
    expect(snap.entryRoots.dup).toBe(ORG);
  });

  it("本文はエントリがあるフォルダから読む", async () => {
    const body = new TextEncoder().encode("{}");
    const k1 = await signedEntry(body, { id: "0195e000-0000-7000-8000-0000000000k1".replace("k1", "0a") });
    const reads: string[] = [];
    __setSharedLibraryLoaderForTest(
      async (root) => (root === DEPT ? result([k1]) : result([])),
      {
        roots: [ORG, DEPT],
        reader: async (root, id): Promise<SharedEntryContent> => {
          reads.push(`${root}|${id}`);
          return { entry: k1, body };
        },
      },
    );
    await refreshSharedLibrary();
    const { verified } = await readSharedEntryBody(k1);
    expect(verified).toBe(true);
    expect(reads).toEqual([`${DEPT}|${k1.id}`]);
  });
});

describe("実ローダーの形: 届かないフォルダは全 type がエラーで返る（§26）", () => {
  const ORG = "/tmp/org";
  const DEPT = "/tmp/dept-a";
  const allErrors = (m: string) =>
    Object.fromEntries(
      ["note", "reference", "data-manifest", "template", "knowledge", "report", "comment", "proposal", "signature"].map((t) => [t, m]),
    ) as Partial<Record<SharedEntryType, string>>;

  it("全 type がエラーのフォルダは読めなかった扱いにして、前回読めた分を残す", async () => {
    let deptUp = true;
    __setSharedLibraryLoaderForTest(
      async (root) => {
        if (root === DEPT) return deptUp ? result([entry({ id: "k1" })]) : result([], allErrors("not reachable"));
        return result([entry({ id: "t1" })]);
      },
      { roots: [ORG, DEPT] },
    );
    await refreshSharedLibrary();
    deptUp = false;
    const snap = await refreshSharedLibrary();
    expect(snap.entries.map((e) => e.id).sort()).toEqual(["k1", "t1"]);
    expect(snap.folderErrors[DEPT]).toBe("not reachable");
  });

  it("ensureSharedEntryRoots は 1 件だけなら読まない", async () => {
    let calls = 0;
    __setSharedLibraryLoaderForTest(async () => {
      calls++;
      return result([]);
    }, { roots: [ORG] });
    await ensureSharedEntryRoots();
    expect(calls).toBe(0);
  });

  it("ensureSharedEntryRoots は 2 件以上で未読なら読み終えるまで待つ", async () => {
    __setSharedLibraryLoaderForTest(
      async (root) => (root === DEPT ? result([entry({ id: "k1" })]) : result([])),
      { roots: [ORG, DEPT] },
    );
    await ensureSharedEntryRoots();
    expect(getSharedEntryRoot("k1")).toBe(DEPT);
  });
});
