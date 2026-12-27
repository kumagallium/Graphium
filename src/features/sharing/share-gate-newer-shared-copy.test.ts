// @vitest-environment jsdom
// 共有フォルダ側の本文が新しい版のアプリの書いたものなら、再共有（shareGraphiumDocument）と
// 他人の写しからの更新（updateSharedNoteFromCopy）は上書きを断る（何も書かない・blob も置かない）。
// 新しい版でないとき（同じ版・古い版・版なし・読めない・既存が読めない）は、書く JSON が直す前と変わらない。
// Tauri invoke は、書き込み内容（shared_write の content 文字列）を取り出せるフェイクに差し替える。

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { MAX_DOCUMENT_VERSION } from "../../lib/document-version";
import { NEWER_SHARED_COPY_ERROR, NEWER_VERSION_SHARE_ERROR } from "../../lib/document-version-gate";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const saveForkBaseMock = vi.hoisted(() => vi.fn());
vi.mock("./fork-base", () => ({ saveForkBase: saveForkBaseMock }));

// 読める写しに渡る材料を見るため、写しの書き出しは差し替える
const syncReadableMock = vi.hoisted(() => vi.fn());
vi.mock("./readable-copy", () => ({ syncReadableCopy: syncReadableMock }));

import { shareNote, isSharedCopyNewer, prepareEntryDoc, canUpdateSharedNote, type ShareNoteOptions } from "./share-note";
import { shareKnowledge } from "./share-knowledge";
import { shareProposal, updateProposal } from "./share-proposal";
import { setAcceptsUpdates, updateSharedNoteFromCopy, restoreSharedVersion } from "./update-shared-note";
import { unshareEntry } from "./unshare-entry";
import { createComment } from "./shared-comments";
import { forkSharedNote } from "./fork-note";
import { appendHistory } from "./share-history";
import { parsePlanRowRef } from "./plan-row-ref";
import { collectAdoptedProposals } from "./proposal-apply";
import { buildChecklistMirror } from "./checklist-count";
import { computeBlobHash, computeSharedEntryHash, type SharedEntry } from "../../lib/storage/shared";
import { bytesToBase64 } from "@/lib/base64";
import type { GraphiumDocument } from "../../lib/document-types";
import type { AuthorIdentity } from "../document-provenance/types";

const ROOT = "/tmp/shared";
const owner: AuthorIdentity = { name: "Ada", email: "ada@x.co" };
const bob: AuthorIdentity = { name: "Bob", email: "bob@x.co" };
const T0 = "2026-06-01T00:00:00.000Z";
const T1 = "2026-06-02T00:00:00.000Z";

