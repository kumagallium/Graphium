// @vitest-environment jsdom
// 受け付け中の共有ノートの「順番に更新」の処理の層のテスト。
// Tauri invoke を、Rust（shared_write）の判定を真似たフェイクに差し替える。
// Rust 側の判定そのものは lib.rs のテストで確かめている。

import { BASE_DOCUMENT_VERSION, MAX_DOCUMENT_VERSION } from "../../lib/document-version";
import { describe, it, expect, beforeEach, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const saveForkBaseMock = vi.hoisted(() => vi.fn());
vi.mock("./fork-base", () => ({ saveForkBase: saveForkBaseMock }));

import {
  canUpdateSharedNote,
  restoreSharedVersion,
  setAcceptsUpdates,
  updateSharedNoteFromCopy,
} from "./update-shared-note";
import { shareNote } from "./share-note";
import { forkSharedNote } from "./fork-note";
import { createSharedFolder, setSharedFolders } from "../../lib/storage/shared/config";
import type { SharedEntry } from "../../lib/storage/shared";
import type { GraphiumDocument } from "../../lib/document-types";
import type { AuthorIdentity } from "../document-provenance/types";

const ROOT = "/tmp/shared";
const owner: AuthorIdentity = { name: "Ada", email: "ada@x.co" };
const bob: AuthorIdentity = { name: "Bob", email: "bob@x.co" };

class FakeFs {
  entries = new Map<string, string>();
  /** 前の版: key = `${id}/${name}` */
  versions = new Map<string, string>();
  writes: any[] = [];
  /** shared_readable_sync の呼び出しの記録 */
  readable: any[] = [];
  install() {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      switch (cmd) {
        case "shared_write": {
          const key = `${args.entryType}/${args.id}`;
          const cur = this.entries.get(key);
          if (cur !== undefined) {
            const curEntry = JSON.parse(cur).entry;
            const next = JSON.parse(args.content).entry;
            // Rust と同じ: 作者以外は受け付け中のノートに、expectedHash 付きでだけ書ける
            if (curEntry.author.email !== args.authorEmail) {
              if (!curEntry.extra?.acceptsUpdates || args.expectedHash === undefined || next.author.email !== curEntry.author.email) {
                throw new Error("Read-only: shared entry author is x");
              }
            }
            if (args.expectedHash !== undefined && args.expectedHash !== curEntry.hash) {
              throw new Error(`SHARED_CONFLICT:${curEntry.hash}`);
            }
            if (curEntry.extra?.acceptsUpdates) {
              this.versions.set(`${args.id}/${String(this.versions.size).padStart(13, "0")}-${"a".repeat(16)}.json`, cur);
            }
          }
          this.writes.push(args);
          this.entries.set(key, args.content);
          return null;
        }
        case "shared_read": {
          const v = this.entries.get(`${args.entryType}/${args.id}`);
          if (!v) throw new Error("not found");
          return v;
        }
        case "shared_versions_list":
          return [...this.versions.keys()]
            .filter((k) => k.startsWith(`${args.id}/`))
            .map((k) => k.split("/")[1])
            .sort()
            .reverse();
        case "shared_version_read": {
          const v = this.versions.get(`${args.id}/${args.name}`);
          if (!v) throw new Error("not found");
          return v;
        }
        case "shared_conflict_copies":
          return [];
        case "shared_readable_sync":
          this.readable.push(args);
          return null;
        default:
          throw new Error(`unmocked: ${cmd}`);
      }
    });
  }
  entry(id: string): SharedEntry {
    return JSON.parse(this.entries.get(`notes/${id}`)!).entry;
  }
  bodyDoc(id: string): GraphiumDocument {
    const stored = JSON.parse(this.entries.get(`notes/${id}`)!);
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(stored.body_base64), (c) => c.charCodeAt(0))));
  }
}

const last = <T,>(a: T[]): T => a[a.length - 1];

let fs: FakeFs;
beforeEach(() => {
  localStorage.clear();
  fs = new FakeFs();
  fs.install();
  saveForkBaseMock.mockReset();
});

