import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { sha256HexOfText } from "../version-seal/manifest";
import { listSnapshots } from "../version-snapshots/snapshot-store";

// 実際の受領書は封筒ごとに作れないので、検証だけ差し替える（検証の中身は version-seal 側のテストが持つ）
const verify = vi.fn();
vi.mock("../version-seal/rfc3161", async (orig) => ({
  ...(await orig<typeof import("../version-seal/rfc3161")>()),
  verifyTimeStampResponse: (...args: unknown[]) => verify(...args),
}));

import {
  __resetSignatureRetryForTest,
  contentHashOf,
  retryPendingSignatureProofs,
  signNote,
  summarizeSignatures,
} from "./signature-actions";
import { listSignatures, loadSignatureText, signatureKey, signatureReceiptKey } from "./signature-store";
import { SIGNATURE_FORMAT, type SignatureManifest } from "./types";

function makeProvider() {
  const store = new Map<string, unknown>();
  const provider = {
    readAppData: async (k: string) => (store.has(k) ? store.get(k) : null),
    writeAppData: async (k: string, v: unknown) => {
      store.set(k, v);
    },
  } as unknown as StorageProvider;
  return { provider, store };
}

function makeDoc(text: string): GraphiumDocument {
  return {
    version: 5,
    title: "実験ノート",
    pages: [
      {
        id: "p1",
        title: "実験ノート",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
  } as unknown as GraphiumDocument;
}

const strokes = [{ color: "#000", width: 2, points: [{ x: 1, y: 1, p: 0.5 }, { x: 5, y: 5, p: 0.5 }] }];
const input = (doc: GraphiumDocument) => ({
  noteId: "n1",
  doc,
  title: "実験ノート",
  role: "reviewer" as const,
  signerName: " 山田 ",
  strokes,
  inkSize: { width: 300, height: 160 },
});

const okPost = async () => ({ status: 200, json: { tsr: "AAAA" } });
const okVerify = () => verify.mockResolvedValue({ ok: true, genTime: new Date("2026-12-21T01:02:03.000Z") });

beforeEach(() => {
  verify.mockReset();
  __resetSignatureRetryForTest();
});

describe("signNote", () => {
  it("版・封筒・記録・受領書を残し、封筒の SHA-256 が sigHash になる", async () => {
    okVerify();
    const { provider, store } = makeProvider();
    const doc = makeDoc("本文");
    const res = await signNote(provider, input(doc), { post: okPost });
    expect(res.status).toBe("signed");
    if (res.status !== "signed") return;
    expect(res.proof.status).toBe("confirmed");

    const text = (await loadSignatureText(provider, res.record.id))!;
    expect(await sha256HexOfText(text)).toBe(res.record.sigHash);
    const m = JSON.parse(text) as SignatureManifest;
    expect(m.format).toBe(SIGNATURE_FORMAT);
    expect(m.signer.name).toBe("山田");
    expect(m.contentHash).toBe(await contentHashOf(doc));
    expect(m.document.title).toBe("実験ノート");
    expect(m.ink.strokes.length).toBe(1);
    expect(m.generator?.appVersion).toBeTruthy();

    const snaps = await listSnapshots(provider, "n1");
    expect(snaps.length).toBe(1);
    expect(res.record.snapshotId).toBe(snaps[0].id);
    expect(snaps[0].label).toContain("山田");

    expect(res.record.receipt?.status).toBe("confirmed");
    expect(store.get(signatureReceiptKey(res.record.id))).toBe("AAAA");
    // ハッシュだけを送る（本文は送らない）
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("同じ中身の版が既にあっても、新しい版を残してその id を記録に入れる", async () => {
    okVerify();
    const { provider } = makeProvider();
    const doc = makeDoc("本文");
    const a = await signNote(provider, input(doc), { post: okPost });
    const b = await signNote(provider, input(doc), { post: okPost });
    if (a.status !== "signed" || b.status !== "signed") throw new Error("signed のはず");
    expect(a.record.snapshotId).toBeTruthy();
    expect(b.record.snapshotId).toBeTruthy();
    expect(a.record.snapshotId).not.toBe(b.record.snapshotId);
  });

  it("局に届かなくても署名は成立し、確定待ちで残る", async () => {
    const { provider } = makeProvider();
    const res = await signNote(provider, input(makeDoc("本文")), {
      post: async () => {
        throw new Error("offline");
      },
    });
    expect(res.status).toBe("signed");
    if (res.status !== "signed") return;
    expect(res.proof.status).toBe("pending");
    expect(res.record.receipt).toMatchObject({ status: "pending", failures: 1 });
  });

  it("検証できない受領書は保存しない", async () => {
    verify.mockResolvedValue({ ok: false, genTime: null, message: "bad" });
    const { provider, store } = makeProvider();
    const res = await signNote(provider, input(makeDoc("本文")), { post: okPost });
    if (res.status !== "signed") throw new Error("signed のはず");
    expect(res.proof.status).toBe("pending");
    expect(store.has(signatureReceiptKey(res.record.id))).toBe(false);
  });

  it("404 は「この環境では付けられない」。記録に受領書は付かない", async () => {
    const { provider } = makeProvider();
    const res = await signNote(provider, input(makeDoc("本文")), { post: async () => ({ status: 404, json: null }) });
    if (res.status !== "signed") throw new Error("signed のはず");
    expect(res.proof.status).toBe("unsupported");
    expect(res.record.receipt).toBeUndefined();
  });

  it("appData が無い保存先は unsupported", async () => {
    const res = await signNote({} as StorageProvider, input(makeDoc("本文")));
    expect(res.status).toBe("unsupported");
  });
});

describe("summarizeSignatures", () => {
  it("変わっていなければ changed なし・受領書が合えば provenAt が付く", async () => {
    okVerify();
    const { provider } = makeProvider();
    const doc = makeDoc("本文");
    await signNote(provider, input(doc), { post: okPost });
    const [s] = await summarizeSignatures(provider, "n1", doc);
    expect(s.changed).toBe(false);
    expect(s.problem).toBe(false);
    expect(s.pending).toBe(false);
    expect(s.provenAt).toBe("2026-12-21T01:02:03.000Z");
  });

  it("中身が変わると changed", async () => {
    okVerify();
    const { provider } = makeProvider();
    await signNote(provider, input(makeDoc("本文")), { post: okPost });
    const [s] = await summarizeSignatures(provider, "n1", makeDoc("書き換えた"));
    expect(s.changed).toBe(true);
  });

  it("確定待ちは pending", async () => {
    const { provider } = makeProvider();
    await signNote(provider, input(makeDoc("本文")), {
      post: async () => {
        throw new Error("offline");
      },
    });
    const [s] = await summarizeSignatures(provider, "n1", makeDoc("本文"));
    expect(s.pending).toBe(true);
    expect(s.provenAt).toBeUndefined();
  });

  it("封筒が無い・書き換えられていれば problem（受領書の時刻も信じない）", async () => {
    okVerify();
    const { provider, store } = makeProvider();
    const doc = makeDoc("本文");
    const res = await signNote(provider, input(doc), { post: okPost });
    if (res.status !== "signed") throw new Error("signed のはず");
    store.set(signatureKey(res.record.id), "改ざん");
    let [s] = await summarizeSignatures(provider, "n1", doc);
    expect(s.problem).toBe(true);
    expect(s.provenAt).toBeUndefined();
    store.delete(signatureKey(res.record.id));
    [s] = await summarizeSignatures(provider, "n1", doc);
    expect(s.problem).toBe(true);
  });
});

describe("retryPendingSignatureProofs", () => {
  const offline = async () => {
    throw new Error("offline");
  };

  it("確定待ちを付け直し、確定したら以後は叩かない", async () => {
    const { provider } = makeProvider();
    await signNote(provider, input(makeDoc("本文")), { post: offline });
    okVerify();
    const post = vi.fn(okPost);
    expect(await retryPendingSignatureProofs(provider, "n1", { post })).toBe(true);
    expect((await listSignatures(provider, "n1"))[0].receipt?.status).toBe("confirmed");
    __resetSignatureRetryForTest();
    expect(await retryPendingSignatureProofs(provider, "n1", { post })).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("同じセッションで同じ署名を何度も叩かない", async () => {
    const { provider } = makeProvider();
    await signNote(provider, input(makeDoc("本文")), { post: offline });
    const post = vi.fn(offline);
    await retryPendingSignatureProofs(provider, "n1", { post });
    await retryPendingSignatureProofs(provider, "n1", { post });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("失敗が 5 回続いたら 7 日に 1 回へ控える", async () => {
    const { provider, store } = makeProvider();
    const t0 = new Date("2026-12-01T00:00:00.000Z");
    await signNote(provider, input(makeDoc("本文")), { post: offline, now: () => t0 });
    const idx = (await listSignatures(provider, "n1"))[0];
    store.set("signature-index-n1", [{ ...idx, receipt: { ...idx.receipt!, failures: 5, updatedAt: t0.toISOString() } }]);
    const post = vi.fn(offline);
    // 3 日後: 控える
    expect(await retryPendingSignatureProofs(provider, "n1", { post, now: () => new Date("2026-12-04T00:00:00.000Z") })).toBe(false);
    expect(post).not.toHaveBeenCalled();
    // 8 日後: 試す
    __resetSignatureRetryForTest();
    await retryPendingSignatureProofs(provider, "n1", { post, now: () => new Date("2026-12-09T00:00:00.000Z") });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("取り下げた署名は付け直さない", async () => {
    const { provider, store } = makeProvider();
    await signNote(provider, input(makeDoc("本文")), { post: offline });
    const idx = (await listSignatures(provider, "n1"))[0];
    store.set("signature-index-n1", [{ ...idx, withdrawnAt: "2026-12-22T00:00:00.000Z" }]);
    const post = vi.fn(okPost);
    expect(await retryPendingSignatureProofs(provider, "n1", { post })).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });
});
