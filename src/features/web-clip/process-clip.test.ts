import { describe, it, expect } from "vitest";
import { processClip, type ProcessClipDeps } from "./process-clip";
import { drainClipInbox } from "./use-web-clip-inbox";
import type { WebClip } from "./clip-note";
import type { MediaIndexEntry } from "../asset-browser/media-index";

const clip = (over: Partial<WebClip> = {}): WebClip => ({
  id: "00000000-0000-4000-8000-000000000001",
  url: "https://example.com/article",
  title: "Article",
  text: "picked sentence",
  clippedAt: "2026-11-03T10:00:00.000Z",
  receivedAt: "2026-11-03T10:00:01.000Z",
  ...over,
});

/** 素材とメモを手元の配列で持つ偽物の依存 */
function fakeDeps() {
  const media: MediaIndexEntry[] = [];
  const memos: { id: string; text: string; sourceAsset: unknown; folder: string; createdAt: string }[] = [];
  const deps: ProcessClipDeps = {
    getMediaIndex: () => ({ media }),
    addUrlEntry: (e) => media.push(e),
    createMemo: async ({ text, createdAt, sourceAsset, folder }) => {
      const id = `memo-${memos.length + 1}`;
      memos.push({ id, text, sourceAsset, folder, createdAt });
      return { id, text, createdAt };
    },
    newUrlEntryId: () => `url-${media.length + 1}`,
    domainOf: (u) => new URL(u).host,
    faviconOf: () => "",
  };
  return { deps, media, memos };
}

describe("processClip", () => {
  it("初回: URL 素材を登録し、その素材を出典にしたメモを作る。ノートは作らない", async () => {
    const f = fakeDeps();
    const r = await processClip(clip({ doi: "10.1000/abc" }), "Web clips", f.deps);
    expect(r).toEqual({ fileId: "url-1", title: "Article", memoId: "memo-1", createdEntry: true });
    expect(f.media).toHaveLength(1);
    expect(f.media[0].noteContexts).toEqual(["Web clips"]);
    expect(f.media[0].webClip).toEqual({ doi: "10.1000/abc" });
    expect(f.memos[0]).toMatchObject({
      text: "picked sentence\n\n— Article",
      sourceAsset: { fileId: "url-1", type: "url" },
      folder: "Web clips",
      createdAt: "2026-11-03T10:00:00.000Z",
    });
  });

  it("同じページ（追跡用クエリ違い）の 2 回目は、同じ URL 素材にメモを足す", async () => {
    const f = fakeDeps();
    const first = await processClip(clip(), "F", f.deps);
    const second = await processClip(clip({ url: "https://example.com/article?utm_source=x", text: "second" }), "F", f.deps);
    expect(second.fileId).toBe(first.fileId);
    expect(second.createdEntry).toBe(false);
    expect(f.media).toHaveLength(1);
    expect(f.memos.map((m) => (m.sourceAsset as { fileId: string }).fileId)).toEqual(["url-1", "url-1"]);
  });

  it("前の版がまとめ先のノートを記録した素材でも、ノートには触らずメモだけ足す", async () => {
    const f = fakeDeps();
    f.media.push({
      fileId: "old-url",
      name: "Old article",
      type: "url",
      mimeType: "text/x-uri",
      url: "https://example.com/article",
      thumbnailUrl: "",
      uploadedAt: "2026-11-04T00:00:00Z",
      usedIn: [],
      webClip: { noteId: "old-note" },
    });
    const r = await processClip(clip(), "F", f.deps);
    expect(r).toMatchObject({ fileId: "old-url", title: "Old article", createdEntry: false });
    expect(f.media).toHaveLength(1);
    expect(f.media[0].webClip).toEqual({ noteId: "old-note" });
  });

  it("範囲を選ばずにクリップ: メモは作らず、ページを素材として残すだけ。2 回目は何も増えない", async () => {
    const f = fakeDeps();
    const r1 = await processClip(clip({ text: undefined }), "F", f.deps);
    expect(r1.memoId).toBeUndefined();
    expect(f.memos).toHaveLength(0);
    const r2 = await processClip(clip({ text: "  " }), "F", f.deps);
    expect(r2.fileId).toBe(r1.fileId);
    expect(f.media).toHaveLength(1);
    expect(f.memos).toHaveLength(0);
  });
});

describe("drainClipInbox", () => {
  it("振り分けた分だけ受け取り済みにし、失敗した分は残す", async () => {
    const f = fakeDeps();
    const good = clip();
    const bad = clip({ id: "00000000-0000-4000-8000-000000000002", url: "https://bad.example" });
    const deps = {
      ...f.deps,
      createMemo: async (a: Parameters<ProcessClipDeps["createMemo"]>[0]) => {
        if (a.text.includes("boom")) throw new Error("save failed");
        return f.deps.createMemo(a);
      },
    };
    const acked: string[] = [];
    const errors: string[] = [];
    const found = await drainClipInbox(
      () => ({ folder: "F", deps, onError: (c) => errors.push(c.id) }),
      { fetchInbox: async () => [good, { ...bad, text: "boom" }], ack: async (id) => void acked.push(id) },
    );
    expect(found).toBe(true);
    expect(acked).toEqual([good.id]);
    expect(errors).toEqual([bad.id]);
  });

  it("同じ回に同じページが 2 件: 索引が古いままでも、URL 素材は 1 つにまとめる", async () => {
    const f = fakeDeps();
    // React の state と同じく、同じ回のうちは登録した素材が見えない索引
    const deps: ProcessClipDeps = { ...f.deps, getMediaIndex: () => ({ media: [] }) };
    await drainClipInbox(
      () => ({ folder: "F", deps }),
      {
        fetchInbox: async () => [clip(), clip({ id: "00000000-0000-4000-8000-000000000004", url: "https://example.com/article#b", text: "two" })],
        ack: async () => {},
      },
    );
    expect(f.media).toHaveLength(1);
    expect(f.memos).toHaveLength(2);
    expect(f.memos.every((m) => (m.sourceAsset as { fileId: string }).fileId === "url-1")).toBe(true);
  });

  it("sidecar が無ければ false", async () => {
    const f = fakeDeps();
    const found = await drainClipInbox(
      () => ({ folder: "F", deps: f.deps }),
      { fetchInbox: async () => null, ack: async () => {} },
    );
    expect(found).toBe(false);
  });
});