function makeDoc(text = "hi", overrides: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 5,
    title: "Procedure",
    pages: [
      {
        id: "p1",
        title: "Procedure",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
    ...overrides,
  };
}

/** 作者が共有し、受け付けを入れる。共有 id と作者側の doc を返す */
async function ownerShares(accepts: boolean) {
  const shared = await shareNote(makeDoc("v1", { noteContexts: ["lab"] as any }), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
  if (!shared.ok) throw new Error("share failed");
  const id = shared.doc.sharedRef!.id;
  if (accepts) {
    const r = await setAcceptsUpdates(id, true, { root: ROOT, author: owner });
    if (!r.ok) throw new Error("toggle failed");
  }
  return { id, ownerDoc: shared.doc };
}

/** Bob が写しを作る（題は「… (forked)」のまま、本文を編集して返す） */
async function bobForks(id: string, text = "v2") {
  const forked = await forkSharedNote(id, { root: ROOT });
  if (!forked.ok) throw new Error("fork failed");
  const doc: GraphiumDocument = {
    ...forked.doc,
    pages: [{ ...forked.doc.pages[0], blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text }] }] }] as any,
  };
  return doc;
}

describe("canUpdateSharedNote", () => {
  const base = { id: "i", type: "note", author: owner, created_at: "", updated_at: "", hash: "h", prov: { derived_from: [] } } as SharedEntry;
  it("受け付け中の note だけ true", () => {
    expect(canUpdateSharedNote({ ...base, extra: { acceptsUpdates: true } })).toBe(true);
    expect(canUpdateSharedNote({ ...base })).toBe(false);
    expect(canUpdateSharedNote({ ...base, extra: { acceptsUpdates: false } })).toBe(false);
    expect(canUpdateSharedNote({ ...base, extra: { acceptsUpdates: true }, status: "unshared" })).toBe(false);
    expect(canUpdateSharedNote({ ...base, type: "knowledge", extra: { acceptsUpdates: true } })).toBe(false);
  });
});

describe("setAcceptsUpdates", () => {
  it("作者が切り替えられ、本文は変わらない", async () => {
    const { id } = await ownerShares(false);
    const bodyBefore = JSON.stringify(fs.bodyDoc(id));
    const r = await setAcceptsUpdates(id, true, { root: ROOT, author: owner });
    expect(r.ok).toBe(true);
    expect(fs.entry(id).extra?.acceptsUpdates).toBe(true);
    expect(JSON.stringify(fs.bodyDoc(id))).toBe(bodyBefore);
    // 読んだ版を確かめて書いている
    expect(last(fs.writes).expectedHash).toMatch(/^sha256:/);
  });

  it("作者以外は切り替えられない", async () => {
    const { id } = await ownerShares(true);
    const r = await setAcceptsUpdates(id, false, { root: ROOT, author: bob });
    expect(r.ok).toBe(false);
    expect(fs.entry(id).extra?.acceptsUpdates).toBe(true);
  });
});