class FakeFs {
  entries = new Map<string, string>();
  blobs = new Map<string, string>();
  writes: any[] = [];
  /** true なら shared_read を失敗させる（共有側が読めない） */
  failRead = false;
  /** 前の版（受け付け中のノートの上書き前の控え）。key = `${id}/${name}` */
  versions = new Map<string, string>();
  /** shared_delete で作られた tombstone */
  tombstones = new Map<string, string>();
  install() {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string, args: any) => {
      switch (cmd) {
        case "shared_write": {
          const key = `${args.entryType}/${args.id}`;
          const cur = this.entries.get(key);
          if (cur !== undefined) {
            const curEntry = JSON.parse(cur).entry;
            if (curEntry.author.email !== args.authorEmail && (!curEntry.extra?.acceptsUpdates || args.expectedHash === undefined)) {
              throw new Error("Read-only");
            }
            if (args.expectedHash !== undefined && args.expectedHash !== curEntry.hash) {
              throw new Error(`SHARED_CONFLICT:${curEntry.hash}`);
            }
          }
          if (cur !== undefined && JSON.parse(cur).entry.extra?.acceptsUpdates) {
            this.versions.set(`${args.id}/${String(this.versions.size).padStart(13, "0")}-${"a".repeat(16)}.json`, cur);
          }
          this.writes.push(args);
          this.entries.set(key, args.content);
          return null;
        }
        case "shared_read": {
          if (this.failRead) throw new Error("not found");
          const v = this.entries.get(`${args.entryType}/${args.id}`);
          if (!v) throw new Error("not found");
          return v;
        }
        case "shared_blob_write":
          this.blobs.set(args.hash, args.contentBase64);
          return null;
        case "shared_blob_read": {
          const v = this.blobs.get(args.hash);
          if (!v) throw new Error("blob not found");
          return v;
        }
        case "shared_blob_exists":
          return this.blobs.has(args.hash);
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
        case "shared_delete":
          this.tombstones.set(`${args.entryType}/${args.id}`, args.tombstoneContent);
          this.entries.delete(`${args.entryType}/${args.id}`);
          return null;
        case "shared_conflict_copies":
          return [];
        case "shared_readable_sync":
          return null;
        default:
          throw new Error(`unmocked: ${cmd}`);
      }
    });
  }
  /** 最後に書かれた content（文字列そのまま） */
  lastContent(): string {
    return this.writes[this.writes.length - 1].content as string;
  }
  stored(id: string): { entry: any; body_base64: string } {
    for (const [k, v] of this.entries) if (k.endsWith(`/${id}`)) return JSON.parse(v);
    throw new Error(`no stored: ${id}`);
  }
  key(id: string): string {
    for (const k of this.entries.keys()) if (k.endsWith(`/${id}`)) return k;
    throw new Error(`no stored: ${id}`);
  }
  entry(id: string): any {
    return this.stored(id).entry;
  }
  body(id: string): GraphiumDocument {
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(this.stored(id).body_base64), (c) => c.charCodeAt(0))));
  }
  /** 共有側の本文を、文字列のまま差し替える（JSON として読めない本文など） */
  seedRawBody(id: string, raw: string) {
    const s = this.stored(id);
    s.body_base64 = bytesToBase64(new TextEncoder().encode(raw));
    this.entries.set(this.key(id), JSON.stringify(s));
  }
  /** 共有側のファイルに、新しい版のアプリが足した欄を入れる（entry.hash は変えない） */
  seed(id: string, mutate: (entry: any) => void, bodyDoc?: unknown) {
    const s = this.stored(id);
    mutate(s.entry);
    if (bodyDoc !== undefined) s.body_base64 = bytesToBase64(new TextEncoder().encode(JSON.stringify(bodyDoc)));
    this.entries.set(this.key(id), JSON.stringify(s));
  }
}

let fs: FakeFs;
beforeEach(() => {
  localStorage.clear();
  fs = new FakeFs();
  fs.install();
  saveForkBaseMock.mockReset();
  syncReadableMock.mockReset();
  syncReadableMock.mockResolvedValue({ status: "written" });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(T0));
});
afterEach(() => {
  vi.useRealTimers();
});

const text = (id: string, t: string) => ({ id, type: "paragraph", content: [{ type: "text", text: t }] });
const check = (id: string, t: string, checked: boolean) => ({
  id,
  type: "checkListItem",
  props: { checked },
  content: [{ type: "text", text: t }],
  children: [],
});

