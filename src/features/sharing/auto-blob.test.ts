// auto-blob のユニットテスト（Tauri 非依存）。

import { describe, it, expect } from "vitest";
import {
  collectMediaRefs,
  rewriteMediaUrls,
  makeSharedBlobUrl,
  parseSharedBlobUrl,
  autoUploadMediaBlobs,
} from "./auto-blob";
import type { GraphiumDocument } from "../../lib/document-types";
import type { BlobRef, BlobStorageProvider } from "../../lib/storage/shared";

function doc(blocks: any[]): GraphiumDocument {
  return {
    version: 5,
    title: "t",
    pages: [
      { id: "p1", title: "t", blocks, labels: {}, provLinks: [], knowledgeLinks: [] },
    ],
    createdAt: "2026-05-05T00:00:00Z",
    modifiedAt: "2026-05-05T00:00:00Z",
  };
}

const fakeExtract = (url: string): string | null => {
  const m = url.match(/^file-media:\/\/(.+)$/);
  return m ? m[1] : null;
};

describe("makeSharedBlobUrl / parseSharedBlobUrl", () => {
  it("ラウンドトリップで hash が復元できる", () => {
    const hash = "sha256:" + "a".repeat(64);
    const url = makeSharedBlobUrl(hash);
    expect(url).toBe(`shared-blob:${hash}`);
    expect(parseSharedBlobUrl(url)).toBe(hash);
  });
  it("該当しない URL は null", () => {
    expect(parseSharedBlobUrl("file-media://abc")).toBeNull();
  });
});

describe("collectMediaRefs", () => {
  it("image / video / audio / file / pdf を全て拾い、重複 url は dedup する", () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "file-media://A" } },
      { id: "b2", type: "video", props: { url: "file-media://B" } },
      { id: "b3", type: "audio", props: { url: "file-media://C" } },
      { id: "b4", type: "file", props: { url: "file-media://D" } },
      { id: "b5", type: "pdf", props: { url: "file-media://E" } },
      { id: "b6", type: "image", props: { url: "file-media://A" } }, // 重複
      { id: "b7", type: "paragraph", content: [] },
    ]);
    const refs = collectMediaRefs(d, fakeExtract);
    expect(refs.map((r) => r.fileId)).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("外部 URL（extractFileId が null を返す）はスキップ", () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "https://example.com/x.png" } },
      { id: "b2", type: "image", props: { url: "file-media://X" } },
    ]);
    const refs = collectMediaRefs(d, fakeExtract);
    expect(refs).toHaveLength(1);
    expect(refs[0].fileId).toBe("X");
  });

  it("既に shared-blob: の url はスキップ（fork 由来の引用は再アップロード不要）", () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "shared-blob:sha256:deadbeef" } },
      { id: "b2", type: "image", props: { url: "file-media://Y" } },
    ]);
    const refs = collectMediaRefs(d, fakeExtract);
    expect(refs).toHaveLength(1);
    expect(refs[0].fileId).toBe("Y");
  });

  it("子ブロックの media も再帰的に拾う", () => {
    const d = doc([
      {
        id: "b1",
        type: "paragraph",
        content: [],
        children: [
          { id: "b2", type: "image", props: { url: "file-media://Z" } },
        ],
      },
    ]);
    const refs = collectMediaRefs(d, fakeExtract);
    expect(refs).toHaveLength(1);
    expect(refs[0].fileId).toBe("Z");
  });
});

describe("rewriteMediaUrls", () => {
  it("mapping にある url のみ置換、他は無変更、元 doc は immutable", () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "file-media://A", caption: "x" } },
      { id: "b2", type: "image", props: { url: "https://ext/img" } },
    ]);
    const map = new Map([["file-media://A", "shared-blob:sha256:abc"]]);
    const out = rewriteMediaUrls(d, map);
    expect(out.pages[0].blocks[0].props.url).toBe("shared-blob:sha256:abc");
    expect(out.pages[0].blocks[0].props.caption).toBe("x");
    expect(out.pages[0].blocks[1].props.url).toBe("https://ext/img");
    // immutable
    expect(d.pages[0].blocks[0].props.url).toBe("file-media://A");
    expect(out).not.toBe(d);
  });

  it("mapping が空なら同一参照を返す", () => {
    const d = doc([{ id: "b1", type: "image", props: { url: "file-media://A" } }]);
    expect(rewriteMediaUrls(d, new Map())).toBe(d);
  });
});

