// @vitest-environment jsdom
// 再共有（shareGraphiumDocument）と、他人の写しからの更新（updateSharedNoteFromCopy）が、
// 共有フォルダ側に既にあった「知らない欄」（封筒・本文）を消さないことのテスト。
// 手元の文書の知らない欄・2 ページ目以降は、今までどおり共有へ出さない。
// Tauri invoke は、書き込み内容（shared_write の content 文字列）を取り出せるフェイクに差し替える。

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const saveForkBaseMock = vi.hoisted(() => vi.fn());
vi.mock("./fork-base", () => ({ saveForkBase: saveForkBaseMock }));

// 読める写しに渡る材料を見るため、写しの書き出しは差し替える
const syncReadableMock = vi.hoisted(() => vi.fn());
vi.mock("./readable-copy", () => ({ syncReadableCopy: syncReadableMock }));

import { shareNote, shareGraphiumDocument, prepareEntryDoc, canUpdateSharedNote, type ShareNoteOptions } from "./share-note";
import { shareKnowledge } from "./share-knowledge";
import { shareProposal, updateProposal } from "./share-proposal";
import { setAcceptsUpdates, updateSharedNoteFromCopy } from "./update-shared-note";
import { forkSharedNote } from "./fork-note";
import { appendHistory } from "./share-history";
import { parsePlanRowRef } from "./plan-row-ref";
import { collectAdoptedProposals } from "./proposal-apply";
import { buildChecklistMirror } from "./checklist-count";
import { KNOWN_EXTRA_KEYS_BY_TYPE } from "./entry-unknown-fields";
import { computeBlobHash, computeSharedEntryHash, type SharedEntry } from "../../lib/storage/shared";
import { bytesToBase64 } from "@/lib/base64";
import type { GraphiumDocument } from "../../lib/document-types";
import type { AuthorIdentity } from "../document-provenance/types";
import { withFutureFields, lostFutureFields } from "../../lib/document-unknown-fields.test-helpers";

const ROOT = "/tmp/shared";
const owner: AuthorIdentity = { name: "Ada", email: "ada@x.co" };
const bob: AuthorIdentity = { name: "Bob", email: "bob@x.co" };
const T0 = "2026-06-01T00:00:00.000Z";
const T1 = "2026-06-02T00:00:00.000Z";

