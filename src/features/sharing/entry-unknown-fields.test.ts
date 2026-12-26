// 共有側に既にある「知らない欄」を保つ部品（純関数）の単体テスト

import { describe, it, expect } from "vitest";
import {
  KNOWN_ENTRY_KEYS,
  KNOWN_EXTRA_KEYS_BY_TYPE,
  carrySharedBodyUnknownFields,
  carryUnknownEntryFields,
  mergeCarriedBlobs,
} from "./entry-unknown-fields";
import type { GraphiumDocument } from "../../lib/document-types";
import { MAX_DOCUMENT_VERSION } from "../../lib/document-version";
import type { BlobRef, SharedEntry } from "../../lib/storage/shared";
import { withFutureFields, lostFutureFields } from "../../lib/document-unknown-fields.test-helpers";

const author = { name: "Ada", email: "a@b.co" };

function entry(overrides: Partial<SharedEntry> = {}): SharedEntry {
  return {
    id: "e1",
    type: "note",
    author,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
    hash: "",
    prov: { derived_from: [] },
    extra: { title: "t", bodyHash: "h" },
    ...overrides,
  };
}

function doc(overrides: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 5,
    title: "t",
    pages: [{ id: "p1", title: "t", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    ...overrides,
  } as GraphiumDocument;
}

const blob = (hash: string): BlobRef => ({ provider: "local-folder", uri: `file:///${hash}`, hash, size: 1 });

describe("carryUnknownEntryFields", () => {
  it("知らないものが無ければ同じ参照を返す", () => {
    const built = entry();
    expect(carryUnknownEntryFields(built, entry({ hash: "old", status: "active" }))).toBe(built);
  });

  it("既存が無い・オブジェクトでないときは何もしない", () => {
    const built = entry();
    expect(carryUnknownEntryFields(built, undefined)).toBe(built);
    expect(carryUnknownEntryFields(built, "x" as unknown as SharedEntry)).toBe(built);
    expect(carryUnknownEntryFields(built, [] as unknown as SharedEntry)).toBe(built);
  });

  it("封筒の直下・prov の直下・extra の直下の知らない欄が、それぞれ写る", () => {
    const built = entry();
    const existing = {
      ...entry(),
      futureTop: { a: 1 },
      prov: { derived_from: ["x"], futureProv: "p" },
      extra: { title: "old", futureExtra: [1, 2] },
    } as unknown as SharedEntry;
    const out = carryUnknownEntryFields(built, existing) as unknown as Record<string, any>;
    expect(out.futureTop).toEqual({ a: 1 });
    expect(out.prov).toEqual({ derived_from: [], futureProv: "p" });
    expect(out.extra).toEqual({ title: "t", bodyHash: "h", futureExtra: [1, 2] });
    // 知っている欄は組み直した値のまま
    expect(out.id).toBe("e1");
    expect(out.extra.title).toBe("t");
  });

  it("写した欄は、その階層の既存の欄の後ろに付く", () => {
    const existing = { ...entry(), futureTop: 1, extra: { futureExtra: 1 } } as unknown as SharedEntry;
    const out = carryUnknownEntryFields(entry(), existing);
    expect(Object.keys(out)).toEqual([...Object.keys(entry()), "futureTop"]);
    expect(Object.keys(out.extra!)).toEqual(["title", "bodyHash", "futureExtra"]);
  });

  it("built にある名前の欄は上書きしない", () => {
    const built = { ...entry(), futureTop: "new", extra: { title: "t", futureExtra: "new" } } as unknown as SharedEntry;
    const existing = { ...entry(), futureTop: "old", extra: { futureExtra: "old" } } as unknown as SharedEntry;
    expect(carryUnknownEntryFields(built, existing)).toBe(built);
  });

  it("知っている欄（status・attestations・extra.updatedBy など）は、既存にあっても持ち込まない", () => {
    const existing = entry({
      status: "active",
      attestations: [],
      history: [],
      extra: { updatedBy: author, acceptsUpdates: true, checklist: {}, blobs: [] },
    });
    const built = entry();
    expect(carryUnknownEntryFields(built, existing)).toBe(built);
  });

  it("__proto__ は写さない", () => {
    const existing = JSON.parse(
      '{"id":"e1","type":"note","author":{},"prov":{"__proto__":{"x":1}},"extra":{"__proto__":{"y":1}},"__proto__":{"z":1}}',
    ) as SharedEntry;
    const built = entry();
    const out = carryUnknownEntryFields(built, existing);
    expect(out).toBe(built);
    expect(({} as Record<string, unknown>).z).toBeUndefined();
  });

  it("built に extra が無く、写す extra の欄があるときは、写した欄だけの extra を作る", () => {
    const { extra: _drop, ...rest } = entry();
    void _drop;
    const built = rest as SharedEntry;
    const existing = entry({ extra: { title: "old", futureExtra: 1 } as Record<string, unknown> });
    const out = carryUnknownEntryFields(built, existing);
    expect(out.extra).toEqual({ futureExtra: 1 });
    // 写す欄が無ければ extra は作らない
    expect(carryUnknownEntryFields(built, entry())).toBe(built);
  });

  it("existing の extra / prov がオブジェクトでなければ無視する", () => {
    const built = entry();
    const existing = { ...entry(), prov: "x", extra: [1] } as unknown as SharedEntry;
    expect(carryUnknownEntryFields(built, existing)).toBe(built);
  });

  it("知っている extra のキーは種別ごと: ノートの封筒の description は残り、title は残らない", () => {
    const existing = entry({ extra: { title: "old", description: "d", url: "u", bodyHash: "x" } });
    const out = carryUnknownEntryFields(entry(), existing);
    // 素材・参照でしか書かないキーは、ノートの封筒では知らない欄
    expect(out.extra).toEqual({ title: "t", bodyHash: "h", description: "d", url: "u" });
    // 素材の封筒なら description は知っている欄（持ち込まない）
    const manifest = entry({ type: "data-manifest", extra: { title: "t" } });
    const out2 = carryUnknownEntryFields(manifest, entry({ type: "data-manifest", extra: { description: "d", url: "u" } }));
    expect(out2.extra).toEqual({ title: "t", url: "u" });
  });

  it("未知の type の封筒でも落ちない（extra の欄はすべて知らない欄になる）", () => {
    const built = entry({ type: "future-type" as unknown as SharedEntry["type"], extra: { title: "t" } });
    const existing = entry({ type: "future-type" as unknown as SharedEntry["type"], extra: { title: "old", x: 1 } });
    expect(carryUnknownEntryFields(built, existing).extra).toEqual({ title: "t", x: 1 });
    // Object.prototype 上の名前（constructor 等）の type でも落ちない
    const odd = entry({ type: "constructor" as unknown as SharedEntry["type"], extra: { title: "t" } });
    expect(() => carryUnknownEntryFields(odd, odd)).not.toThrow();
  });

  it("種別ごとの一覧に、封筒の extra を書く種別がそろっている", () => {
    for (const t of ["note", "knowledge", "proposal", "data-manifest", "reference", "template", "comment", "report"]) {
      expect(Object.keys(KNOWN_EXTRA_KEYS_BY_TYPE)).toContain(t);
    }
    expect(Object.keys(KNOWN_ENTRY_KEYS)).toContain("extra");
  });
});

describe("carrySharedBodyUnknownFields", () => {
  // 共有側に既にあった本文（版は手元と同じ）
  const shared = () => withFutureFields(doc(), { newerVersion: false });

  it("版が同じなら、知らない欄と 2 ページ目以降が写る", () => {
    const built = doc();
    const out = carrySharedBodyUnknownFields(built, shared());
    expect(out).not.toBe(built);
    expect(lostFutureFields(out, shared())).toEqual([]);
  });

  it("知らないものが無ければ同じ参照", () => {
    const built = doc();
    expect(carrySharedBodyUnknownFields(built, doc())).toBe(built);
  });

  it("共有側が新しい・古い・版が無いときは写さない", () => {
    const built = doc();
    expect(carrySharedBodyUnknownFields(built, { ...shared(), version: 6 })).toBe(built);
    expect(carrySharedBodyUnknownFields(built, { ...shared(), version: 4 })).toBe(built);
    const { version: _v, ...noVersion } = shared();
    void _v;
    expect(carrySharedBodyUnknownFields(built, noVersion)).toBe(built);
    expect(carrySharedBodyUnknownFields(built, { ...shared(), version: "5" })).toBe(built);
  });

  it("6 と 7 は同じ形として写し、番号は写したあとの本文から付ける（6→7・7→6 とも知らない欄が残る）", () => {
    const box = { id: "c", type: "chart", props: { config: JSON.stringify({ chartType: "box", series: [] }) }, children: [] };
    const plain6 = doc({ version: 6 } as Partial<GraphiumDocument>);
    const withBox = (d: GraphiumDocument) => ({ ...d, pages: [{ ...d.pages[0], blocks: [...(d.pages[0].blocks as unknown[]), box] }] }) as unknown as GraphiumDocument;
    // 「(d) 新しい版の番号」は番号を持ち越したかの項目。6・7 は本文から付け直すので、ここでは見ない
    const lost = (out: GraphiumDocument, from: GraphiumDocument) => lostFutureFields(out, from).filter((x) => !x.startsWith("(d)"));
    // 共有側が 6（知らない欄あり）、手元で箱ひげ図を足して 7 になった写しを再共有
    const shared6 = { ...withFutureFields(plain6, { newerVersion: false }), version: 6 } as GraphiumDocument;
    const built7 = { ...withBox(plain6), version: 7 } as GraphiumDocument;
    const out67 = carrySharedBodyUnknownFields(built7, shared6);
    expect(lost(out67, shared6)).toEqual([]);
    expect(out67.version).toBe(7);
    // 共有側が 7（知らない欄あり）、手元で箱ひげ図を消して 6 になった写しを再共有
    const shared7 = { ...withFutureFields(withBox(plain6), { newerVersion: false }), version: 7 } as GraphiumDocument;
    const built6 = { ...plain6, version: 6 } as GraphiumDocument;
    const out76 = carrySharedBodyUnknownFields(built6, shared7);
    expect(lost(out76, shared7)).toEqual([]);
    expect(out76.version).toBe(6);
    // このアプリが書く上限より新しい番号は今までどおり写さない
    expect(carrySharedBodyUnknownFields(built6, { ...shared7, version: MAX_DOCUMENT_VERSION + 1 })).toBe(built6);
  });

  it("手元の本文に版が無いときも写さない", () => {
    const { version: _v, ...noVersion } = doc();
    void _v;
    const built = noVersion as unknown as GraphiumDocument;
    expect(carrySharedBodyUnknownFields(built, shared())).toBe(built);
  });

  it("共有側が無い・オブジェクトでないときは何もしない", () => {
    const built = doc();
    expect(carrySharedBodyUnknownFields(built, undefined)).toBe(built);
    expect(carrySharedBodyUnknownFields(built, null)).toBe(built);
    expect(carrySharedBodyUnknownFields(built, "x")).toBe(built);
    expect(carrySharedBodyUnknownFields(built, {})).toBe(built);
  });

  it("built にある欄は上書きしない（手元の知っている欄が正）", () => {
    const built = doc({ title: "new" });
    const out = carrySharedBodyUnknownFields(built, { ...shared(), title: "old" });
    expect(out.title).toBe("new");
  });

  it("手元の本文に pages が無い・配列でないときは例外にせず、同じ参照を返す", () => {
    const { pages: _p, ...noPages } = doc();
    void _p;
    const a = noPages as unknown as GraphiumDocument;
    expect(() => carrySharedBodyUnknownFields(a, shared())).not.toThrow();
    expect(carrySharedBodyUnknownFields(a, shared())).toBe(a);
    const b = { ...doc(), pages: null } as unknown as GraphiumDocument;
    expect(carrySharedBodyUnknownFields(b, shared())).toBe(b);
  });

  it("共有側の pages にオブジェクトでない要素が混ざる・配列でないときは写さない", () => {
    const built = doc();
    for (const bad of [null, 1, "x", []]) {
      const existing = { ...shared(), pages: [...shared().pages, bad] };
      expect(carrySharedBodyUnknownFields(built, existing)).toBe(built);
    }
    expect(carrySharedBodyUnknownFields(built, { ...shared(), pages: null })).toBe(built);
    expect(carrySharedBodyUnknownFields(built, { ...shared(), pages: "x" })).toBe(built);
    expect(carrySharedBodyUnknownFields(built, { ...shared(), pages: {} })).toBe(built);
  });

  it("共有側に pages が無く、知らない欄だけがあるときは写る", () => {
    const built = doc();
    const { pages: _p, ...rest } = shared();
    void _p;
    const out = carrySharedBodyUnknownFields(built, rest);
    expect(out).not.toBe(built);
    expect((out as any).futureFlag).toBe(true);
    expect(out.pages).toHaveLength(1);
  });

  it("2 ページ目以降を写すとき、先頭ページの ID は共有側のものを保つ", () => {
    const built = doc();
    built.pages = [{ ...built.pages[0], id: "p-local" }];
    const out = carrySharedBodyUnknownFields(built, shared());
    expect(out.pages[0].id).toBe("p1");
  });
});

describe("mergeCarriedBlobs", () => {
  const bodyOf = (...hashes: string[]) => JSON.stringify({ pages: hashes.map((h) => ({ url: `shared-blob:${h}` })) });

  it("既存の extra.blobs のうち、本文が指していて、無い hash だけを後ろに足す", () => {
    const blobs = [blob("h1")];
    const existing = entry({ extra: { blobs: [blob("h1"), blob("h2")] } });
    const out = mergeCarriedBlobs(blobs, existing, bodyOf("h1", "h2"));
    expect(out.map((b) => b.hash)).toEqual(["h1", "h2"]);
    expect(blobs).toHaveLength(1); // 元は変えない
  });

  it("本文が指さない blob は足さない", () => {
    const blobs = [blob("h1")];
    const existing = entry({ extra: { blobs: [blob("h2"), blob("h3")] } });
    const out = mergeCarriedBlobs(blobs, existing, bodyOf("h1", "h3"));
    expect(out.map((b) => b.hash)).toEqual(["h1", "h3"]);
    expect(mergeCarriedBlobs([], existing, bodyOf())).toEqual([]);
  });

  it("壊れた形の要素は無視する", () => {
    const existing = entry({ extra: { blobs: [null, 1, {}, { hash: 3 }, { hash: "" }, blob("h2")] } });
    expect(mergeCarriedBlobs([], existing, bodyOf("h2", "3")).map((b) => b.hash)).toEqual(["h2"]);
  });

  it("足すものが無ければ同じ参照。既存や extra.blobs が無い・配列でないときも同じ", () => {
    const blobs = [blob("h1")];
    expect(mergeCarriedBlobs(blobs, entry({ extra: { blobs: [blob("h1")] } }), bodyOf("h1"))).toBe(blobs);
    expect(mergeCarriedBlobs(blobs, undefined, bodyOf("h1"))).toBe(blobs);
    expect(mergeCarriedBlobs(blobs, entry(), bodyOf("h1"))).toBe(blobs);
    expect(mergeCarriedBlobs(blobs, entry({ extra: { blobs: "x" } }), bodyOf("h1"))).toBe(blobs);
  });
});