describe("autoUploadMediaBlobs", () => {
  it("各 fileId に対して blobProvider.put を呼び、url を置換し、BlobRef を hash で dedup する", async () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "file-media://A" } },
      { id: "b2", type: "image", props: { url: "file-media://B" } },
      { id: "b3", type: "image", props: { url: "file-media://A" } }, // 同 url 再利用
    ]);
    const bytesByFile: Record<string, Uint8Array> = {
      A: new Uint8Array([1, 2, 3]),
      B: new Uint8Array([4, 5, 6]),
    };
    const fakeBlob: BlobStorageProvider = {
      kind: "fake",
      put: async (bytes) => ({
        provider: "fake",
        uri: `fake://h-${bytes[0]}`,
        hash: `sha256:h-${bytes[0]}`,
        size: bytes.length,
      } satisfies BlobRef),
      get: async () => new Uint8Array(),
      url: async () => "",
      verifyHash: async () => true,
    };
    const result = await autoUploadMediaBlobs(d, {
      extractFileId: fakeExtract,
      fetchBytes: async (id) => bytesByFile[id],
      blobProvider: fakeBlob,
    });
    expect(result.blobs.map((b) => b.hash).sort()).toEqual(["sha256:h-1", "sha256:h-4"]);
    expect(result.doc.pages[0].blocks[0].props.url).toBe("shared-blob:sha256:h-1");
    expect(result.doc.pages[0].blocks[1].props.url).toBe("shared-blob:sha256:h-4");
    expect(result.doc.pages[0].blocks[2].props.url).toBe("shared-blob:sha256:h-1");
  });

  it("media が無ければ blobs は空、doc は同一参照", async () => {
    const d = doc([{ id: "b1", type: "paragraph", content: [] }]);
    const result = await autoUploadMediaBlobs(d, {
      extractFileId: fakeExtract,
      fetchBytes: async () => new Uint8Array(),
      blobProvider: {
        kind: "fake",
        put: async () => {
          throw new Error("should not be called");
        },
        get: async () => new Uint8Array(),
        url: async () => "",
        verifyHash: async () => true,
      },
    });
    expect(result.blobs).toEqual([]);
    expect(result.doc).toBe(d);
  });
});

// ── カスタムブロック（mcpApp）の HTML・静止画 ──

import { collectMcpAppFileRefs, rewriteMcpAppFileIds } from "./auto-blob";
import { HTML_BLOCK_MAX_BYTES } from "../custom-blocks/html-block";

const mcp = (props: Record<string, unknown>, children: any[] = []) => ({ id: "m", type: "mcpApp", props, children });

describe("collectMcpAppFileRefs", () => {
  it("source=html の htmlFileId と snapshotFileId を拾い、同じものは dedup する", () => {
    const d = doc([
      mcp({ source: "html", htmlFileId: "H1", snapshotFileId: "" }),
      mcp({ source: "html", htmlFileId: "H1" }),
      mcp({ server: "viz", tool: "plot", snapshotFileId: "S1" }),
    ]);
    expect(collectMcpAppFileRefs(d)).toEqual([
      { prop: "htmlFileId", fileId: "H1" },
      { prop: "snapshotFileId", fileId: "S1" },
    ]);
  });

  it("入れ子（columns・step の children）も拾う", () => {
    const d = doc([
      { id: "c", type: "column", props: {}, children: [mcp({ source: "html", htmlFileId: "H2" }, [mcp({ snapshotFileId: "S2" })])] },
    ]);
    expect(collectMcpAppFileRefs(d).map((r) => r.fileId).sort()).toEqual(["H2", "S2"]);
  });

  it("source が html でないブロックの htmlFileId・既に shared-blob: のもの・空は拾わない", () => {
    const d = doc([
      mcp({ source: "mcp", htmlFileId: "X" }),
      mcp({ source: "html", htmlFileId: "shared-blob:sha256:aaa", snapshotFileId: "shared-blob:sha256:bbb" }),
      mcp({ source: "html", htmlFileId: "" }),
    ]);
    expect(collectMcpAppFileRefs(d)).toEqual([]);
  });
});

