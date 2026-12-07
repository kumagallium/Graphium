// 素材（data-manifest）と参照（reference）の再共有が、共有側の封筒の「知らない欄」を消さないことのテスト。
// 知らないものを持たない封筒では、書く JSON が直す前の式と 1 バイトも変わらない。

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { shareMedia } from "./share-media";
import { shareReference } from "./share-reference";
import { appendHistory } from "./share-history";
import { KNOWN_EXTRA_KEYS_BY_TYPE } from "./entry-unknown-fields";
import { computeSharedEntryHash, type SharedEntry } from "../../lib/storage/shared";
import { bytesToBase64 } from "@/lib/base64";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { AuthorIdentity } from "../document-provenance/types";

const author: AuthorIdentity = { name: "Ada", email: "a@b.co" };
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
        case "read_media_file":
          return btoa("image bytes");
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
        case "shared_write":
          this.writes.push(args);
          this.entries.set(`${args.entryType}/${args.id}`, args.content);
          return null;
        case "shared_read": {
          const v = this.entries.get(`${args.entryType}/${args.id}`);
          if (!v) throw new Error("not found");
          return v;
        }
        default:
          throw new Error(`unmocked: ${cmd}`);
      }
    });
  }
  lastContent(): string {
    return this.writes[this.writes.length - 1].content as string;
  }
  key(id: string): string {
    for (const k of this.entries.keys()) if (k.endsWith(`/${id}`)) return k;
    throw new Error(`no stored: ${id}`);
  }
  stored(id: string): { entry: any; body_base64: string } {
    return JSON.parse(this.entries.get(this.key(id))!);
  }
  entry(id: string): any {
    return this.stored(id).entry;
  }
  /** 共有側の封筒を書き換える（新しい版のアプリが足した欄を入れる） */
  seed(id: string, mutate: (entry: any) => void) {
    const s = this.stored(id);
    mutate(s.entry);
    this.entries.set(this.key(id), JSON.stringify(s));
  }
}

let fs: FakeFs;
beforeEach(() => {
  fs = new FakeFs();
  fs.install();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(T0));
});
afterEach(() => {
  vi.useRealTimers();
});
const advance = () => vi.setSystemTime(new Date(T1));

function makeMedia(overrides: Partial<MediaIndexEntry> = {}): MediaIndexEntry {
  return {
    fileId: "media-1",
    name: "photo.jpg",
    type: "image",
    mimeType: "image/jpeg",
    url: "file-media://media-1",
    thumbnailUrl: "",
    uploadedAt: "2026-05-04T00:00:00Z",
    usedIn: [],
    ...overrides,
  };
}

function makeUrl(overrides: Partial<MediaIndexEntry> = {}): MediaIndexEntry {
  return {
    fileId: "url-1",
    name: "Example Site",
    type: "url",
    mimeType: "text/html",
    url: "https://example.com/article",
    thumbnailUrl: "",
    uploadedAt: "2026-05-04T00:00:00Z",
    usedIn: [],
    urlMeta: { domain: "example.com", description: "An example article", ogImage: "https://example.com/og.png" },
    ...overrides,
  };
}

const mediaOptions = { sharedRoot: "/tmp/shared", blobRoot: "/tmp/blobs", author, title: "写真", description: "説明", noteContexts: ["材料X"] };
const refOptions = { sharedRoot: "/tmp/shared", author, title: "記事", description: "説明", noteContexts: ["材料X"] };

// ── 直す前の式の参照実装（git show HEAD:src/features/sharing/share-media.ts / share-reference.ts の組み立て）──

async function referenceMediaContent(entry: MediaIndexEntry, existing: SharedEntry | undefined): Promise<string> {
  const id = entry.sharedRef!.id;
  const now = new Date().toISOString();
  const history = appendHistory(existing);
  const blobRef = existing?.extra?.blobs ? (existing.extra.blobs as any[])[0] : fs.entry(id).extra.blobs[0];
  const base: SharedEntry = {
    id,
    type: "data-manifest",
    author,
    created_at: entry.sharedRef?.sharedAt ?? now,
    updated_at: now,
    hash: "",
    prov: { derived_from: [] },
    ...(history ? { history } : {}),
    extra: {
      title: mediaOptions.title,
      description: mediaOptions.description ?? null,
      media_type: entry.type,
      mime_type: entry.mimeType,
      original_filename: entry.name,
      blobs: [blobRef],
      noteContexts: mediaOptions.noteContexts ?? [],
    },
  };
  const body = new TextEncoder().encode("");
  const hash = await computeSharedEntryHash(base, body);
  return JSON.stringify({ entry: { ...base, hash }, body_base64: bytesToBase64(body) });
}

async function referenceReferenceContent(entry: MediaIndexEntry, existing: SharedEntry | undefined): Promise<string> {
  const id = entry.sharedRef!.id;
  const now = new Date().toISOString();
  const title = refOptions.title;
  const description = refOptions.description || entry.urlMeta?.description;
  const body = new TextEncoder().encode(JSON.stringify({ url: entry.url, title, domain: entry.urlMeta?.domain, description }));
  const history = appendHistory(existing);
  const base: SharedEntry = {
    id,
    type: "reference",
    author,
    created_at: entry.sharedRef?.sharedAt ?? now,
    updated_at: now,
    hash: "",
    prov: { derived_from: [] },
    ...(history ? { history } : {}),
    extra: {
      title,
      url: entry.url,
      domain: entry.urlMeta?.domain ?? null,
      description: description ?? null,
      noteContexts: refOptions.noteContexts ?? [],
    },
  };
  const hash = await computeSharedEntryHash(base, body);
  return JSON.stringify({ entry: { ...base, hash }, body_base64: bytesToBase64(body) });
}