describe("updateSharedNoteFromCopy", () => {
  it("版が新しい写しは、共有へ反映せず、何も書かない（関所）", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    const writes = fs.writes.length;
    const r = await updateSharedNoteFromCopy({ ...doc, version: (MAX_DOCUMENT_VERSION + 1) as unknown as GraphiumDocument["version"] }, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(false);
    expect(fs.writes.length).toBe(writes);
  });

  it("受け付けていないノートは断り、何も書かない", async () => {
    const { id } = await ownerShares(false);
    const doc = await bobForks(id);
    const writes = fs.writes.length;
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(false);
    expect((r as any).conflict).not.toBe(true);
    expect(fs.writes.length).toBe(writes);
  });

  it("作者以外が更新でき、作者・作成日時・id は変わらず updatedBy が付く", async () => {
    const { id } = await ownerShares(true);
    const before = fs.entry(id);
    const doc = await bobForks(id, "v2");
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, noteId: "local-1", hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = fs.entry(id);
    expect(after.author).toEqual(owner);
    expect(after.created_at).toBe(before.created_at);
    expect(after.id).toBe(id);
    expect(after.extra?.updatedBy).toEqual({ name: "Bob", email: "bob@x.co" });
    expect(after.extra?.acceptsUpdates).toBe(true);
    expect(after.hash).toBe(r.entry.hash);
    // contributor として書いている
    expect(last(fs.writes).authorEmail).toBe("bob@x.co");
    // 本文は更新され、手元の関係は外れている
    const body = fs.bodyDoc(id);
    expect(JSON.stringify(body.pages)).toContain("v2");
    expect(body.forkedFrom).toBeUndefined();
    expect(body.sharedRef).toBeUndefined();
    // 作者のフォルダ（noteContexts）は残る
    expect(body.noteContexts).toEqual(["lab"]);
    // 手元の doc の基準 hash と控えが新しくなる
    expect(r.doc.forkedFrom!.hash).toBe(after.hash);
    expect(saveForkBaseMock).toHaveBeenCalledTimes(1);
    expect(saveForkBaseMock.mock.calls[0][0]).toBe("local-1");
    expect(saveForkBaseMock.mock.calls[0][1].hash).toBe(after.hash);
    expect(JSON.parse(saveForkBaseMock.mock.calls[0][1].body).pages[0].blocks[0].content[0].text).toBe("v2");
  });

  it("題が「<共有の題> (forked)」のままなら共有の題を使う。変えていれば変えた題", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id);
    expect(doc.title).toBe("Procedure (forked)");
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    expect(fs.entry(id).extra?.title).toBe("Procedure");
    expect(fs.bodyDoc(id).title).toBe("Procedure");
    // 手元の題は変えない
    if (r.ok) expect(r.doc.title).toBe("Procedure (forked)");

    const doc2 = { ...(r as any).doc, title: "Procedure v2" } as GraphiumDocument;
    const r2 = await updateSharedNoteFromCopy(doc2, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r2.ok).toBe(true);
    expect(fs.entry(id).extra?.title).toBe("Procedure v2");
  });

  it("先に更新されていたら書かず、衝突と今の hash を返す", async () => {
    const { id } = await ownerShares(true);
    const bobDoc = await bobForks(id, "bob");
    const carolDoc = await bobForks(id, "carol");
    const first = await updateSharedNoteFromCopy(carolDoc, { root: ROOT, author: { name: "Carol", email: "c@x.co" }, hideSourceIds: "keep" as const });
    expect(first.ok).toBe(true);
    const writes = fs.writes.length;
    const r = await updateSharedNoteFromCopy(bobDoc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r).toEqual({ ok: false, conflict: true, currentHash: fs.entry(id).hash });
    expect(fs.writes.length).toBe(writes);
    expect(JSON.stringify(fs.bodyDoc(id).pages)).toContain("carol");
  });

  it("読んだあと・書く直前に更新されたときも、書く側の確認で衝突になる", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id);
    // 読み取りだけ古い版を返し、書く時点で版が進んでいる状況
    const real = invokeMock.getMockImplementation()!;
    let reads = 0;
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      if (cmd === "shared_read" && reads++ === 0) return real(cmd, args);
      if (cmd === "shared_write") {
        const cur = JSON.parse(fs.entries.get(`notes/${id}`)!);
        cur.entry.hash = "sha256:moved";
        fs.entries.set(`notes/${id}`, JSON.stringify(cur));
      }
      return real(cmd, args);
    });
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r).toEqual({ ok: false, conflict: true, currentHash: "sha256:moved" });
  });

  it("履歴の updated_by は、前の更新者（なければ作者）", async () => {
    const { id } = await ownerShares(true);
    const d1 = await bobForks(id, "v2");
    const r1 = await updateSharedNoteFromCopy(d1, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const h1 = fs.entry(id).history!;
    expect(last(h1).updated_by).toEqual(owner); // 作者の版が上書きされた
    const r2 = await updateSharedNoteFromCopy(
      { ...r1.doc, title: "Procedure" },
      { root: ROOT, author: owner, hideSourceIds: "keep" as const },
    );
    expect(r2.ok).toBe(true);
    const h2 = fs.entry(id).history!;
    expect(last(h2).updated_by).toEqual(bob); // Bob の版が上書きされた
    expect(fs.entry(id).extra?.updatedBy).toEqual({ name: "Ada", email: "ada@x.co" });
  });

  it("forkedFrom の無い doc は断る", async () => {
    const r = await updateSharedNoteFromCopy(makeDoc(), { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(false);
  });
});

describe("作者の再共有", () => {
  it("スイッチの切り替えのあとは、本文が同じなら衝突せず、受け付けも保たれる", async () => {
    const { id, ownerDoc } = await ownerShares(true);
    // setAcceptsUpdates で entry の hash は動いたが、本文は変わっていない
    expect(fs.entry(id).hash).not.toBe(ownerDoc.sharedRef!.hash);
    expect(fs.entry(id).extra?.bodyHash).toBe(ownerDoc.sharedRef!.bodyHash);
    const r = await shareNote(makeDoc("v3", { sharedRef: ownerDoc.sharedRef }), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    expect(fs.entry(id).extra?.acceptsUpdates).toBe(true);
    expect(last(fs.writes).expectedHash).toBeDefined();
    // 共有に成功したら、手元の sharedRef にも新しい本文の bodyHash が入る
    if (r.ok) expect(r.doc.sharedRef?.bodyHash).toBe(fs.entry(id).extra?.bodyHash);
  });

  it("restoreSharedVersion のあとも、本文が同じなら作者の再共有は衝突しない", async () => {
    const { id, ownerDoc } = await ownerShares(true);
    const doc = await bobForks(id, "bob");
    expect((await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const })).ok).toBe(true);
    // 作者が再共有（Bob の更新は本文が違うので衝突する）→ 戻すと本文は v1 に戻る
    const provider = await import("../../lib/storage/shared").then((m) => new m.LocalFolderSharedProvider(ROOT, owner));
    const names = await provider.listVersions(id);
    const rr = await restoreSharedVersion(id, names[0], { root: ROOT, author: owner });
    expect(rr.ok).toBe(true);
    expect(fs.entry(id).extra?.bodyHash).toBe(ownerDoc.sharedRef!.bodyHash);
    const r = await shareNote(makeDoc("v1", { sharedRef: ownerDoc.sharedRef }), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
  });

  it("他の人が更新したあとの作者の再共有は衝突になり、上書きしない", async () => {
    const { id, ownerDoc } = await ownerShares(true);
    const doc = await bobForks(id, "bob");
    const upd = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(upd.ok).toBe(true);
    // 他の人が本文を変えたので、bodyHash が違う → 手元の古い hash を渡して衝突する
    expect(fs.entry(id).extra?.bodyHash).not.toBe(ownerDoc.sharedRef!.bodyHash);
    const r = await shareNote(makeDoc("mine", { sharedRef: ownerDoc.sharedRef }), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect((r as any).conflict).toBe(true);
    expect((r as any).currentHash).toBe(fs.entry(id).hash);
    expect(JSON.stringify(fs.bodyDoc(id).pages)).toContain("bob");
  });

  it("受け付けていないノートの再共有は従来どおり（expectedHash なし）", async () => {
    const { id, ownerDoc } = await ownerShares(false);
    const r = await shareNote(makeDoc("v2", { sharedRef: ownerDoc.sharedRef }), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    expect(last(fs.writes).expectedHash).toBeUndefined();
    expect(fs.entry(id).extra?.acceptsUpdates).toBeUndefined();
  });
});

describe("restoreSharedVersion", () => {
  it("前の版の本文を今の版として書き直し、前の版は消えない", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "bad edit");
    const upd = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(upd.ok).toBe(true);
    const provider = await import("../../lib/storage/shared").then((m) => new m.LocalFolderSharedProvider(ROOT, owner));
    const names = await provider.listVersions(id);
    expect(names.length).toBeGreaterThan(0);
    const currentHash = fs.entry(id).hash;
    const r = await restoreSharedVersion(id, names[0], { root: ROOT, author: owner });
    expect(r.ok).toBe(true);
    expect(JSON.stringify(fs.bodyDoc(id).pages)).toContain("v1");
    expect(last(fs.writes).expectedHash).toBe(currentHash);
    expect(fs.entry(id).author).toEqual(owner);
    expect(fs.entry(id).extra?.acceptsUpdates).toBe(true);
    expect(fs.entry(id).extra?.updatedBy).toEqual({ name: "Ada", email: "ada@x.co" });
    expect((await provider.listVersions(id)).length).toBeGreaterThanOrEqual(names.length);
  });

  it("戻したあと、読める写しを戻した版に合わせる（作者以外は entryHash 付き）", async () => {
    setSharedFolders([{ ...createSharedFolder(ROOT), readableCopies: true }]);
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "bad edit");
    expect((await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const })).ok).toBe(true);
    fs.readable.length = 0;
    const provider = await import("../../lib/storage/shared").then((m) => new m.LocalFolderSharedProvider(ROOT, bob));
    const names = await provider.listVersions(id);
    const r = await restoreSharedVersion(id, names[0], { root: ROOT, author: bob, readable: { noteId: id } });
    expect(r.ok).toBe(true);
    expect(fs.readable.length).toBe(1);
    const call = fs.readable[0];
    expect(call.id).toBe(id);
    expect(call.authorEmail).toBe("bob@x.co");
    expect(call.entryHash).toBe(fs.entry(id).hash);
    expect(call.markdown).toContain("v1");
    expect(call.prov).toBeTruthy();
  });

  it("前のバージョンの Graphium が共有した版に戻しても、読める写しの来歴に、本文から消した相手を出さない", async () => {
    setSharedFolders([{ ...createSharedFolder(ROOT), readableCopies: true }]);
    const { id } = await ownerShares(true);
    // 前のバージョンは、消した相手の記録も共有の本文に入れていた
    const old = fs.bodyDoc(id);
    old.pages[0].knowledgeLinks = ["gone-note", "pdf:gone-asset"].map((targetNoteId) => ({
      id: targetNoteId, sourceBlockId: "b1", targetBlockId: "", targetNoteId, type: "reference", layer: "knowledge", createdBy: "human",
    }));
    // 戻すのは共有した人なので、消した相手は手元にあり（名前を引ける）、手元のノートにも記録が残っている
    const mediaIndex = [{ fileId: "gone-asset", type: "pdf", name: "消した資料.pdf", url: "media-server://gone-asset" }];
    const mine = { readable: { noteId: id, mediaIndex } as any, localRefs: async () => ({ isLocalId: () => true, own: [old] }) };
    const provider = await import("../../lib/storage/shared").then((m) => new m.LocalFolderSharedProvider(ROOT, owner));
    await provider.write(fs.entry(id), new TextEncoder().encode(JSON.stringify(old)));
    expect((await updateSharedNoteFromCopy(await bobForks(id), { root: ROOT, author: bob, hideSourceIds: "keep" as const })).ok).toBe(true);
    const names = await provider.listVersions(id);
    const r = await restoreSharedVersion(id, names[0], { root: ROOT, author: owner, ...mine });
    expect(r.ok).toBe(true);
    expect(last(fs.readable).markdown).toContain("v1");
    expect(last(fs.readable).prov).not.toMatch(/gone-|消した資料/);
    // 共有の本文は、戻した版の中身のまま（指紋で確かめた前の版をそのまま書く）
    expect(fs.bodyDoc(id).pages[0].knowledgeLinks).toEqual(old.pages[0].knowledgeLinks);
  });

  it("読み込み後に更新されていたら書かない", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id);
    await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    const name = last([...fs.versions.keys()]).split("/")[1];
    const real = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      if (cmd === "shared_write") {
        const cur = JSON.parse(fs.entries.get(`notes/${id}`)!);
        cur.entry.hash = "sha256:moved";
        fs.entries.set(`notes/${id}`, JSON.stringify(cur));
      }
      return real(cmd, args);
    });
    const r = await restoreSharedVersion(id, name, { root: ROOT, author: owner });
    expect(r).toEqual({ ok: false, conflict: true, currentHash: "sha256:moved" });
  });
});