describe("autoUploadMediaBlobs（mcpApp）", () => {
  const fakeBlob = (): BlobStorageProvider => ({
    kind: "fake",
    put: async (bytes) => ({ provider: "fake", uri: `fake://h-${bytes[0]}`, hash: `sha256:h-${bytes[0]}`, size: bytes.length }) satisfies BlobRef,
    get: async () => new Uint8Array(),
    url: async () => "",
    verifyHash: async () => true,
  });

  it("htmlFileId・snapshotFileId を blob にして共有の写しだけ書き換える（元の doc は変えない）", async () => {
    const d = doc([mcp({ source: "html", htmlFileId: "H", htmlSha256: "abc", snapshotFileId: "S", tool: "秤量" })]);
    const bytes: Record<string, Uint8Array> = { H: new Uint8Array([1]), S: new Uint8Array([2]) };
    const r = await autoUploadMediaBlobs(d, { extractFileId: fakeExtract, fetchBytes: async (id) => bytes[id], blobProvider: fakeBlob() });
    const p = r.doc.pages[0].blocks[0].props;
    expect(p.htmlFileId).toBe("shared-blob:sha256:h-1");
    expect(p.snapshotFileId).toBe("shared-blob:sha256:h-2");
    expect(p.htmlSha256).toBe("abc");
    expect(r.blobs.map((b) => b.hash).sort()).toEqual(["sha256:h-1", "sha256:h-2"]);
    // 元の doc は変わらない
    expect(d.pages[0].blocks[0].props.htmlFileId).toBe("H");
    expect(d.pages[0].blocks[0].props.snapshotFileId).toBe("S");
  });

  it("上限を超える HTML は blob にせず参照をそのまま残す（静止画は上限なし）", async () => {
    const d = doc([mcp({ source: "html", htmlFileId: "BIG" })]);
    const big = new Uint8Array(HTML_BLOCK_MAX_BYTES + 1);
    big[0] = 9;
    let puts = 0;
    const blobProvider = { ...fakeBlob(), put: async (b: Uint8Array) => { puts++; return { provider: "fake", uri: "u", hash: "sha256:x", size: b.length } as BlobRef; } };
    const r = await autoUploadMediaBlobs(d, { extractFileId: fakeExtract, fetchBytes: async () => big, blobProvider });
    expect(puts).toBe(0);
    expect(r.doc.pages[0].blocks[0].props.htmlFileId).toBe("BIG");
    expect(r.blobs).toEqual([]);
  });

  it("素材が読めないときは、その参照をそのまま残し、ほかは blob にして共有は失敗させない", async () => {
    const d = doc([mcp({ source: "html", htmlFileId: "GONE" }), mcp({ source: "html", htmlFileId: "OK" })]);
    const r = await autoUploadMediaBlobs(d, {
      extractFileId: fakeExtract,
      fetchBytes: async (id) => {
        if (id === "GONE") throw new Error("not found");
        return new Uint8Array([7]);
      },
      blobProvider: fakeBlob(),
    });
    expect(r.doc.pages[0].blocks[0].props.htmlFileId).toBe("GONE");
    expect(r.doc.pages[0].blocks[1].props.htmlFileId).toBe("shared-blob:sha256:h-7");
  });

  it("画像と mcpApp が同じ doc にあっても両方 blob になる", async () => {
    const d = doc([{ id: "i", type: "image", props: { url: "file-media://A" } }, mcp({ source: "html", htmlFileId: "H" })]);
    const r = await autoUploadMediaBlobs(d, {
      extractFileId: fakeExtract,
      fetchBytes: async (id) => new Uint8Array([id === "A" ? 1 : 2]),
      blobProvider: fakeBlob(),
    });
    expect(r.doc.pages[0].blocks[0].props.url).toBe("shared-blob:sha256:h-1");
    expect(r.doc.pages[0].blocks[1].props.htmlFileId).toBe("shared-blob:sha256:h-2");
  });
});

