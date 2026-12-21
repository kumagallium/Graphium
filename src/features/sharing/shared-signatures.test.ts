// 共有フォルダの署名（signature 封筒）のテスト。
//
// 検証の軸:
//   - 作る: 封筒の形（type / extra / body = 段 1 の封筒の文字列）・sigHash・受領書
//   - 読む: 本文から検証し、改ざん・食い違い・壊れた受領書・巨大な筆跡は「問題あり」で時刻を出さない
//   - 署名後に変更あり: 対象の hash と本文の contentHash の両方が違うときだけ
//   - 取り下げ: 自分の署名だけ。封筒は消さない
//   - 古い版のアプリ向け: 知らない種別のフォルダを読み飛ばす前提の形（entry の type が署名のもの）

import { beforeEach, describe, expect, it, vi } from "vitest";

const verify = vi.fn();
vi.mock("../version-seal/rfc3161", async (orig) => ({
  ...(await orig<typeof import("../version-seal/rfc3161")>()),
  verifyTimeStampResponse: (...args: unknown[]) => verify(...args),
}));
vi.mock("./shared-library-store", () => ({
  readSharedEntryBody: vi.fn(),
  readSharedEntryBodyUncached: vi.fn(),
  notifySharedLibraryChanged: vi.fn(),
  getSharedEntryRoot: vi.fn(() => "/shared"),
  getSharedLibrarySnapshot: vi.fn(() => ({ entries: [] })),
  subscribeSharedLibrary: vi.fn(() => () => undefined),
}));

import type { GraphiumDocument } from "../../lib/document-types";
import type { SharedEntry } from "../../lib/storage/shared";
import { computeSharedEntryHash } from "../../lib/storage/shared/hash";
import { contentHashOf } from "../note-signature/signature-actions";
import { sha256HexOfText } from "../version-seal/manifest";
import type { AuthorIdentity } from "../document-provenance/types";
import {
  SHARED_SIGNATURE_MAX_BODY_BYTES,
  __resetSharedSignatureCacheForTest,
  checkSharedSignature,
  loadSharedSignatureDigest,
  attachSharedSignatureProof,
  readSharedSignatureExtra,
  retrySharedSignatureProofs,
  sanitizeSignatureInk,
  signSharedEntry,
  signatureEntriesFor,
  summarizeSharedSignatures,
  withdrawSharedSignature,
  type SharedSignatureProvider,
} from "./shared-signatures";
import { SIGNATURE_FORMAT, type SignatureManifest } from "../note-signature/types";
import { createSharedSignatureBridge } from "./shared-signature-bridge";
import { mergeSignatureRows } from "../note-signature/useNoteSignatures";
import { __resetPlacedSignaturesForTest, isPlacedHere, rememberPlacedSignature } from "./placed-signatures";
import { findTsa, DEFAULT_TSA_ID } from "../version-seal/tsa-registry";
import { computeBlobHash } from "../../lib/storage/shared/hash";

const alice: AuthorIdentity = { name: "Alice", email: "a@lab.jp" };
const bob: AuthorIdentity = { name: "Bob", email: "b@lab.jp" };
const ROOT = "/shared";

/** 共有フォルダの代わり。author-owned（他人の封筒は書き換えられない）もここで再現する */
class FakeShared {
  store = new Map<string, { entry: SharedEntry; body: Uint8Array }>();
  as(me: AuthorIdentity): SharedSignatureProvider {
    return {
      read: async (id) => {
        const v = this.store.get(id);
        if (!v) throw new Error("not found");
        return { entry: structuredClone(v.entry), body: v.body.slice() };
      },
      write: async (entry, content) => {
        const existing = this.store.get(entry.id);
        if (existing && existing.entry.author.email !== me.email) throw new Error("author mismatch");
        if (entry.author.email !== me.email) throw new Error("identity mismatch");
        const hash = await computeSharedEntryHash(entry, content);
        this.store.set(entry.id, { entry: { ...structuredClone(entry), hash }, body: content.slice() });
      },
    };
  }
  /** 共有フォルダに書ける他人が、任意の欄・任意の author でファイルを直接置く（アプリの検査を通らない） */
  forge(entry: SharedEntry, body: Uint8Array): void {
    this.store.set(entry.id, { entry, body });
  }
  entries(): SharedEntry[] {
    return [...this.store.values()].map((v) => v.entry);
  }
  reader() {
    return async (e: SharedEntry) => ({ body: this.store.get(e.id)!.body, verified: true });
  }
}