function makeDoc(overrides: Partial<GraphiumDocument> = {}, blocks: unknown[] = [text("b1", "hi")]): GraphiumDocument {
  return {
    version: 5,
    title: "Procedure",
    pages: [{ id: "p1", title: "Procedure", blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-05-04T00:00:00Z",
    modifiedAt: "2026-05-04T00:00:00Z",
    ...overrides,
  } as unknown as GraphiumDocument;
}

const advance = () => vi.setSystemTime(new Date(T1));

// ── 「直す前」の式の参照実装（share-note.ts / update-shared-note.ts の組み立てをそのまま写したもの）──

/** 直す前の shareGraphiumDocument（再共有）が書く content。共有フォルダは書く前の状態 */
async function referenceShareContent(
  doc: GraphiumDocument,
  entryType: "note" | "knowledge" | "proposal",
  extraFields: Record<string, unknown>,
  options: ShareNoteOptions,
  derivedFrom: string[] = [],
  /** 共有側の封筒。null は読めない（既存なし）とみなす */
  existingOverride?: SharedEntry | null,
): Promise<string> {
  const adoptedProposals = entryType === "proposal" ? [] : collectAdoptedProposals(doc);
  const prepared = await prepareEntryDoc(doc, options);
  if (!prepared.ok) throw new Error(prepared.error);
  const { entryDoc, blobs } = prepared;
  const id = doc.sharedRef!.id;
  const now = new Date().toISOString();
  const bodyJson = JSON.stringify(entryDoc);
  const body = new TextEncoder().encode(bodyJson);
  const existingEntry: SharedEntry | undefined =
    existingOverride === null ? undefined : (existingOverride ?? fs.stored(id).entry);
  const history = appendHistory(existingEntry);
  const accepting = entryType === "note" && existingEntry !== undefined && canUpdateSharedNote(existingEntry);
  const keptPlanRow =
    entryType === "note" && !("planRow" in extraFields) ? parsePlanRowRef(existingEntry?.extra?.planRow) : null;
  const bodyHash = await computeBlobHash(body);
  const checklist = entryType === "note" ? buildChecklistMirror(entryDoc, bodyHash) : undefined;
  const baseEntry: SharedEntry = {
    id,
    type: entryType,
    author: options.author,
    created_at: doc.sharedRef?.sharedAt ?? now,
    updated_at: now,
    hash: "",
    prov: { derived_from: derivedFrom },
    ...(history ? { history } : {}),
    extra: {
      title: doc.title,
      ...extraFields,
      ...(keptPlanRow ? { planRow: keptPlanRow } : {}),
      ...(adoptedProposals.length > 0 ? { adoptedProposals } : {}),
      ...(blobs.length > 0 ? { blobs } : {}),
      ...(accepting ? { acceptsUpdates: true } : {}),
      bodyHash,
      ...(checklist ? { checklist } : {}),
    },
  };
  const hash = await computeSharedEntryHash(baseEntry, body);
  return JSON.stringify({ entry: { ...baseEntry, hash }, body_base64: bytesToBase64(body) });
}

/** 直す前の updateSharedNoteFromCopy が書く content */
async function referenceUpdateContent(
  doc: GraphiumDocument,
  options: ShareNoteOptions,
  who: AuthorIdentity,
  /** 共有側の本文。読めないときは {}（今のコードと同じ） */
  existingDocOverride?: Partial<GraphiumDocument>,
): Promise<string> {
  const forkedFrom = doc.forkedFrom!;
  const existing: SharedEntry = fs.stored(forkedFrom.sharedId).entry;
  const existingDoc = existingDocOverride ?? (fs.body(forkedFrom.sharedId) as Partial<GraphiumDocument>);
  const sharedTitle = (existingDoc.title ?? (existing.extra?.title as string | undefined)) || "";
  const title = sharedTitle && doc.title === `${sharedTitle} (forked)` ? sharedTitle : doc.title;
  const prepared = await prepareEntryDoc({ ...doc, title }, options);
  if (!prepared.ok) throw new Error(prepared.error);
  const entryDoc: GraphiumDocument = { ...prepared.entryDoc, title };
  delete entryDoc.forkedFrom;
  delete entryDoc.sharedRef;
  if (existingDoc.noteContexts !== undefined) entryDoc.noteContexts = existingDoc.noteContexts;
  else delete entryDoc.noteContexts;
  const body = new TextEncoder().encode(JSON.stringify(entryDoc));
  const rawBlobs: unknown = existing.extra?.blobs;
  const prevBlobs = Array.isArray(rawBlobs)
    ? rawBlobs.filter((b) => !!b && typeof b === "object" && typeof (b as { hash?: unknown }).hash === "string")
    : [];
  const blobs = [...prevBlobs];
  for (const b of prepared.blobs) if (!blobs.some((x: any) => x.hash === b.hash)) blobs.push(b);
  const now = new Date().toISOString();
  const history = appendHistory(existing);
  const { history: _h, ...existingRest } = existing;
  void _h;
  const bodyHash = await computeBlobHash(body);
  const entry: SharedEntry = {
    ...existingRest,
    updated_at: now,
    hash: "",
    ...(history ? { history } : {}),
    extra: {
      ...existing.extra,
      title,
      blobs: blobs.length > 0 ? (blobs as any) : undefined,
      updatedBy: { name: who.name, email: who.email },
      bodyHash,
      checklist: buildChecklistMirror(entryDoc, bodyHash),
    },
  };
  const hash = await computeSharedEntryHash(entry, body);
  return JSON.stringify({ entry: { ...entry, hash }, body_base64: bytesToBase64(body) });
}

// ── 見本 ──

const extractFileId = (url: string): string | null => url.match(/^file-media:\/\/(.+)$/)?.[1] ?? null;
const fetchBytes = async (id: string): Promise<Uint8Array> => new Uint8Array(id === "A" ? [1, 2, 3] : [4, 5, 6]);
const mediaOptions = (author: AuthorIdentity): ShareNoteOptions => ({
  root: ROOT,
  author,
  blobRoot: "/tmp/blob",
  __test: { extractFileId, fetchBytes }, hideSourceIds: "keep" as const,
});

const provenanceWithAdopt = {
  revisions: [],
  agents: [],
  activities: [
    { id: "e1", type: "proposal_adopt", startedAt: "", endedAt: "", wasAssociatedWith: "a1", used: ["shared:prop-1"] },
  ],
} as unknown as GraphiumDocument["documentProvenance"];

const planRow = { planIds: ["plan-shared"], tableBlockId: "tbl-1", rowId: "row_a", rowName: "こね" };

/** 作者が共有し、受け付けを入れる。共有 id と作者側の doc を返す */
async function ownerShares(accepts: boolean, doc = makeDoc({ noteContexts: ["lab"] as any })) {
  const shared = await shareNote(doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
  if (!shared.ok) throw new Error("share failed");
  const id = shared.doc.sharedRef!.id;
  if (accepts) {
    const r = await setAcceptsUpdates(id, true, { root: ROOT, author: owner });
    if (!r.ok) throw new Error("toggle failed");
  }
  return { id, ownerDoc: shared.doc };
}

/** Bob が写しを作り、本文を編集して返す */
async function bobForks(id: string, t = "v2", blocks?: unknown[]): Promise<GraphiumDocument> {
  const forked = await forkSharedNote(id, { root: ROOT });
  if (!forked.ok) throw new Error("fork failed");
  return {
    ...forked.doc,
    pages: [{ ...forked.doc.pages[0], blocks: blocks ?? [text("b1", t)] }],
  } as GraphiumDocument;
}

// ───────────────────────────────────────────────

const NEWER = MAX_DOCUMENT_VERSION + 1;
const WRITE_CMDS = ["shared_write", "shared_blob_write", "shared_readable_sync"];

const clearCalls = () => {
  invokeMock.mockClear();
  syncReadableMock.mockClear();
  saveForkBaseMock.mockClear();
};
const cmds = (): string[] => invokeMock.mock.calls.map((c) => c[0] as string);
const countOfCmds = (): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const c of cmds()) out[c] = (out[c] ?? 0) + 1;
  return out;
};

/** 何も書いていない・blob も置いていない・読める写しも触っていない・控えも更新していない */
function expectNothingWritten() {
  for (const c of cmds()) expect(WRITE_CMDS).not.toContain(c);
  expect(cmds().filter((c) => c.startsWith("shared_blob_"))).toEqual([]);
  expect(syncReadableMock).not.toHaveBeenCalled();
  expect(saveForkBaseMock).not.toHaveBeenCalled();
}

/** 共有側の本文を、版だけ差し替える（version に undefined を渡すと版のキーを外す） */
function setSharedVersion(id: string, version: number | undefined) {
  const body: any = { ...fs.body(id) };
  if (version === undefined) delete body.version;
  else body.version = version;
  fs.seed(id, () => {}, body);
}

/** 画像（file-media://B。まだ blob に置いていない中身）つきのノート */
const mediaDocB = (): GraphiumDocument => makeDoc({}, [text("b1", "v1"), { id: "m1", type: "image", props: { url: "file-media://B" } }]);
const mediaDocA = (): GraphiumDocument => makeDoc({}, [text("b1", "v1"), { id: "m1", type: "image", props: { url: "file-media://A" } }]);

describe("関所: 共有側の本文が新しい版なら、再共有は何も書かずに断る", () => {
  it("ノート（媒体つき）: blob を置く前に止まる", async () => {
    const first = await shareNote(mediaDocA(), mediaOptions(owner));
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    setSharedVersion(id, NEWER);
    const before = fs.entries.get(fs.key(id));
    const blobsBefore = fs.blobs.size;
    advance();
    clearCalls();
    // 新しい中身の画像（B）を足した再共有。関所が無ければ B の blob を置く
    const r = await shareNote({ ...first.doc, pages: mediaDocB().pages }, { ...mediaOptions(owner), readable: {} as any });
    expect(r).toStrictEqual({ ok: false, error: NEWER_SHARED_COPY_ERROR });
    expectNothingWritten();
    expect(fs.entries.get(fs.key(id))).toBe(before);
    expect(fs.blobs.size).toBe(blobsBefore);
  });

  it("ナレッジ", async () => {
    const first = await shareKnowledge(makeDoc({ wikiMeta: { kind: "summary" } as any }), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    setSharedVersion(first.doc.sharedRef!.id, NEWER);
    clearCalls();
    const r = await shareKnowledge(first.doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r).toStrictEqual({ ok: false, error: NEWER_SHARED_COPY_ERROR });
    expectNothingWritten();
  });

  it("提案（updateProposal）", async () => {
    const options = { root: ROOT, author: bob };
    const input = { target: "target-1", targetHash: "sha256:t", targetTitle: "元" };
    const first = await shareProposal(makeDoc(), input, options);
    if (!first.ok) throw new Error("share failed");
    setSharedVersion(first.doc.sharedRef!.id, NEWER);
    clearCalls();
    const r = await updateProposal(first.doc, input, options);
    expect(r).toStrictEqual({ ok: false, error: NEWER_SHARED_COPY_ERROR });
    expectNothingWritten();
  });

  it("受け付け中のノートで、協力者が新しい版で更新したあとの作者の再共有は、衝突でなく新しい版のエラー", async () => {
    const { id, ownerDoc } = await ownerShares(true);
    const bobDoc = await bobForks(id, "v2");
    advance();
    expect((await updateSharedNoteFromCopy(bobDoc, { root: ROOT, author: bob, hideSourceIds: "keep" as const })).ok).toBe(true);
    // 手元の sharedRef.hash は古い（協力者の更新で共有側の hash が動いた）
    expect(ownerDoc.sharedRef!.hash).not.toBe(fs.entry(id).hash);

    // 比較: 本文が新しい版でなければ、今までどおり衝突を返す
    clearCalls();
    const conflict = await shareNote(ownerDoc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(conflict.ok).toBe(false);
    expect((conflict as any).conflict).toBe(true);

    setSharedVersion(id, NEWER);
    clearCalls();
    const r = await shareNote(ownerDoc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r).toStrictEqual({ ok: false, error: NEWER_SHARED_COPY_ERROR });
    expect((r as any).conflict).toBeUndefined();
    expectNothingWritten();
  });
});

describe("関所: 他人の写しへの更新", () => {
  it("共有の本文が新しい版なら同じエラーで、何も書かない（媒体を足した更新でも blob を置かない）", async () => {
    const { id } = await ownerShares(true);
    const forked = await bobForks(id, "v2");
    const doc = { ...forked, pages: [{ ...forked.pages[0], blocks: mediaDocB().pages[0].blocks }] } as GraphiumDocument;
    setSharedVersion(id, NEWER);
    const before = fs.entries.get(fs.key(id));
    advance();
    clearCalls();
    const r = await updateSharedNoteFromCopy(doc, { ...mediaOptions(bob), noteId: "local-1", readable: {} as any });
    expect(r).toStrictEqual({ ok: false, error: NEWER_SHARED_COPY_ERROR });
    expectNothingWritten();
    expect(fs.entries.get(fs.key(id))).toBe(before);
  });

  it("順番: 受け付けていない → 今までどおり受け付けのエラー（新しい版でも）", async () => {
    const { id } = await ownerShares(false);
    const doc = await bobForks(id, "v2");
    setSharedVersion(id, NEWER);
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r).toStrictEqual({ ok: false, error: "The author is not accepting updates to this note." });
  });

  it("順番: 読んだ版と違う → 今までどおり conflict（新しい版でも）", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    setSharedVersion(id, NEWER);
    fs.seed(id, (e) => (e.hash = "sha256:someone-else"));
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r).toStrictEqual({ ok: false, conflict: true, currentHash: "sha256:someone-else" });
  });
});