const withRef = (e: MediaIndexEntry, r: { id: string; type: any; sharedAt: string; hash: string }): MediaIndexEntry =>
  ({ ...e, sharedRef: r }) as MediaIndexEntry;

const seedEnvelope = (e: any) => {
  e.futureEnvelopeField = { a: 1 };
  e.prov.futureProvField = "p";
  e.extra.futureExtraField = [1, 2];
};
const expectKept = (e: any) => {
  expect(e.futureEnvelopeField).toEqual({ a: 1 });
  expect(e.prov.futureProvField).toBe("p");
  expect(e.extra.futureExtraField).toEqual([1, 2]);
};

describe("素材の再共有", () => {
  async function first() {
    const r = await shareMedia(makeMedia(), mediaOptions);
    if (!r.ok) throw new Error("share failed");
    return withRef(makeMedia(), r.sharedRef);
  }

  it("(a) 知らないものが無い既存の封筒への再共有は、直す前の式と完全一致", async () => {
    const entry = await first();
    advance();
    const existing = fs.entry(entry.sharedRef!.id);
    const expected = await referenceMediaContent(entry, existing);
    expect((await shareMedia(entry, mediaOptions)).ok).toBe(true);
    expect(fs.lastContent()).toBe(expected);
  });

  it("(b) 既存の封筒の知らないキー（直下・prov・extra）が、再共有のあとも残る", async () => {
    const entry = await first();
    const id = entry.sharedRef!.id;
    fs.seed(id, seedEnvelope);
    advance();
    expect((await shareMedia(entry, mediaOptions)).ok).toBe(true);
    expectKept(fs.entry(id));
    // 知っている欄は組み直した値（今回の時刻・題）
    expect(fs.entry(id).updated_at).toBe(T1);
    expect(fs.entry(id).extra.title).toBe("写真");
  });

  it("(c) 既存が読めないときは、今までどおり（履歴なし・知らない欄なし）", async () => {
    const entry = withRef(makeMedia(), { id: "00000000-0000-7000-8000-000000000000", type: "data-manifest", sharedAt: T0, hash: "" });
    // 読めない状態でも共有は通る。参照実装は「既存なし（履歴なし）」の式で、blob は書かれた封筒から取る
    expect((await shareMedia(entry, mediaOptions)).ok).toBe(true);
    const written = fs.lastContent();
    const blobRef = JSON.parse(written).entry.extra.blobs[0];
    const expected = await referenceMediaContent(entry, { extra: { blobs: [blobRef] } } as unknown as SharedEntry);
    expect(written).toBe(expected);
  });
});

describe("参照の再共有", () => {
  async function first() {
    const r = await shareReference(makeUrl(), refOptions);
    if (!r.ok) throw new Error("share failed");
    return withRef(makeUrl(), r.sharedRef);
  }

  it("(a) 知らないものが無い既存の封筒への再共有は、直す前の式と完全一致", async () => {
    const entry = await first();
    advance();
    const expected = await referenceReferenceContent(entry, fs.entry(entry.sharedRef!.id));
    expect((await shareReference(entry, refOptions)).ok).toBe(true);
    expect(fs.lastContent()).toBe(expected);
  });

  it("(b) 既存の封筒の知らないキーが残る。素材でしか書かない media_type は、参照では知らない欄として残る", async () => {
    const entry = await first();
    const id = entry.sharedRef!.id;
    fs.seed(id, (e) => {
      seedEnvelope(e);
      e.extra.media_type = "x";
    });
    advance();
    expect((await shareReference(entry, refOptions)).ok).toBe(true);
    expectKept(fs.entry(id));
    expect(fs.entry(id).extra.media_type).toBe("x");
  });

  it("(c) 既存が読めないときは、今までどおり", async () => {
    const entry = withRef(makeUrl(), { id: "00000000-0000-7000-8000-000000000001", type: "reference", sharedAt: T0, hash: "" });
    expect((await shareReference(entry, refOptions)).ok).toBe(true);
    const expected = await referenceReferenceContent(entry, undefined);
    expect(fs.lastContent()).toBe(expected);
  });
});

describe("番人: 素材・参照で書かれる extra のキーが、その種別の一覧と一致する", () => {
  it("素材", async () => {
    const r = await shareMedia(makeMedia(), mediaOptions);
    if (!r.ok) throw new Error("share failed");
    expect(Object.keys(fs.entry(r.sharedRef.id).extra).sort()).toEqual(Object.keys(KNOWN_EXTRA_KEYS_BY_TYPE["data-manifest"]).sort());
  });

  it("参照", async () => {
    const r = await shareReference(makeUrl(), refOptions);
    if (!r.ok) throw new Error("share failed");
    expect(Object.keys(fs.entry(r.sharedRef.id).extra).sort()).toEqual(Object.keys(KNOWN_EXTRA_KEYS_BY_TYPE.reference).sort());
  });
});