class FakeFs {
  entries = new Map<string, string>();
  blobs = new Map<string, string>();
  writes: any[] = [];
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
          this.writes.push(args);
          this.entries.set(key, args.content);
          return null;
        }
        case "shared_read": {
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
): Promise<string> {
  const adoptedProposals = entryType === "proposal" ? [] : collectAdoptedProposals(doc);
  const prepared = await prepareEntryDoc(doc, options);
  if (!prepared.ok) throw new Error(prepared.error);
  const { entryDoc, blobs } = prepared;
  const id = doc.sharedRef!.id;
  const now = new Date().toISOString();
  const bodyJson = JSON.stringify(entryDoc);
  const body = new TextEncoder().encode(bodyJson);
  const existingEntry: SharedEntry = fs.stored(id).entry;
  const history = appendHistory(existingEntry);
  const accepting = entryType === "note" && canUpdateSharedNote(existingEntry);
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
async function referenceUpdateContent(doc: GraphiumDocument, options: ShareNoteOptions, who: AuthorIdentity): Promise<string> {
  const forkedFrom = doc.forkedFrom!;
  const existing: SharedEntry = fs.stored(forkedFrom.sharedId).entry;
  const existingDoc = fs.body(forkedFrom.sharedId) as Partial<GraphiumDocument>;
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

describe("知らないものを持たない封筒・本文では、書く JSON が直す前と 1 バイトも変わらない", () => {
  it("ノートの再共有: 計画の行・取り込んだ提案・media blob・受け付け中・チェックリストあり", async () => {
    const doc = makeDoc(
      { noteContexts: ["lab"] as any, documentProvenance: provenanceWithAdopt },
      [text("b1", "v1"), check("c1", "こねる", true), check("c2", "焼く", false), { id: "m1", type: "image", props: { url: "file-media://A" } }],
    );
    const opts = mediaOptions(owner);
    const first = await shareNote(doc, { ...opts, planRow });
    if (!first.ok) throw new Error("share failed");
    expect((await setAcceptsUpdates(first.doc.sharedRef!.id, true, { root: ROOT, author: owner })).ok).toBe(true);
    advance();
    const next = { ...first.doc, title: "改題" };
    const nextOptions = { ...opts, planRow: { ...planRow, rowName: "こね（改）" } };
    const expected = await referenceShareContent(next, "note", { noteContexts: next.noteContexts ?? [], planRow: nextOptions.planRow }, nextOptions);
    const r = await shareNote(next, nextOptions);
    expect(r.ok).toBe(true);
    expect(fs.lastContent()).toBe(expected);
  });

  it("ノートの再共有: 計画の行を渡さない（前の版のものを残す）・チェックリスト無し・受け付けなし", async () => {
    const first = await shareNote(makeDoc({ noteContexts: ["lab"] as any }), { root: ROOT, author: owner, planRow, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    advance();
    const next = { ...first.doc, noteContexts: ["新"] as any };
    const options = { root: ROOT, author: owner, hideSourceIds: "keep" as const };
    const expected = await referenceShareContent(next, "note", { noteContexts: ["新"] }, options);
    await shareNote(next, options);
    expect(fs.lastContent()).toBe(expected);
  });

  it("作者の再共有: 既存の封筒に extra.updatedBy（協力者の更新のあと）があっても、直す前と同じ（updatedBy は落ちる）", async () => {
    const { id, ownerDoc } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    advance();
    expect((await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const })).ok).toBe(true);
    expect(fs.entry(id).extra.updatedBy).toEqual({ name: "Bob", email: "bob@x.co" });
    advance();
    const next = { ...ownerDoc, sharedRef: { ...ownerDoc.sharedRef!, hash: fs.entry(id).hash, bodyHash: fs.entry(id).extra.bodyHash } };
    const options = { root: ROOT, author: owner, hideSourceIds: "keep" as const };
    const expected = await referenceShareContent(next, "note", { noteContexts: next.noteContexts ?? [] }, options);
    expect((await shareNote(next, options)).ok).toBe(true);
    expect(fs.lastContent()).toBe(expected);
    expect(fs.entry(id).extra.updatedBy).toBeUndefined();
  });

  it("ナレッジの再共有", async () => {
    const doc = makeDoc({ wikiMeta: { kind: "summary" } as any });
    const first = await shareKnowledge(doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    advance();
    const next = { ...first.doc, title: "改題" };
    const expected = await referenceShareContent(next, "knowledge", { wikiKind: "summary" }, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    await shareKnowledge(next, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(fs.lastContent()).toBe(expected);
  });

  it("提案の再共有（基準版 blob 付き）", async () => {
    const options = { root: ROOT, author: bob, blobRoot: "/tmp/blob", hideSourceIds: "keep" as const };
    const input = { target: "target-1", targetHash: "sha256:t", targetTitle: "元", message: "直しました", base: '{"base":1}' };
    const first = await shareProposal(makeDoc(), input, options);
    if (!first.ok) throw new Error("share failed");
    advance();
    const next = { ...first.doc, title: "改題" };
    // 基準版 blob は content-addressed（同じ入力から同じ BlobRef）
    const extra = JSON.parse(JSON.stringify(fs.entry(first.doc.sharedRef!.id).extra));
    const expected = await referenceShareContent(
      next,
      "proposal",
      { target: "target-1", targetHash: "sha256:t", targetTitle: "元", message: "直しました", baseRef: extra.baseRef },
      options,
      ["target-1"],
    );
    await updateProposal(next, input, options);
    expect(fs.lastContent()).toBe(expected);
  });

  it("他人の写しへの更新（blob あり・チェックリストあり/なし）", async () => {
    const { id } = await ownerShares(true, makeDoc({ noteContexts: ["lab"] as any }, [text("b1", "v1"), { id: "m1", type: "image", props: { url: "file-media://A" } }]));
    // media 付きで共有し直す（blob を持つ封筒にする）
    const s = await shareNote({ ...(await ownerSharesDocOf(id)) }, mediaOptions(owner));
    expect(s.ok).toBe(true);
    for (const blocks of [[text("b1", "v2")], [check("c1", "こねる", true), check("c2", "焼く", false)]]) {
      const doc = await bobForks(id, "x", blocks);
      advance();
      const options = { ...mediaOptions(bob) };
      const expected = await referenceUpdateContent(doc, options, bob);
      const r = await updateSharedNoteFromCopy(doc, options);
      expect(r.ok).toBe(true);
      expect(fs.lastContent()).toBe(expected);
    }
  });
});

/** 共有済みのノートの作者側の doc（media 付きに差し替えたもの） */
async function ownerSharesDocOf(id: string): Promise<GraphiumDocument> {
  const body = fs.body(id);
  return {
    ...body,
    pages: [{ ...body.pages[0], blocks: [text("b1", "v1"), { id: "m1", type: "image", props: { url: "file-media://A" } }] }],
    sharedRef: { id, type: "note", sharedAt: T0, hash: fs.entry(id).hash, bodyHash: fs.entry(id).extra.bodyHash },
  } as unknown as GraphiumDocument;
}

// ───────────────────────────────────────────────

/** 共有側の封筒に、新しい版のアプリが足した欄を入れる */
const seedEnvelope = (entry: any) => {
  entry.futureEnvelopeField = { a: 1 };
  entry.prov.futureProvField = "p";
  entry.extra.futureExtraField = [1, 2];
};
const expectEnvelopeKept = (entry: any) => {
  expect(entry.futureEnvelopeField).toEqual({ a: 1 });
  expect(entry.prov.futureProvField).toBe("p");
  expect(entry.extra.futureExtraField).toEqual([1, 2]);
};

describe("共有側にあった知らない欄は、再共有・更新のあとも残る", () => {
  it("ノートの再共有: 封筒（直下・prov・extra）と本文（欄・2 ページ目以降・先頭ページの ID）が残る", async () => {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    const seeded = withFutureFields(fs.body(id), { newerVersion: false });
    fs.seed(id, seedEnvelope, seeded);
    advance();
    // 手元は先頭ページの ID が違う
    const local = { ...first.doc, pages: [{ ...first.doc.pages[0], id: "p-local" }] } as GraphiumDocument;
    const r = await shareNote(local, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    expectEnvelopeKept(fs.entry(id));
    expect(lostFutureFields(fs.body(id), seeded)).toEqual([]);
    expect(fs.body(id).pages[0].id).toBe("p1");
    // 戻り値の entry も書いたものと同じ
    if (r.ok) expect(r.entry).toEqual(fs.entry(id));
  });

  it("ノートの再共有: 共有側が版 6・手元が版 7（箱ひげ図を足した）、その逆でも、本文の知らない欄が残る（D-12）", async () => {
    const box = { id: "c1", type: "chart", props: { config: JSON.stringify({ chartType: "box", series: [] }) }, children: [] };
    const first = await shareNote(makeDoc({ version: 6 } as Partial<GraphiumDocument>), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    expect(fs.body(id).version).toBe(6);
    // 共有側（版 6）に、新しい版が足した知らない欄と 2 ページ目
    const seeded6 = withFutureFields(fs.body(id), { newerVersion: false });
    fs.seed(id, seedEnvelope, seeded6);
    advance();
    // 6 → 7: 手元で箱ひげ図を足して再共有
    const with7 = { ...first.doc, pages: [{ ...first.doc.pages[0], blocks: [...(first.doc.pages[0].blocks as unknown[]), box] }] } as GraphiumDocument;
    const r7 = await shareNote(with7, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r7.ok).toBe(true);
    expect(fs.body(id).version).toBe(7);
    // 「(d) 新しい版の番号」は番号を持ち越したかの項目。6・7 は本文から付け直すので見ない
    expect(lostFutureFields(fs.body(id), seeded6).filter((l) => !l.startsWith("(d)"))).toEqual([]);
    // 7 → 6: 共有側（版 7）に知らない欄を入れ直し、手元で箱ひげ図を消して再共有
    if (!r7.ok) return;
    const seeded7 = withFutureFields({ ...fs.body(id), pages: [fs.body(id).pages[0]] } as GraphiumDocument, { newerVersion: false });
    fs.seed(id, seedEnvelope, seeded7);
    const back6 = { ...r7.doc, pages: [{ ...r7.doc.pages[0], blocks: (r7.doc.pages[0].blocks as any[]).filter((b) => b.id !== "c1") }] } as GraphiumDocument;
    const r6 = await shareNote(back6, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r6.ok).toBe(true);
    expect(fs.body(id).version).toBe(6);
    expect(lostFutureFields(fs.body(id), seeded7).filter((l) => !l.startsWith("(d)"))).toEqual([]);
  });

  it("ナレッジの再共有（wikiMeta の中の知らない欄は対象外）", async () => {
    const first = await shareKnowledge(makeDoc({ wikiMeta: { kind: "summary" } as any }), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    const seeded = withFutureFields(fs.body(id), { newerVersion: false });
    fs.seed(id, seedEnvelope, seeded);
    advance();
    await shareKnowledge(first.doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expectEnvelopeKept(fs.entry(id));
    expect(lostFutureFields(fs.body(id), seeded).filter((l) => !l.startsWith("(a')"))).toEqual([]);
  });

  it("提案の再共有", async () => {
    const options = { root: ROOT, author: bob };
    const input = { target: "target-1", targetHash: "sha256:t", targetTitle: "元" };
    const first = await shareProposal(makeDoc(), input, options);
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    const seeded = withFutureFields(fs.body(id), { newerVersion: false });
    fs.seed(id, seedEnvelope, seeded);
    advance();
    await updateProposal(first.doc, input, options);
    expectEnvelopeKept(fs.entry(id));
    expect(lostFutureFields(fs.body(id), seeded)).toEqual([]);
  });

  it("他人の写しへの更新: 本文の欄・2 ページ目以降・先頭ページの ID が残り、封筒は従来どおり広げて保つ", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    const seeded = withFutureFields(fs.body(id), { newerVersion: false });
    fs.seed(id, seedEnvelope, seeded);
    advance();
    const local = { ...doc, pages: [{ ...doc.pages[0], id: "p-local" }] } as GraphiumDocument;
    const r = await updateSharedNoteFromCopy(local, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    expectEnvelopeKept(fs.entry(id));
    expect(lostFutureFields(fs.body(id), seeded)).toEqual([]);
    // 手元の編集は反映される
    expect(JSON.stringify(fs.body(id).pages[0].blocks)).toContain("v2");
  });
});

describe("手元の知らない欄・2 ページ目以降は共有へ出さない", () => {
  const localOnly = (doc: GraphiumDocument): GraphiumDocument =>
    ({
      ...doc,
      localOnlyField: "L",
      sameNameField: "local",
      pages: [
        { ...doc.pages[0], localOnlyPageField: "L", futureRowNotes: { row_1: "local" } },
        { id: "local-page-2", title: "手元の 2 ページ目", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] },
      ],
    }) as unknown as GraphiumDocument;

  it("再共有: 共有側の欄だけが残る。同じ名前なら共有側の値", async () => {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    const seeded = { ...withFutureFields(fs.body(id), { newerVersion: false }), sameNameField: "shared" };
    fs.seed(id, () => {}, seeded);
    advance();
    await shareNote(localOnly(first.doc), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    const written = fs.body(id) as any;
    expect(lostFutureFields(written, seeded as any)).toEqual([]);
    expect(written.localOnlyField).toBeUndefined();
    expect(written.sameNameField).toBe("shared");
    expect(written.pages[0].localOnlyPageField).toBeUndefined();
    expect(written.pages[0].futureRowNotes).toEqual({ row_1: "note-2" });
    expect(JSON.stringify(written.pages)).not.toContain("local-page-2");
  });

  it("共有側に知らないものが無ければ、手元の分は 1 つも出ない（今までどおり）", async () => {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    advance();
    await shareNote(localOnly(first.doc), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    const written = fs.body(first.doc.sharedRef!.id) as any;
    expect(written.localOnlyField).toBeUndefined();
    expect(written.sameNameField).toBeUndefined();
    expect(written.pages).toHaveLength(1);
    expect(written.pages[0].localOnlyPageField).toBeUndefined();
  });

  it("更新: 共有側の欄だけが残る。同じ名前なら共有側の値", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    const seeded = { ...withFutureFields(fs.body(id), { newerVersion: false }), sameNameField: "shared" };
    fs.seed(id, () => {}, seeded);
    advance();
    await updateSharedNoteFromCopy(localOnly(doc), { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    const written = fs.body(id) as any;
    expect(lostFutureFields(written, seeded as any)).toEqual([]);
    expect(written.localOnlyField).toBeUndefined();
    expect(written.sameNameField).toBe("shared");
    expect(written.pages[0].localOnlyPageField).toBeUndefined();
    expect(JSON.stringify(written.pages)).not.toContain("local-page-2");
  });
});

describe("共有側の本文の版が違うときは、本文を写さない", () => {
  it.each([
    ["共有側が新しい", 6],
    ["共有側が古い", 4],
    ["共有側に版が無い", undefined],
  ])("再共有: %s", async (_name, version) => {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    const seeded: any = { ...withFutureFields(fs.body(id), { newerVersion: false }), version };
    if (version === undefined) delete seeded.version;
    fs.seed(id, seedEnvelope, seeded);
    advance();
    await shareNote(first.doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    const written = fs.body(id) as any;
    expect(written.futureFlag).toBeUndefined();
    expect(written.pages).toHaveLength(1);
    expect(written.pages[0].futureRowNotes).toBeUndefined();
    expect(written.version).toBe(5); // 新しい版の番号を古い形の本文に付けない
    // 封筒の知らない欄は、本文の版に関係なく残る
    expectEnvelopeKept(fs.entry(id));
  });

  it("再共有: 共有側の本文が読めないときも、再共有は通り、封筒の欄は残る", async () => {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    const s = fs.stored(id);
    s.body_base64 = bytesToBase64(new TextEncoder().encode("not json"));
    seedEnvelope(s.entry);
    fs.entries.set(fs.key(id), JSON.stringify(s));
    advance();
    const r = await shareNote(first.doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    expectEnvelopeKept(fs.entry(id));
    expect(fs.body(id).pages).toHaveLength(1);
  });

  it("更新: 共有側が新しい・共有側の本文が読めないとき、本文を写さない", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    fs.seed(id, () => {}, { ...withFutureFields(fs.body(id), { newerVersion: false }), version: 6 });
    advance();
    expect((await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const })).ok).toBe(true);
    expect((fs.body(id) as any).futureFlag).toBeUndefined();
    expect(fs.body(id).pages).toHaveLength(1);

    // 読めない本文（今のコードは {} を入れて通す）
    const { id: id2 } = await ownerShares(true);
    const doc2 = await bobForks(id2, "v2");
    const s = fs.stored(id2);
    s.body_base64 = bytesToBase64(new TextEncoder().encode("not json"));
    fs.entries.set(fs.key(id2), JSON.stringify(s));
    advance();
    expect((await updateSharedNoteFromCopy(doc2, { root: ROOT, author: bob, hideSourceIds: "keep" as const })).ok).toBe(true);
    expect(fs.body(id2).pages).toHaveLength(1);
  });
});

/** 2 ページ目（写される）が、指定の hash の blob を指す共有側の本文にする */
function seededPointingAt(clean: GraphiumDocument, ...hashes: string[]): any {
  const seeded: any = withFutureFields(clean, { newerVersion: false });
  seeded.pages[1].blocks = hashes.map((h, i) => ({ id: `fb${i}`, type: "image", props: { url: `shared-blob:${h}` } }));
  return seeded;
}

describe("extra.blobs は、本文を写したときだけ・本文が指す分だけ既存の分が合わさる", () => {
  const blobA = { provider: "local-folder", uri: "file:///a", hash: `sha256:${"a".repeat(64)}`, size: 1 };
  const blobB = { provider: "local-folder", uri: "file:///b", hash: `sha256:${"b".repeat(64)}`, size: 1 };

  it("再共有: 共有側に知らない欄と blobs=[A,B]、写した 2 ページ目が A だけを指す → A は残り B は残らない", async () => {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    fs.seed(id, (e) => (e.extra.blobs = [blobA, blobB]), seededPointingAt(fs.body(id), blobA.hash));
    advance();
    await shareNote(first.doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(fs.entry(id).extra.blobs).toEqual([blobA]);
    expect(JSON.stringify(fs.body(id))).toContain(blobA.hash);
  });

  it("再共有: 写さないとき（版が違う）は、既存の blobs を持ち込まない", async () => {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    fs.seed(id, (e) => (e.extra.blobs = [blobA, blobB]), { ...seededPointingAt(fs.body(id), blobA.hash, blobB.hash), version: 6 });
    advance();
    await shareNote(first.doc, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(fs.entry(id).extra.blobs).toBeUndefined();
  });

  it("再共有: 手元の blob と合わさる（同じ hash は 1 つ・本文が指さない分は足さない）", async () => {
    const doc = makeDoc({}, [text("b1", "v1"), { id: "m1", type: "image", props: { url: "file-media://A" } }]);
    const first = await shareNote(doc, mediaOptions(owner));
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    const mine = fs.entry(id).extra.blobs[0];
    fs.seed(id, (e) => (e.extra.blobs = [mine, blobA, blobB]), seededPointingAt(fs.body(id), mine.hash, blobA.hash));
    advance();
    await shareNote(first.doc, mediaOptions(owner));
    expect(fs.entry(id).extra.blobs.map((b: any) => b.hash)).toEqual([mine.hash, blobA.hash]);
  });
});

describe("番人: 書かれる extra のキーが、その種別の一覧に入っている（逆向きも見る）", () => {
  const known = (type: keyof typeof KNOWN_EXTRA_KEYS_BY_TYPE) => Object.keys(KNOWN_EXTRA_KEYS_BY_TYPE[type]);
  const keysOf = (id: string) => Object.keys(fs.entry(id).extra);
  const notKnown = (type: keyof typeof KNOWN_EXTRA_KEYS_BY_TYPE, keys: string[]) => keys.filter((k) => !known(type).includes(k));
  /** 全部入りの media 付き本文（blobs を書かせる） */
  const mediaBlocks = () => [text("b1", "v1"), check("c1", "こねる", true), { id: "m1", type: "image", props: { url: "file-media://A" } }];

  it("ノート: 共有・再共有・他人の更新で書かれるキーがすべて一覧に入り、一覧の各キーはどれかで書かれる", async () => {
    const doc = makeDoc({ noteContexts: ["lab"] as any, documentProvenance: provenanceWithAdopt }, mediaBlocks());
    const note = await shareNote(doc, { ...mediaOptions(owner), planRow });
    if (!note.ok) throw new Error("share failed");
    const id = note.doc.sharedRef!.id;
    await setAcceptsUpdates(id, true, { root: ROOT, author: owner });
    advance();
    await shareNote(note.doc, { ...mediaOptions(owner), planRow });
    const written = new Set(keysOf(id));
    expect(notKnown("note", [...written])).toEqual([]);
    // 他人の更新（updatedBy）
    const forked = await bobForks(id, "v2", [check("c1", "こねる", true)]);
    advance();
    await updateSharedNoteFromCopy(forked, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    for (const k of keysOf(id)) written.add(k);
    expect(notKnown("note", [...written])).toEqual([]);
    expect(known("note").filter((k) => !written.has(k))).toEqual([]);
  });

  it("ナレッジ: 書かれるキーがすべて一覧に入り、一覧の各キーは書かれる", async () => {
    const doc = makeDoc({ wikiMeta: { kind: "summary" } as any, documentProvenance: provenanceWithAdopt }, mediaBlocks());
    const r = await shareKnowledge(doc, mediaOptions(owner));
    if (!r.ok) throw new Error("share failed");
    const keys = keysOf(r.doc.sharedRef!.id);
    expect(notKnown("knowledge", keys)).toEqual([]);
    expect(known("knowledge").filter((k) => !keys.includes(k))).toEqual([]);
  });

  it("提案: 書かれるキーがすべて一覧に入り、一覧の各キーは書かれる", async () => {
    const r = await shareProposal(
      makeDoc({}, mediaBlocks()),
      { target: "t1", targetHash: "sha256:t", targetTitle: "元", message: "m", base: '{"b":1}' },
      { ...mediaOptions(bob) },
    );
    if (!r.ok) throw new Error("share failed");
    const keys = keysOf(r.doc.sharedRef!.id);
    expect(notKnown("proposal", keys)).toEqual([]);
    expect(known("proposal").filter((k) => !keys.includes(k))).toEqual([]);
  });
});

describe("読める写しに渡る entryDoc は、写す前のもの", () => {
  it("再共有: 共有側の知らない欄・2 ページ目以降を含まず、書く本文とは別", async () => {
    const first = await shareNote(makeDoc(), { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    if (!first.ok) throw new Error("share failed");
    const id = first.doc.sharedRef!.id;
    fs.seed(id, () => {}, withFutureFields(fs.body(id), { newerVersion: false }));
    syncReadableMock.mockClear();
    advance();
    await shareNote(first.doc, { root: ROOT, author: owner, readable: {} as any, hideSourceIds: "keep" as const });
    expect(fs.body(id).pages).toHaveLength(3); // 書く本文には載る
    const input = syncReadableMock.mock.calls[0][0];
    expect(input.entryDoc.pages).toHaveLength(1);
    expect((input.entryDoc as any).futureFlag).toBeUndefined();
    expect(input.entryDoc.pages[0].futureRowNotes).toBeUndefined();
    expect((input.provDoc as any).futureFlag).toBeUndefined();
  });

  it("更新: 共有側の知らない欄・2 ページ目以降を含まない", async () => {
    const { id } = await ownerShares(true);
    const doc = await bobForks(id, "v2");
    fs.seed(id, () => {}, withFutureFields(fs.body(id), { newerVersion: false }));
    syncReadableMock.mockClear();
    advance();
    await updateSharedNoteFromCopy(doc, { root: ROOT, author: bob, hideSourceIds: "keep" as const });
    expect(fs.body(id).pages).toHaveLength(3);
    const input = syncReadableMock.mock.calls[0][0];
    expect(input.entryDoc.pages).toHaveLength(1);
    expect((input.entryDoc as any).futureFlag).toBeUndefined();
    expect(input.entryDoc.pages[0].futureRowNotes).toBeUndefined();
    expect((input.provDoc as any).futureFlag).toBeUndefined();
  });

  it("新規の共有: shareGraphiumDocument は何も写さない", async () => {
    const r = await shareGraphiumDocument(withFutureFields(makeDoc(), { newerVersion: false }), "note", {}, { root: ROOT, author: owner, hideSourceIds: "keep" as const });
    expect(r.ok).toBe(true);
    if (r.ok) expect(fs.body(r.entry.id).pages).toHaveLength(1);
  });
});