describe("新しい版でないときは、今までと変わらない（書く JSON も、invoke の種類と回数も）", () => {
  const variants: [string, (id: string) => void][] = [
    ["同じ版", (id) => setSharedVersion(id, MAX_DOCUMENT_VERSION)],
    ["古い版", (id) => setSharedVersion(id, 3)],
    ["version 無し", (id) => setSharedVersion(id, undefined)],
    ["JSON として読めない", (id) => fs.seedRawBody(id, "not json {")],
  ];

  // 回数: 共有側を読む（provider.read）と書く（provider.write の事前確認 + 書き込み）。
  // 関所の前（HEAD）は prepareEntryDoc → provider.read → provider.write の順で、関所のあとは
  // provider.read → prepareEntryDoc → provider.write。同じ呼び出しを並べ替えただけなので回数は同じ

  async function reshareCase(setup: (id: string) => void, readable: boolean) {
    const first = await shareNote(mediaDocA(), mediaOptions(owner));
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    setup(id);
    if (!readable) fs.failRead = true;
    advance();
    const next = { ...first.doc, title: "改題" };
    const options = mediaOptions(owner);
    const expected = await referenceShareContent(next, "note", { noteContexts: next.noteContexts ?? [] }, options, [], readable ? undefined : null);
    clearCalls();
    const r = await shareNote(next, options);
    return { r, expected, id };
  }

  // 基準: 共有側が読めるときの回数（HEAD と同じ呼び出しの数）。読める版でもこの回数は変わらない
  let baseline: Record<string, number>;
  it("基準の回数（同じ版）", async () => {
    const { r, expected } = await reshareCase(variants[0][1], true);
    expect(r.ok).toBe(true);
    expect(fs.lastContent()).toBe(expected);
    baseline = countOfCmds();
    // 共有側を読む: locate 込みで shared_read、書く: 事前確認の shared_read + shared_write 1 回
    expect(baseline.shared_write).toBe(1);
    expect(baseline.shared_read).toBeGreaterThanOrEqual(2);
  });

  it.each(variants)("再共有（ノート）: %s", async (_name, setup) => {
    const { r, expected } = await reshareCase(setup, true);
    expect(r.ok).toBe(true);
    expect(fs.lastContent()).toBe(expected);
    expect(countOfCmds()).toEqual(baseline);
  });

  it("再共有（ノート）: 既存が読めない（shared_read が失敗）", async () => {
    const { r, expected } = await reshareCase(() => {}, false);
    expect(r.ok).toBe(true);
    expect(fs.lastContent()).toBe(expected);
    // 共有側を探す provider.read は、見つからないと全フォルダを順に確かめる（provider の動きで、
    // 関所の前後で同じ）。shared_read の数だけが、見つかるときと違う。ほかの種類と回数は同じ
    expect(countOfCmds()).toEqual({ ...baseline, shared_read: 9 });
  });

  it("再共有（ナレッジ・提案）: 版なし・読めない本文でも書く JSON が変わらない", async () => {
    const k = await shareKnowledge(makeDoc({ wikiMeta: { kind: "summary" } as any }), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!k.ok) throw new Error("share failed");
    setSharedVersion(k.doc.sharedRef!.id, undefined);
    advance();
    const kNext = { ...k.doc, title: "改題" };
    const kExpected = await referenceShareContent(kNext, "knowledge", { wikiKind: "summary" }, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect((await shareKnowledge(kNext, { root: ROOT, author: owner, hideSourceIds: "keep" as const })).ok).toBe(true);
    expect(fs.lastContent()).toBe(kExpected);

    const options = { root: ROOT, author: bob, hideSourceIds: "keep" as const };
    const input = { target: "target-1", targetHash: "sha256:t", targetTitle: "元" };
    const p = await shareProposal(makeDoc(), input, options);
    if (!p.ok) throw new Error("share failed");
    fs.seedRawBody(p.doc.sharedRef!.id, "not json");
    advance();
    const pNext = { ...p.doc, title: "改題" };
    const pExpected = await referenceShareContent(
      pNext,
      "proposal",
      { target: "target-1", targetHash: "sha256:t", targetTitle: "元" },
      options,
      ["target-1"],
    );
    expect((await updateProposal(pNext, input, options)).ok).toBe(true);
    expect(fs.lastContent()).toBe(pExpected);
  });

  // 更新（他人の写し）
  async function updateCase(setup: (id: string) => void, existingDocOverride?: Partial<GraphiumDocument>) {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    setup(id);
    advance();
    const options = mediaOptions(bob);
    const expected = await referenceUpdateContent(doc, options, bob, existingDocOverride);
    clearCalls();
    const r = await updateSharedNoteFromCopy(doc, { ...options, noteId: "local-1" });
    return { r, expected };
  }

  let updateBaseline: Record<string, number>;
  it("基準の回数（更新・同じ版）", async () => {
    const { r, expected } = await updateCase(variants[0][1]);
    expect(r.ok).toBe(true);
    expect(fs.lastContent()).toBe(expected);
    updateBaseline = countOfCmds();
    expect(updateBaseline.shared_write).toBe(1);
  });

  it.each(variants)("他人の写しへの更新: %s", async (name, setup) => {
    // JSON として読めない本文は、今のコードは {} として扱って更新を通す
    const { r, expected } = await updateCase(setup, name === "JSON として読めない" ? {} : undefined);
    expect(r.ok).toBe(true);
    expect(fs.lastContent()).toBe(expected);
    expect(countOfCmds()).toEqual(updateBaseline);
    expect(saveForkBaseMock).toHaveBeenCalledTimes(1);
  });

  it("他人の写しへの更新: 共有側が読めないときは、今までどおりエラーで何も書かない", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    fs.failRead = true;
    clearCalls();
    const r = await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(false);
    expect((r as any).error).not.toBe(NEWER_SHARED_COPY_ERROR);
    expectNothingWritten();
  });
});

