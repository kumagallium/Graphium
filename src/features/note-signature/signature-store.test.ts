import { describe, it, expect } from "vitest";
import type { StorageProvider } from "../../lib/storage/types";
import {
  addSignature,
  listSignatures,
  loadSignatureText,
  signatureIndexKey,
  signatureKey,
  supportsSignatures,
  updateSignatureRecord,
  withdrawSignature,
} from "./signature-store";
import type { SignatureRecord } from "./types";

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

const rec = (id: string, signedAt: string): SignatureRecord => ({
  id,
  noteId: "n1",
  signedAt,
  signerName: "山田",
  role: "reviewer",
  contentHash: "h",
  sigHash: "s",
});

describe("signature-store", () => {
  it("キーに ':' を使わない", () => {
    expect(signatureIndexKey("n1")).not.toContain(":");
    expect(signatureKey("x")).not.toContain(":");
  });

  it("appData が無い保存先は使えない", () => {
    expect(supportsSignatures({} as StorageProvider)).toBe(false);
    expect(supportsSignatures(makeProvider().provider)).toBe(true);
  });

  it("追加した署名を署名した順に返し、封筒の文字列をそのまま読める", async () => {
    const { provider } = makeProvider();
    await addSignature(provider, rec("b", "2026-12-02T00:00:00.000Z"), "{\"b\":1}");
    await addSignature(provider, rec("a", "2026-12-01T00:00:00.000Z"), "{\"a\":1}");
    expect((await listSignatures(provider, "n1")).map((r) => r.id)).toEqual(["a", "b"]);
    expect(await loadSignatureText(provider, "a")).toBe("{\"a\":1}");
    expect(await loadSignatureText(provider, "zzz")).toBeNull();
  });

  it("同時に足しても取りこぼさない（索引の書き込みを直列にする）", async () => {
    const { provider } = makeProvider();
    await Promise.all(
      ["1", "2", "3", "4"].map((i) => addSignature(provider, rec(i, `2026-12-0${i}T00:00:00.000Z`), i)),
    );
    expect((await listSignatures(provider, "n1")).length).toBe(4);
  });

  it("取り下げは記録に withdrawnAt を入れるだけで、封筒は消さない", async () => {
    const { provider, store } = makeProvider();
    await addSignature(provider, rec("a", "2026-12-01T00:00:00.000Z"), "env");
    const out = await withdrawSignature(provider, "n1", "a", () => new Date("2026-12-05T00:00:00.000Z"));
    expect(out?.withdrawnAt).toBe("2026-12-05T00:00:00.000Z");
    expect((await listSignatures(provider, "n1"))[0].withdrawnAt).toBe("2026-12-05T00:00:00.000Z");
    expect(store.get(signatureKey("a"))).toBe("env");
  });

  it("対象が無い更新は null、fn が null なら書かない", async () => {
    const { provider } = makeProvider();
    expect(await updateSignatureRecord(provider, "n1", "none", (r) => r)).toBeNull();
    await addSignature(provider, rec("a", "2026-12-01T00:00:00.000Z"), "env");
    const before = await listSignatures(provider, "n1");
    await updateSignatureRecord(provider, "n1", "a", () => null);
    expect(await listSignatures(provider, "n1")).toEqual(before);
  });
});