function makeDoc(text: string): GraphiumDocument {
  return {
    version: 5,
    title: "共有ノート",
    pages: [
      {
        id: "p1",
        title: "共有ノート",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  } as unknown as GraphiumDocument;
}

const TARGET_ID = "01900000-0000-7000-8000-000000000001";
const target = (hash = "h1"): SharedEntry => ({
  id: TARGET_ID,
  type: "note",
  author: bob,
  created_at: "2026-12-01T00:00:00.000Z",
  updated_at: "2026-12-01T00:00:00.000Z",
  hash,
  prov: { derived_from: [] },
  extra: { title: "共有ノート" },
});

const strokes = [{ color: "#000", width: 2, points: [{ x: 1, y: 1, p: 0.5 }, { x: 5, y: 5, p: 0.5 }] }];
const okPost = async () => ({ status: 200, json: { tsr: "AAAA" } });
const failPost: typeof okPost = async () => ({ status: 500, json: { message: "down" } as unknown as { tsr: string } });
const okVerify = () => verify.mockResolvedValue({ ok: true, genTime: new Date("2026-12-21T01:02:03.000Z") });

async function signAs(fake: FakeShared, me: AuthorIdentity, doc: GraphiumDocument, post = okPost, t = target()) {
  const res = await signSharedEntry({
    root: ROOT,
    author: me,
    target: t,
    doc,
    title: "共有ノート",
    role: "reviewer",
    strokes,
    inkSize: { width: 300, height: 160 },
    post,
    __provider: fake.as(me),
  });
  if (!res.ok) throw new Error(res.error);
  return res;
}

beforeEach(() => {
  verify.mockReset();
  __resetSharedSignatureCacheForTest();
  __resetPlacedSignaturesForTest();
});

describe("signSharedEntry", () => {
  it("署名した人の封筒を signature として置き、body は段 1 と同じ封筒、sigHash はその SHA-256", async () => {
    okVerify();
    const fake = new FakeShared();
    const doc = makeDoc("本文");
    const res = await signAs(fake, alice, doc);
    expect(res.proof.status).toBe("confirmed");
    const { entry, body } = fake.store.get(res.entry.id)!;
    expect(entry.type).toBe("signature");
    expect(entry.author.email).toBe("a@lab.jp");
    const x = readSharedSignatureExtra(entry);
    expect(x.target).toBe(TARGET_ID);
    expect(x.targetHash).toBe("h1");
    expect(x.targetTitle).toBe("共有ノート");
    expect(x.role).toBe("reviewer");
    expect(x.receipt?.tsr).toBe("AAAA");
    const text = new TextDecoder().decode(body);
    expect(await sha256HexOfText(text)).toBe(x.sigHash);
    const m = JSON.parse(text) as SignatureManifest;
    expect(m.format).toBe(SIGNATURE_FORMAT);
    expect(m.noteId).toBe(TARGET_ID);
    expect(m.signer.name).toBe("Alice");
    expect(m.contentHash).toBe(await contentHashOf(doc));
    expect(m.document.title).toBe("共有ノート");
  });

  it("identity 未登録では置かない", async () => {
    const fake = new FakeShared();
    const res = await signSharedEntry({
      root: ROOT,
      author: { name: "", email: "" },
      target: target(),
      doc: makeDoc("本文"),
      title: "t",
      role: "author",
      strokes,
      inkSize: { width: 300, height: 160 },
      __provider: fake.as(alice),
    });
    expect(res.ok).toBe(false);
    expect(fake.store.size).toBe(0);
  });

  it("受領書が取れなくても署名は置く。次に開いたとき自分の分だけ付け直す", async () => {
    okVerify();
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"), failPost);
    expect(res.proof.status).toBe("pending");
    expect(readSharedSignatureExtra(fake.store.get(res.entry.id)!.entry).receipt).toBeUndefined();
    // 相手の署名（受領書なし）には触らない
    const bobRes = await signAs(fake, bob, makeDoc("本文"), failPost);
    const changed = await retrySharedSignatureProofs({
      root: ROOT,
      author: alice,
      targetId: TARGET_ID,
      entries: fake.entries(),
      post: okPost,
      __provider: fake.as(alice),
    });
    expect(changed).toBe(true);
    expect(readSharedSignatureExtra(fake.store.get(res.entry.id)!.entry).receipt?.tsr).toBe("AAAA");
    expect(readSharedSignatureExtra(fake.store.get(bobRes.entry.id)!.entry).receipt).toBeUndefined();
  });

  it("検証を通らない受領書は置かない", async () => {
    verify.mockResolvedValue({ ok: false, message: "bad" });
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"));
    expect(res.proof.status).toBe("pending");
    expect(readSharedSignatureExtra(fake.store.get(res.entry.id)!.entry).receipt).toBeUndefined();
  });
});

describe("summarizeSharedSignatures（読む側の検証）", () => {
  async function setup() {
    okVerify();
    const fake = new FakeShared();
    const doc = makeDoc("本文");
    const res = await signAs(fake, alice, doc);
    return { fake, doc, id: res.entry.id };
  }
  const run = (fake: FakeShared, t = target(), currentDoc: GraphiumDocument | null = null, me: AuthorIdentity | null = bob) =>
    summarizeSharedSignatures({ target: t, entries: fake.entries(), currentDoc, identity: me, read: fake.reader() });

  it("正しい署名は問題なしで、受領書の時刻が出る。筆跡も返る", async () => {
    const { fake, id } = await setup();
    const { summaries, inks } = await run(fake);
    expect(summaries).toHaveLength(1);
    const s = summaries[0];
    expect(s.problem).toBe(false);
    expect(s.provenAt).toBe("2026-12-21T01:02:03.000Z");
    expect(s.signerName).toBe("Alice");
    expect(s.canWithdraw).toBe(false); // 他人の署名
    // 受領書の検証には、封筒の実バイト列と、同梱のルートが渡っている
    const call = verify.mock.calls[0];
    expect(Array.from(call[1] as Uint8Array)).toEqual(Array.from(fake.store.get(id)!.body));
    expect(call[2]).toEqual([findTsa(DEFAULT_TSA_ID)!.rootPem]);
    expect(s.origin).toBe("shared");
    expect(inks[id]?.strokes.length).toBe(1);
  });

  it("本文を書き換えられたら問題あり（時刻は出さない）", async () => {
    const { fake, id } = await setup();
    const v = fake.store.get(id)!;
    const text = new TextDecoder().decode(v.body).replace("本文", "改ざん");
    v.body = new TextEncoder().encode(text);
    const { summaries } = await run(fake);
    expect(summaries[0].problem).toBe(true);
    expect(summaries[0].provenAt).toBeUndefined();
  });

  it("extra.sigHash が本文と食い違えば問題あり", async () => {
    const { fake, id } = await setup();
    const v = fake.store.get(id)!;
    v.entry.extra = { ...v.entry.extra, sigHash: "0".repeat(64) };
    expect((await run(fake)).summaries[0].problem).toBe(true);
  });

  it("封筒の noteId が extra.target と違う（別の対象の署名の使い回し）は問題あり", async () => {
    const { fake, id } = await setup();
    const v = fake.store.get(id)!;
    const other = "01900000-0000-7000-8000-0000000000ff";
    v.entry.extra = { ...v.entry.extra, target: other };
    const { summaries } = await summarizeSharedSignatures({
      target: { ...target(), id: other },
      entries: fake.entries(),
      identity: bob,
      read: fake.reader(),
    });
    expect(summaries[0].problem).toBe(true);
  });

  it("封筒の署名者名とエントリの author.name が違えば問題あり", async () => {
    const { fake, id } = await setup();
    fake.store.get(id)!.entry.author = { name: "Mallory", email: "a@lab.jp" };
    expect((await run(fake)).summaries[0].problem).toBe(true);
  });

  it("壊れた受領書は問題あり（時刻を出さない）", async () => {
    const { fake } = await setup();
    verify.mockResolvedValue({ ok: false, message: "bad" });
    __resetSharedSignatureCacheForTest();
    const { summaries } = await run(fake);
    expect(summaries[0].problem).toBe(true);
    expect(summaries[0].provenAt).toBeUndefined();
    verify.mockRejectedValue(new Error("boom"));
    __resetSharedSignatureCacheForTest();
    expect((await run(fake)).summaries[0].problem).toBe(true);
  });

  it("巨大な筆跡（点が多すぎる）は描かず問題あり", async () => {
    const { fake, id } = await setup();
    const v = fake.store.get(id)!;
    const m = JSON.parse(new TextDecoder().decode(v.body)) as SignatureManifest;
    m.ink.strokes = [{ color: "#000", width: 2, points: Array.from({ length: 30000 }, (_, i) => ({ x: i, y: i, p: 0.5 })) }];
    const text = JSON.stringify(m);
    v.body = new TextEncoder().encode(text);
    v.entry.extra = { ...v.entry.extra, sigHash: await sha256HexOfText(text) };
    const { summaries, inks } = await run(fake);
    expect(summaries[0].problem).toBe(true);
    expect(inks[v.entry.id]).toBeNull();
  });

  it("本文が上限を超えれば読まずに問題あり", async () => {
    const { fake, id } = await setup();
    const e = fake.store.get(id)!.entry;
    const check = await checkSharedSignature(e, new Uint8Array(SHARED_SIGNATURE_MAX_BODY_BYTES + 1));
    expect(check).toEqual({ ok: false, reason: "too-large" });
  });

  it("エントリの hash が本文と合わない（verified=false）は問題あり", async () => {
    const { fake, id } = await setup();
    const e = fake.store.get(id)!.entry;
    expect(await checkSharedSignature(e, fake.store.get(id)!.body, false)).toEqual({ ok: false, reason: "tampered" });
  });

  it("署名後に変更あり: 対象の今の本文と封筒の本文のハッシュだけで決める（extra.targetHash は使わない）", async () => {
    const { fake, id } = await setup();
    // 本文が同じなら、対象の hash が違っても変更なし
    expect((await run(fake, target("h1"), makeDoc("本文"))).summaries[0].changed).toBe(false);
    expect((await run(fake, target("h2"), makeDoc("本文"))).summaries[0].changed).toBe(false);
    // 本文が違えば変更あり
    expect((await run(fake, target("h2"), makeDoc("書き換えた"))).summaries[0].changed).toBe(true);
    // 攻撃: extra.targetHash を今の hash に合わせて「変わっていない」ように見せても、本文が違えば変更あり
    fake.store.get(id)!.entry.extra = { ...fake.store.get(id)!.entry.extra, targetHash: "h9" };
    __resetSharedSignatureCacheForTest();
    expect((await run(fake, target("h9"), makeDoc("書き換えた"))).summaries[0].changed).toBe(true);
  });

  it("対象に付いた署名だけを数える", async () => {
    const { fake } = await setup();
    expect(signatureEntriesFor(TARGET_ID, fake.entries())).toHaveLength(1);
    expect(signatureEntriesFor("01900000-0000-7000-8000-0000000000aa", fake.entries())).toHaveLength(0);
  });
});

describe("取り下げ", () => {
  it("自分の署名は withdrawnAt を入れる更新で取り下げ、封筒の本文は消さない", async () => {
    okVerify();
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"));
    const before = fake.store.get(res.entry.id)!.body;
    const out = await withdrawSharedSignature({
      root: ROOT,
      author: alice,
      id: res.entry.id,
      now: () => new Date("2026-12-22T00:00:00.000Z"),
      __provider: fake.as(alice),
    });
    expect(out.ok).toBe(true);
    const after = fake.store.get(res.entry.id)!;
    expect(readSharedSignatureExtra(after.entry).withdrawnAt).toBe("2026-12-22T00:00:00.000Z");
    expect(after.body).toEqual(before);
    // 取り下げても検証は通る（取り下げ済みとして出る）
    const { summaries } = await summarizeSharedSignatures({
      target: target(),
      entries: fake.entries(),
      identity: alice,
      read: fake.reader(),
    });
    expect(summaries[0].withdrawnAt).toBe("2026-12-22T00:00:00.000Z");
    expect(summaries[0].problem).toBe(false);
    expect(summaries[0].canWithdraw).toBe(false);
  });

  it("他人の署名は取り下げられない", async () => {
    okVerify();
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"));
    const out = await withdrawSharedSignature({ root: ROOT, author: bob, id: res.entry.id, __provider: fake.as(bob) });
    expect(out.ok).toBe(false);
    expect(readSharedSignatureExtra(fake.store.get(res.entry.id)!.entry).withdrawnAt).toBeUndefined();
  });
});

describe("sanitizeSignatureInk", () => {
  const ok = { strokes: [{ color: "#1f2328", width: 2.2, points: [{ x: 1, y: 2, p: 2 }] }], width: 400, height: 160 };
  it("正しい筆跡は通し、筆圧は 0〜1 に収める", () => {
    expect(sanitizeSignatureInk(ok)?.strokes[0].points[0].p).toBe(1);
  });
  it.each([
    ["紙が大きすぎる", { ...ok, width: 1e9 }],
    ["紙が 0", { ...ok, height: 0 }],
    ["線が多すぎる", { ...ok, strokes: Array.from({ length: 301 }, () => ok.strokes[0]) }],
    ["座標が異常値", { ...ok, strokes: [{ ...ok.strokes[0], points: [{ x: 1e12, y: 0, p: 0.5 }] }] }],
    ["座標が NaN", { ...ok, strokes: [{ ...ok.strokes[0], points: [{ x: NaN, y: 0, p: 0.5 }] }] }],
    ["色が変", { ...ok, strokes: [{ ...ok.strokes[0], color: "url(javascript:1)" }] }],
    ["配列でない", { ...ok, strokes: "x" }],
  ])("%s は描かない", (_n, v) => {
    expect(sanitizeSignatureInk(v)).toBeNull();
  });
});

describe("sanitizeSignatureInk（紙の大きさ）", () => {
  const stroke = { color: "#000", width: 2, points: [{ x: 1, y: 2, p: 0.5 }] };
  it("下限（各 40px）未満・縦横比が 100 倍超は描かない。ちょうど 100 倍は描く", () => {
    expect(sanitizeSignatureInk({ strokes: [stroke], width: 30, height: 160 })).toBeNull();
    expect(sanitizeSignatureInk({ strokes: [stroke], width: 160, height: 39 })).toBeNull();
    expect(sanitizeSignatureInk({ strokes: [stroke], width: 4000, height: 39.9 })).toBeNull();
    expect(sanitizeSignatureInk({ strokes: [stroke], width: 4000, height: 40 })).not.toBeNull();
    expect(sanitizeSignatureInk({ strokes: [stroke], width: 40, height: 4001 })).toBeNull();
  });
});

describe("攻撃側から（共有フォルダに書ける他人が任意の欄で置く）", () => {
  const run = (fake: FakeShared, me: AuthorIdentity | null = alice) =>
    summarizeSharedSignatures({ target: target(), entries: fake.entries(), identity: me, read: fake.reader() });

  it("この端末が置いていない署名（同じメールを名乗る他人のエントリ）は、受領書の付け直しで外へ送らず、書かない", async () => {
    okVerify();
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"), failPost);
    // 別の端末で置いたものとして、この端末の控えから外す
    __resetPlacedSignaturesForTest();
    const before = JSON.stringify(fake.store.get(res.entry.id)!.entry);
    const post = vi.fn(okPost);
    const changed = await retrySharedSignatureProofs({
      root: ROOT, author: alice, targetId: TARGET_ID, entries: fake.entries(), post, __provider: fake.as(alice),
    });
    expect(changed).toBe(false);
    expect(post).not.toHaveBeenCalled();
    expect(JSON.stringify(fake.store.get(res.entry.id)!.entry)).toBe(before);
    const direct = await attachSharedSignatureProof({
      root: ROOT, author: alice, id: res.entry.id, post, __provider: fake.as(alice),
    });
    expect(direct.status).toBe("pending");
    expect(post).not.toHaveBeenCalled();
  });

  it("この端末が置いた id でも、封筒が壊れている（本文が書き換えられた）なら送らない", async () => {
    okVerify();
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"), failPost);
    const v = fake.store.get(res.entry.id)!;
    v.body = new TextEncoder().encode(new TextDecoder().decode(v.body).replace("本文", "改ざん"));
    const post = vi.fn(okPost);
    const out = await attachSharedSignatureProof({ root: ROOT, author: alice, id: res.entry.id, post, __provider: fake.as(alice) });
    expect(out.status).toBe("pending");
    expect(post).not.toHaveBeenCalled();
  });

  it("付け直しは 1 回に最大 5 件", async () => {
    okVerify();
    const fake = new FakeShared();
    for (let i = 0; i < 7; i++) await signAs(fake, alice, makeDoc(`本文${i}`), failPost);
    const post = vi.fn(okPost);
    await retrySharedSignatureProofs({
      root: ROOT, author: alice, targetId: TARGET_ID, entries: fake.entries(), post, __provider: fake.as(alice),
    });
    expect(post).toHaveBeenCalledTimes(5);
  });

  it("置いた署名の控えは 500 件で古いものから捨てる", () => {
    for (let i = 0; i < 502; i++) rememberPlacedSignature(`id-${i}`);
    expect(isPlacedHere("id-0")).toBe(false);
    expect(isPlacedHere("id-1")).toBe(false);
    expect(isPlacedHere("id-2")).toBe(true);
    expect(isPlacedHere("id-501")).toBe(true);
  });

  it("壊れたエントリ（created_at が数値・extra が文字列・author が null・id が数値）があっても一覧全体は落ちない", async () => {
    okVerify();
    const fake = new FakeShared();
    const good = await signAs(fake, alice, makeDoc("本文"));
    const junk = [
      { id: "01900000-0000-7000-8000-0000000000a1", type: "signature", author: null, created_at: 123, extra: { target: TARGET_ID } },
      { id: "01900000-0000-7000-8000-0000000000a2", type: "signature", author: alice, created_at: {}, extra: "x" },
      { id: 42, type: "signature", author: alice, created_at: "x", extra: { target: TARGET_ID } },
      { id: "01900000-0000-7000-8000-0000000000a3", type: "signature", author: { name: 1, email: 2 }, created_at: null, extra: { target: TARGET_ID, signedAt: 5, sigHash: {}, receipt: 3 } },
    ] as unknown as SharedEntry[];
    for (const e of junk) fake.forge(e, new Uint8Array([1, 2, 3]));
    const entries = [...fake.entries()];
    expect(() => signatureEntriesFor(TARGET_ID, entries)).not.toThrow();
    const { summaries } = await summarizeSharedSignatures({
      target: target(), entries, identity: alice, read: async (e) => ({ body: fake.store.get(e.id)?.body ?? new Uint8Array(), verified: true }),
    });
    const ok = summaries.find((s) => s.entryId === good.entry.id);
    expect(ok?.problem).toBe(false);
    expect(summaries.filter((s) => s.problem).length).toBeGreaterThanOrEqual(2);
  });

  it("読み込みが throw する 1 件があっても、ほかの署名は出る（その 1 件は読めなかった扱い）", async () => {
    okVerify();
    const fake = new FakeShared();
    const a = await signAs(fake, alice, makeDoc("本文"));
    const b = await signAs(fake, bob, makeDoc("本文"));
    const { summaries } = await summarizeSharedSignatures({
      target: target(), entries: fake.entries(), identity: alice,
      read: async (e) => { if (e.id === b.entry.id) throw new Error("io"); return fake.reader()(e); },
    });
    expect(summaries.find((s) => s.entryId === a.entry.id)?.problem).toBe(false);
    const bad = summaries.find((s) => s.entryId === b.entry.id)!;
    expect(bad.problem).toBe(true);
    expect(bad.problemReason).toBe("unreadable");
  });

  it("件数の上限（200）で切り、切った数を返す。この端末が置いたものは先に読む", async () => {
    const fake = new FakeShared();
    const ids: string[] = [];
    for (let i = 0; i < 205; i++) {
      const id = `01900000-0000-7000-8000-${String(1000 + i).padStart(12, "0")}`;
      ids.push(id);
      fake.forge(
        { id, type: "signature", author: bob, created_at: `2026-12-01T00:00:${String(i % 60).padStart(2, "0")}.000Z`, updated_at: "", hash: "h", prov: { derived_from: [] }, extra: { target: TARGET_ID } },
        new Uint8Array(),
      );
    }
    rememberPlacedSignature(ids[204]);
    const { summaries, omitted } = await run(fake);
    expect(summaries).toHaveLength(200);
    expect(omitted).toBe(5);
    expect(summaries.some((s) => s.entryId === ids[204])).toBe(true);
  });

  it("検証結果の控えに document（署名した時点の本文）を持たない。開くときに読み直して検証する", async () => {
    okVerify();
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"));
    const digest = await loadSharedSignatureDigest(res.entry, fake.reader());
    expect(digest.ok).toBe(true);
    expect("document" in digest).toBe(false);
    expect(JSON.stringify(digest)).not.toContain("blocks");
    // 開くとき: 読み直して検証。本文が壊れていたら開けない
    const { loadSignedDocument } = await import("./shared-signatures");
    expect((await loadSignedDocument(res.entry, fake.reader()))?.title).toBe("共有ノート");
    fake.store.get(res.entry.id)!.body = new TextEncoder().encode("{}");
    expect(await loadSignedDocument(res.entry, fake.reader())).toBeNull();
  });

  it("読めなかった・大きすぎるだけの理由は、中身が合わない理由と区別できる", async () => {
    const { isUnreadableProblem } = await import("./shared-signatures");
    expect(isUnreadableProblem("unreadable")).toBe(true);
    expect(isUnreadableProblem("too-large")).toBe(true);
    expect(isUnreadableProblem("hash")).toBe(false);
    expect(isUnreadableProblem("name")).toBe(false);
  });

  it("署名者名の比較は両側を trim してから", async () => {
    okVerify();
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"));
    fake.store.get(res.entry.id)!.entry.author = { ...alice, name: "  Alice " };
    __resetSharedSignatureCacheForTest();
    expect((await run(fake)).summaries[0].problem).toBe(false);
  });

  it("競合: 通信している間に取り下げられても、受領書の付与は withdrawnAt を消さない", async () => {
    okVerify();
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"), failPost);
    const raceyPost: typeof okPost = async () => {
      await withdrawSharedSignature({ root: ROOT, author: alice, id: res.entry.id, __provider: fake.as(alice) });
      return { status: 200, json: { tsr: "AAAA" } };
    };
    const out = await attachSharedSignatureProof({ root: ROOT, author: alice, id: res.entry.id, post: raceyPost, __provider: fake.as(alice) });
    expect(out.status).toBe("confirmed");
    const x = readSharedSignatureExtra(fake.store.get(res.entry.id)!.entry);
    expect(x.receipt?.tsr).toBe("AAAA");
    expect(x.withdrawnAt).toBeTruthy();
  });

  it("競合: 取り下げは receipt を消さない。書いた更新が上書きで消えたら 1 回だけやり直す", async () => {
    okVerify();
    const fake = new FakeShared();
    const res = await signAs(fake, alice, makeDoc("本文"));
    // 1 回目の書き込みを、別の更新（古い extra で上書き）に潰される provider
    const inner = fake.as(alice);
    let writes = 0;
    const flaky: SharedSignatureProvider = {
      read: inner.read,
      write: async (e, b) => {
        writes++;
        if (writes === 1) {
          const stale = structuredClone(e);
          stale.extra = { ...(e.extra as object), withdrawnAt: undefined };
          return inner.write(stale, b);
        }
        return inner.write(e, b);
      },
    };
    const out = await withdrawSharedSignature({ root: ROOT, author: alice, id: res.entry.id, __provider: flaky });
    expect(out.ok).toBe(true);
    expect(writes).toBe(2);
    const x = readSharedSignatureExtra(fake.store.get(res.entry.id)!.entry);
    expect(x.withdrawnAt).toBeTruthy();
    expect(x.receipt?.tsr).toBe("AAAA");
  });

  it("署名の extra.blobs は対象の blobs の写しを載せる（blob の後始末が数える）", async () => {
    okVerify();
    const fake = new FakeShared();
    const t = { ...target(), extra: { title: "t", blobs: [{ provider: "local-folder", uri: "u", hash: "sha256:" + "a".repeat(64), size: 1 }] } };
    const res = await signAs(fake, alice, makeDoc("本文"), okPost, t);
    expect(readSharedSignatureExtra(fake.store.get(res.entry.id)!.entry).blobs).toHaveLength(1);
  });
});

describe("手元のノートとのつなぎ（bridge）", () => {
  const LOCAL_ID = "11111111-1111-4111-8111-111111111111";
  const localDoc = makeDoc("手元の本文（画像の URL が違う）");
  const sharedDoc = makeDoc("共有されている本文");

  async function bridgeSetup(opts: { refContent?: "ok" | "none" | "other"; refBody?: "ok" | "none" | "other"; name?: string } = {}) {
    okVerify();
    const fake = new FakeShared();
    const t = target();
    const sharedBytes = new TextEncoder().encode(JSON.stringify(sharedDoc));
    const localHash = await contentHashOf(localDoc);
    const ref = {
      id: TARGET_ID,
      type: "note",
      ...(opts.refContent === "none" ? {} : { contentHash: opts.refContent === "other" ? "0".repeat(64) : localHash }),
      ...(opts.refBody === "none" ? {} : { bodyHash: opts.refBody === "other" ? "sha256:" + "0".repeat(64) : await computeBlobHash(sharedBytes) }),
    };
    const bridge = createSharedSignatureBridge({
      getSharedRef: () => ref,
      getIdentity: () => ({ ...alice, name: opts.name ?? "Alice" }),
      getEntries: () => [t, ...fake.entries()],
      getRoot: () => ROOT,
      read: async (e) => (e.id === TARGET_ID ? { body: sharedBytes, verified: true } : fake.reader()(e)),
      readFresh: async () => ({ entry: { ...t, author: alice }, body: sharedBytes }),
      post: okPost,
      __provider: fake.as(alice),
    });
    return { fake, bridge };
  }
  const input = async (signerName = "Alice") => ({
    record: {
      id: LOCAL_ID, noteId: "local-1", signedAt: "2026-12-21T00:00:00.000Z", signerName, role: "author" as const,
      contentHash: await contentHashOf(localDoc), sigHash: "x",
    },
    doc: localDoc, title: "共有ノート", strokes, inkSize: { width: 300, height: 160 }, signerName,
  });
  const localRow = async () => ({
    id: LOCAL_ID, noteId: "local-1", signedAt: "2026-12-21T00:00:00.000Z", signerName: "Alice", role: "author" as const,
    contentHash: await contentHashOf(localDoc), sigHash: "x", changed: false, problem: false, pending: false,
  });

  it("共有したときの記録で写しが最新と分かれば、共有されている本文を document にして同じ署名（同じ id・時刻）を置き、一覧では 1 つ", async () => {
    const { fake, bridge } = await bridgeSetup();
    expect((await bridge.place(await input())).status).toBe("placed");
    const placed = [...fake.store.values()][0];
    const m = JSON.parse(new TextDecoder().decode(placed.body)) as SignatureManifest;
    expect(m.id).toBe(LOCAL_ID);
    expect(m.signedAt).toBe("2026-12-21T00:00:00.000Z");
    expect(m.document.title).toBe("共有ノート");
    expect(m.contentHash).toBe(await contentHashOf(sharedDoc)); // 共有されている本文のハッシュ
    const loaded = await bridge.load();
    expect(loaded?.summaries[0].dedupeId).toBe(LOCAL_ID);
    const merged = mergeSignatureRows([await localRow()], loaded!.summaries);
    expect(merged).toHaveLength(1);
    expect(merged[0].origin).toBe("local");
    expect(merged[0].notOnShared).toBeUndefined();
  });

  it.each([
    ["手元の本文の記録（contentHash）が無い古い共有", { refContent: "none" as const }],
    ["手元の本文が共有したときと違う", { refContent: "other" as const }],
    ["共有の本文の記録（bodyHash）が無い", { refBody: "none" as const }],
    ["共有の本文が共有したときから変わっている", { refBody: "other" as const }],
    ["署名者名が設定の名前と違う", { name: "別の名前" }],
  ])("%s ときは置かず、一覧に「共有先には出ていません」の印が付く", async (_n, o) => {
    const { fake, bridge } = await bridgeSetup(o);
    expect((await bridge.place(await input())).status).toBe("not-same");
    expect(fake.store.size).toBe(0);
    const loaded = await bridge.load();
    expect(mergeSignatureRows([await localRow()], loaded!.summaries)[0].notOnShared).toBe(true);
  });

  it("他人が同じ署名 id を名乗る封筒を置いても、「共有先には出ていません」の印は消えない", async () => {
    const { fake, bridge } = await bridgeSetup({ refContent: "other" });
    okVerify();
    // 別の人（bob）が、手元の署名と同じ id の封筒を置く
    await signSharedEntry({
      root: ROOT, author: bob, target: target(), doc: sharedDoc, title: "共有ノート", role: "author",
      strokes, inkSize: { width: 300, height: 160 }, manifestId: LOCAL_ID, post: okPost, __provider: fake.as(bob),
    });
    const loaded = await bridge.load();
    expect(loaded!.summaries).toHaveLength(1);
    const merged = mergeSignatureRows([await localRow()], loaded!.summaries);
    expect(merged).toHaveLength(2);
    expect(merged.find((r) => r.origin === "local")?.notOnShared).toBe(true);
  });

  it("手元の署名の取り下げ: この端末が置いた写しを優先し、無ければ自分の同じ署名 id を全部取り下げる。他人のものは触らない", async () => {
    const { fake, bridge } = await bridgeSetup();
    const sign = (me: AuthorIdentity) =>
      signSharedEntry({
        root: ROOT, author: me, target: target(), doc: sharedDoc, title: "共有ノート", role: "author",
        strokes, inkSize: { width: 300, height: 160 }, manifestId: LOCAL_ID, post: okPost, __provider: fake.as(me),
      });
    const mine1 = await sign(alice);
    const mine2 = await sign(alice);
    const others = await sign(bob);
    if (!mine1.ok || !mine2.ok || !others.ok) throw new Error("setup");
    // この端末が置いたのは mine1 だけ、という状態にする
    __resetPlacedSignaturesForTest();
    rememberPlacedSignature(mine1.entry.id);
    const rows = (await bridge.load())!.summaries;
    expect((await bridge.withdrawCopies(LOCAL_ID, rows)).ok).toBe(true);
    const w = (id: string) => readSharedSignatureExtra(fake.store.get(id)!.entry).withdrawnAt;
    expect(w(mine1.entry.id)).toBeTruthy();
    expect(w(mine2.entry.id)).toBeUndefined();
    expect(w(others.entry.id)).toBeUndefined();
    // この端末が置いたものが無ければ、自分の分を全部
    __resetPlacedSignaturesForTest();
    __resetSharedSignatureCacheForTest();
    const rows2 = (await bridge.load())!.summaries;
    expect((await bridge.withdrawCopies(LOCAL_ID, rows2)).ok).toBe(true);
    expect(w(mine2.entry.id)).toBeTruthy();
    expect(w(others.entry.id)).toBeUndefined();
  });

  it("共有側の取り下げに失敗したら理由を返す", async () => {
    const { bridge, fake } = await bridgeSetup();
    await bridge.place(await input());
    const rows = (await bridge.load())!.summaries;
    const broken = createSharedSignatureBridge({
      getSharedRef: () => ({ id: TARGET_ID, type: "note" }),
      getIdentity: () => alice,
      getEntries: () => [target(), ...fake.entries()],
      getRoot: () => ROOT,
      __provider: { read: async () => { throw new Error("offline"); }, write: async () => undefined },
    });
    const res = await broken.withdrawCopies(LOCAL_ID, rows);
    expect(res.ok).toBe(false);
  });

  it("共有されていないノートでは load は null", async () => {
    const bridge = createSharedSignatureBridge({ getSharedRef: () => undefined, getIdentity: () => alice });
    expect(await bridge.load()).toBeNull();
    expect(mergeSignatureRows([], null)).toEqual([]);
  });
});