describe("新規の共有・手元の版の関所", () => {
  it("新規の共有は、共有側を読みに行かない（書く前の確認の 1 回だけ）", async () => {
    clearCalls();
    const r = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    // 再共有では provider.read（shared_read）が増える。新規は書く前の存在確認の 1 回だけ
    expect(countOfCmds().shared_read).toBe(1);
    const reshare = await shareNote((r as any).doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(reshare.ok).toBe(true);
    clearCalls();
    advance();
    await shareNote((r as any).doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(countOfCmds().shared_read).toBeGreaterThan(1);
  });

  it("手元の文書が新しい版なら、今までどおり NEWER_VERSION_SHARE_ERROR で、共有側を読む前に返る", async () => {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    setSharedVersion(first.doc.sharedRef!.id, NEWER);
    clearCalls();
    const r = await shareNote({ ...first.doc, version: NEWER as any }, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r).toStrictEqual({ ok: false, error: NEWER_VERSION_SHARE_ERROR });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("更新でも、手元の写しが新しい版なら NEWER_VERSION_SHARE_ERROR（共有側を読む前）", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    setSharedVersion(id, NEWER);
    clearCalls();
    const r = await updateSharedNoteFromCopy({ ...doc, version: NEWER as any }, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r).toStrictEqual({ ok: false, error: NEWER_VERSION_SHARE_ERROR });
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe("isSharedCopyNewer（共有フォルダの本文が新しい版か。移す操作が使う）", () => {
  async function shared() {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    return first.doc.sharedRef!.id;
  }

  it("新しい版は true。数字だけの文字列の版（\"7\"）も true", async () => {
    const id = await shared();
    setSharedVersion(id, NEWER);
    expect(await isSharedCopyNewer(id, ROOT)).toBe(true);
    fs.seed(id, () => {}, { ...fs.body(id), version: String(NEWER) });
    expect(await isSharedCopyNewer(id, ROOT)).toBe(true);
  });

  it("同じ版・古い版・版なし・数として読めない版は false", async () => {
    const id = await shared();
    for (const v of [MAX_DOCUMENT_VERSION, 1, undefined]) {
      setSharedVersion(id, v);
      expect(await isSharedCopyNewer(id, ROOT), String(v)).toBe(false);
    }
    fs.seed(id, () => {}, { ...fs.body(id), version: "abc" });
    expect(await isSharedCopyNewer(id, ROOT)).toBe(false);
  });

  it("本文が JSON でない・その id が無い・読めないときは false（例外にしない）", async () => {
    const id = await shared();
    fs.seedRawBody(id, "not json {");
    expect(await isSharedCopyNewer(id, ROOT)).toBe(false);
    expect(await isSharedCopyNewer("00000000-0000-7000-8000-000000000000", ROOT)).toBe(false);
    fs.failRead = true;
    expect(await isSharedCopyNewer(id, ROOT)).toBe(false);
  });

  it("identity 無しの provider で読め、何も書かない", async () => {
    const id = await shared();
    setSharedVersion(id, NEWER);
    clearCalls();
    expect(await isSharedCopyNewer(id, ROOT)).toBe(true);
    for (const c of cmds()) expect(WRITE_CMDS).not.toContain(c);
    expect(cmds()).toContain("shared_read");
  });
});

describe("止めてはいけない操作は、共有側の本文が新しい版でも止まらない", () => {
  it("restoreSharedVersion: 前の版のバイト列がそのまま書かれ、成功する", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    advance();
    expect((await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const })).ok).toBe(true);
    const previousName = (await invokeMock("shared_versions_list", { id })) as string[];
    expect(previousName.length).toBeGreaterThan(0);
    const previousBody = JSON.parse(fs.versions.get(`${id}/${previousName[0]}`)!).body_base64 as string;
    setSharedVersion(id, NEWER);
    expect(isNewerBody(fs.body(id))).toBe(true);
    const r = await restoreSharedVersion(id, previousName[0], { root: ROOT, author: owner });
    expect(r.ok).toBe(true);
    expect(fs.stored(id).body_base64).toBe(previousBody);
    expect(fs.body(id).version).toBe(5);
  });

  it("unshareEntry: 成功し、tombstone になる", async () => {
    const { id } = await ownerShares(false);
    setSharedVersion(id, NEWER);
    const r = await unshareEntry(id, { root: ROOT, author: owner });
    expect(r.ok).toBe(true);
    const tomb = [...fs.tombstones.entries()].find(([k]) => k.endsWith(`/${id}`));
    expect(tomb).toBeDefined();
    expect(JSON.parse(tomb![1]).entry.status).toBe("unshared");
    expect(() => fs.key(id)).toThrow();
  });

  it("setAcceptsUpdates: 成功し、本文のバイト列は変わらず版 7 のまま", async () => {
    const { id } = await ownerShares(false);
    setSharedVersion(id, NEWER);
    const bodyBefore = fs.stored(id).body_base64;
    const r = await setAcceptsUpdates(id, true, { root: ROOT, author: owner });
    expect(r.ok).toBe(true);
    expect(fs.stored(id).body_base64).toBe(bodyBefore);
    expect(fs.body(id).version).toBe(NEWER);
    expect(fs.entry(id).extra.acceptsUpdates).toBe(true);
  });

  it("別の id の新規の共有は成功する", async () => {
    const { id } = await ownerShares(false);
    setSharedVersion(id, NEWER);
    const other = await shareNote(makeDoc({ title: "別のノート" }), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(other.ok).toBe(true);
    if (other.ok) expect(other.doc.sharedRef!.id).not.toBe(id);
  });

  it("コメントの作成は成功する", async () => {
    const { id } = await ownerShares(false);
    setSharedVersion(id, NEWER);
    const r = await createComment({ root: ROOT, author: bob, target: id, targetHash: fs.entry(id).hash, text: "指摘です" });
    expect(r.ok).toBe(true);
    expect([...fs.entries.keys()].some((k) => k.startsWith("comments/"))).toBe(true);
  });
});

function isNewerBody(b: unknown): boolean {
  return (b as { version?: number }).version === NEWER;
}