describe("この版のアプリが知らない欄と 2 ページ目以降は、共有へ書かない", () => {
  it("更新の本文と読める写しに出さず、手元に返す doc には残す", async () => {
    setSharedFolders([{ ...createSharedFolder(ROOT), readableCopies: true }]);
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    const mine = {
      ...doc,
      relations: [{ type: "derivedFrom", to: { note: "n-secret", title: "ひみつの相手ノート" } }],
      pages: [
        { ...doc.pages[0], rowNotes: { row_1: "ひみつの行ノート" } },
        {
          id: "p2",
          title: "見えないページ",
          blocks: [{ id: "x1", type: "paragraph", content: [{ type: "text", text: "ひみつの 2 ページ目" }] }],
          labels: {},
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
    } as unknown as GraphiumDocument;
    const before = JSON.stringify(mine);
    const r = await updateSharedNoteFromCopy(mine, { root: ROOT, author: bob, noteId: "local-1", readable: { noteId: "note-b" }, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    // 共有の本文
    const body = fs.bodyDoc(id) as Record<string, any>;
    expect(JSON.stringify(body)).toContain("v2");
    expect(JSON.stringify(body)).not.toContain("ひみつ");
    expect(body).not.toHaveProperty("relations");
    expect(body.pages).toHaveLength(1);
    expect(body.pages[0]).not.toHaveProperty("rowNotes");
    // 読める写し
    const call = last(fs.readable.filter((a) => a.markdown !== null));
    expect(call.markdown).not.toContain("ひみつ");
    expect(call.prov).not.toContain("ひみつ");
    expect(call.prov).not.toContain("n-secret");
    // 3 者比較の控えは共有の本文と同じ（知らない欄を持たない）
    expect(saveForkBaseMock.mock.calls[0][1].body).not.toContain("ひみつ");
    // 手元: 渡した doc は変わらず、返す doc にも残る
    expect(JSON.stringify(mine)).toBe(before);
    const mineAfter = r.doc as unknown as Record<string, any>;
    expect(mineAfter.relations).toEqual((mine as any).relations);
    expect(mineAfter.pages).toHaveLength(2);
    expect(mineAfter.pages[0].rowNotes).toEqual({ row_1: "ひみつの行ノート" });
  });
});

describe("読める写しと、既にある共有ノートの扱い", () => {
  it("読める写しの来歴に、更新した人の手元の関係（forkedFrom / フォルダ名）を出さず、entryHash を渡す", async () => {
    setSharedFolders([{ ...createSharedFolder(ROOT), readableCopies: true }]);
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    const mine: GraphiumDocument = { ...doc, noteContexts: ["bob-private-folder"] as any };
    const r = await updateSharedNoteFromCopy(mine, { root: ROOT, author: bob, readable: { noteId: "note-b" }, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.readableCopy).toBe("written");
    const call = last(fs.readable.filter((a) => a.markdown !== null));
    expect(call.prov).not.toContain("bob-private-folder");
    expect(call.prov).not.toContain(doc.forkedFrom!.authorEmail);
    expect(call.markdown).not.toContain("bob-private-folder");
    expect(call.entryHash).toBe(fs.entry(id).hash);
    expect(call.authorEmail).toBe("bob@x.co");
  });

  it("restoreSharedVersion は、書き換えられた前の版を断る", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    const key = [...fs.versions.keys()][0];
    const stored = JSON.parse(fs.versions.get(key)!);
    stored.body_base64 = btoa(JSON.stringify({ ...fs.bodyDoc(id), title: "tampered" }));
    fs.versions.set(key, JSON.stringify(stored));
    const before = fs.entries.get(`notes/${id}`);
    const r = await restoreSharedVersion(id, key.split("/")[1], { root: ROOT, author: owner });
    expect(r.ok).toBe(false);
    expect((r as any).error).toMatch(/hash/);
    expect(fs.entries.get(`notes/${id}`)).toBe(before);
  });

  it("extra.blobs が壊れていても更新でき、形の合う要素だけを引き継ぐ", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    const tamper = (blobs: unknown) => {
      const stored = JSON.parse(fs.entries.get(`notes/${id}`)!);
      stored.entry.extra.blobs = blobs;
      fs.entries.set(`notes/${id}`, JSON.stringify(stored));
    };
    tamper([{ hash: 1 }, "x", null, { hash: "sha256:ok", uri: "u" }]);
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    expect(fs.entry(id).extra?.blobs).toEqual([{ hash: "sha256:ok", uri: "u" }]);

    const doc2 = (r as any).doc as GraphiumDocument;
    tamper("garbage");
    const r2 = await updateSharedNoteFromCopy(doc2, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r2.ok).toBe(true);
    expect(fs.entry(id).extra?.blobs).toBeUndefined();
  });
});

describe("チェックの件数の写し（extra.checklist）", () => {
  const check = (id: string, text: string, checked: boolean) => ({
    id,
    type: "checkListItem",
    props: { checked },
    content: [{ type: "text", text }],
    children: [],
  });

  async function ownerSharesChecks() {
    const base = makeDoc("v1");
    const doc = { ...base, pages: [{ ...base.pages[0], blocks: [check("c1", "粉を量る", false), check("c2", "こねる", false)] }] } as GraphiumDocument;
    const shared = await shareNote(doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!shared.ok) throw new Error("share failed");
    const id = shared.doc.sharedRef!.id;
    const r = await setAcceptsUpdates(id, true, { root: ROOT, author: owner });
    if (!r.ok) throw new Error("toggle failed");
    return id;
  }

  it("スイッチの切り替えでは、本文が同じなので写しもそのまま", async () => {
    const id = await ownerSharesChecks();
    const extra = fs.entry(id).extra!;
    expect(extra.checklist).toEqual({ checked: 0, total: 2, bodyHash: extra.bodyHash });
  });

  it("他の人の更新では、書く本文で数え直す（前の版の件数を引き継がない）", async () => {
    const id = await ownerSharesChecks();
    const forked = await forkSharedNote(id, { root: ROOT });
    if (!forked.ok) throw new Error("fork failed");
    const doc = {
      ...forked.doc,
      pages: [{ ...forked.doc.pages[0], blocks: [check("c1", "粉を量る", true), check("c2", "こねる", true), check("c3", "丸める", false)] }],
    } as GraphiumDocument;
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    const extra = fs.entry(id).extra!;
    expect(extra.checklist).toEqual({ checked: 2, total: 3, bodyHash: extra.bodyHash });
  });

  it("更新でチェックリストが無くなったら、写しも外れる", async () => {
    const id = await ownerSharesChecks();
    const doc = await bobForks(id, "no checks");
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    expect(fs.entry(id).extra?.checklist).toBeUndefined();
  });

  it("前の版に戻すと、写しも戻した本文のものになる", async () => {
    const id = await ownerSharesChecks();
    const doc = await bobForks(id, "no checks");
    const upd = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(upd.ok).toBe(true);
    const provider = await import("../../lib/storage/shared").then((m) => new m.LocalFolderSharedProvider(ROOT, owner));
    const names = await provider.listVersions(id);
    const r = await restoreSharedVersion(id, names[0], { root: ROOT, author: owner });
    expect(r.ok).toBe(true);
    const extra = fs.entry(id).extra!;
    expect(extra.checklist).toEqual({ checked: 0, total: 2, bodyHash: extra.bodyHash });
  });
});