describe("autoUploadMediaBlobs（put が失敗）", () => {
  const failing: BlobStorageProvider = {
    kind: "fake",
    put: async () => {
      throw new Error("read-only");
    },
    get: async () => new Uint8Array(),
    url: async () => "",
    verifyHash: async () => true,
  };

  it("mcpApp だけなら、その参照を残して共有を続ける", async () => {
    const d = doc([mcp({ source: "html", htmlFileId: "H" })]);
    const r = await autoUploadMediaBlobs(d, { extractFileId: fakeExtract, fetchBytes: async () => new Uint8Array([1]), blobProvider: failing });
    expect(r.doc.pages[0].blocks[0].props.htmlFileId).toBe("H");
    expect(r.blobs).toEqual([]);
  });

  it("画像の put 失敗は従来どおりエラー", async () => {
    const d = doc([{ id: "i", type: "image", props: { url: "file-media://A" } }]);
    await expect(
      autoUploadMediaBlobs(d, { extractFileId: fakeExtract, fetchBytes: async () => new Uint8Array([1]), blobProvider: failing }),
    ).rejects.toThrow("read-only");
  });
});

describe("rewriteMcpAppFileIds", () => {
  it("mapping が空なら同一参照", () => {
    const d = doc([mcp({ source: "html", htmlFileId: "H" })]);
    expect(rewriteMcpAppFileIds(d, new Map())).toBe(d);
  });
});

describe("autoUploadMediaBlobs（Python ブロックの結果の図）", () => {
  const pyOut = (...ids: string[]) => JSON.stringify({ v: 1, ranAt: "2026-12-11T00:00:00.000Z", codeSha256: "a".repeat(64), runtime: "pyodide 314.0.8", packages: [], stdout: "", stderr: "", repr: "", error: "", images: ids.map((fileId) => ({ fileId, width: 10, height: 10 })) });
  const py = (output: string) => ({ id: "py", type: "python", props: { code: "x", output }, children: [] });
  const fakeBlob = (): BlobStorageProvider => ({
    kind: "fake",
    put: async (bytes) => ({ provider: "fake", uri: `fake://h-${bytes[0]}`, hash: `sha256:h-${bytes[0]}`, size: bytes.length }) satisfies BlobRef,
    get: async () => new Uint8Array(),
    url: async () => "",
    verifyHash: async () => true,
  });

  it("output が指す図を blob にして、共有の写しの output の fileId だけを shared-blob: に書き換える（元の doc は変えない）", async () => {
    const d = doc([py(pyOut("F1", "F2"))]);
    const bytes: Record<string, Uint8Array> = { F1: new Uint8Array([1]), F2: new Uint8Array([2]) };
    const r = await autoUploadMediaBlobs(d, { extractFileId: fakeExtract, fetchBytes: async (id) => bytes[id], blobProvider: fakeBlob() });
    const out = JSON.parse(r.doc.pages[0].blocks[0].props.output);
    expect(out.images.map((i: any) => i.fileId)).toEqual(["shared-blob:sha256:h-1", "shared-blob:sha256:h-2"]);
    expect(out.stdout).toBe("");
    expect(r.blobs.map((b) => b.hash).sort()).toEqual(["sha256:h-1", "sha256:h-2"]);
    expect(JSON.parse(d.pages[0].blocks[0].props.output).images[0].fileId).toBe("F1");
  });

  it("読めない図はその参照を残す。壊れた output・図の無い output は触らない（blob も作らない）", async () => {
    const d = doc([py(pyOut("GONE", "OK")), py("{"), py(pyOut())]);
    const r = await autoUploadMediaBlobs(d, {
      extractFileId: fakeExtract,
      fetchBytes: async (id) => {
        if (id === "GONE") throw new Error("x");
        return new Uint8Array([5]);
      },
      blobProvider: fakeBlob(),
    });
    expect(JSON.parse(r.doc.pages[0].blocks[0].props.output).images.map((i: any) => i.fileId)).toEqual(["GONE", "shared-blob:sha256:h-5"]);
    expect(r.doc.pages[0].blocks[1].props.output).toBe("{");
    expect(r.doc.pages[0].blocks[2].props.output).toBe(d.pages[0].blocks[2].props.output);
    expect(r.blobs).toHaveLength(1);
  });
});
