// materialize-blobs のユニットテスト（Tauri 非依存）。

import { describe, it, expect } from "vitest";
import {
  collectSharedBlobHashes,
  rewriteSharedBlobUrls,
  sniffMimeType,
  extensionForMime,
  materializeSharedBlobs,
  clearMcpAppHtmlTables,
} from "./materialize-blobs";
import type { GraphiumDocument } from "../../lib/document-types";
import type { BlobRef } from "../../lib/storage/shared";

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

describe("collectSharedBlobHashes", () => {
  it("media block の shared-blob: hash を dedup して返す", () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "shared-blob:sha256:aaa" } },
      { id: "b2", type: "image", props: { url: "shared-blob:sha256:aaa" } }, // 重複
      { id: "b3", type: "video", props: { url: "shared-blob:sha256:bbb" } },
      { id: "b4", type: "image", props: { url: "file-media://local" } }, // 非対象
      { id: "b5", type: "paragraph", content: [] },
    ]);
    expect(collectSharedBlobHashes(d).sort()).toEqual(["sha256:aaa", "sha256:bbb"]);
  });

  it("子ブロックも再帰的に拾う", () => {
    const d = doc([
      {
        id: "b1",
        type: "paragraph",
        content: [],
        children: [
          { id: "b2", type: "image", props: { url: "shared-blob:sha256:nested" } },
        ],
      },
    ]);
    expect(collectSharedBlobHashes(d)).toEqual(["sha256:nested"]);
  });
});

describe("rewriteSharedBlobUrls", () => {
  it("hash → 新 url で置換、他は無変更、元 doc は immutable", () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "shared-blob:sha256:x", caption: "c" } },
      { id: "b2", type: "image", props: { url: "https://ext/img.png" } },
    ]);
    const map = new Map([["sha256:x", "file-media://new-id"]]);
    const out = rewriteSharedBlobUrls(d, map);
    expect(out.pages[0].blocks[0].props.url).toBe("file-media://new-id");
    expect(out.pages[0].blocks[0].props.caption).toBe("c");
    expect(out.pages[0].blocks[1].props.url).toBe("https://ext/img.png");
    expect(d.pages[0].blocks[0].props.url).toBe("shared-blob:sha256:x");
  });

  it("mapping が空なら同一参照", () => {
    const d = doc([{ id: "b1", type: "image", props: { url: "shared-blob:sha256:y" } }]);
    expect(rewriteSharedBlobUrls(d, new Map())).toBe(d);
  });
});

describe("sniffMimeType", () => {
  const cases: [string, number[]][] = [
    ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ["image/jpeg", [0xff, 0xd8, 0xff, 0xe0]],
    ["image/gif", [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
    ["application/pdf", [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]],
    ["image/webp", [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]],
    ["video/mp4", [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0]],
    ["audio/mpeg", [0x49, 0x44, 0x33, 0x04]],
  ];
  for (const [expected, magic] of cases) {
    it(`${expected} を識別する`, () => {
      expect(sniffMimeType(new Uint8Array(magic))).toBe(expected);
    });
  }
  it("不明バイトは application/octet-stream", () => {
    expect(sniffMimeType(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBe(
      "application/octet-stream",
    );
  });
});

describe("extensionForMime", () => {
  it("既知 MIME に対応する拡張子", () => {
    expect(extensionForMime("image/png")).toBe("png");
    expect(extensionForMime("application/pdf")).toBe("pdf");
    expect(extensionForMime("audio/mpeg")).toBe("mp3");
  });
  it("不明 MIME は bin", () => {
    expect(extensionForMime("application/x-foo")).toBe("bin");
  });
});

describe("materializeSharedBlobs", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

  function makeBlobRef(hash: string, filename?: string): BlobRef {
    return { provider: "local-folder", uri: `local-folder://${hash}`, hash, size: 8, filename };
  }

  it("各 hash について bytes 取得 → uploadMedia → mapping 構築 → doc を rewrite", async () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "shared-blob:sha256:a" } },
      { id: "b2", type: "image", props: { url: "shared-blob:sha256:a" } },
      { id: "b3", type: "pdf", props: { url: "shared-blob:sha256:b" } },
    ]);
    const blobs = [makeBlobRef("sha256:a", "orig.png"), makeBlobRef("sha256:b")];
    const fetched: string[] = [];
    const uploaded: { name: string; type: string }[] = [];
    let counter = 0;
    const result = await materializeSharedBlobs(d, {
      blobs,
      fetchBytes: async (ref) => {
        fetched.push(ref.hash);
        return ref.hash === "sha256:a" ? PNG : PDF;
      },
      uploadMedia: async (file) => {
        uploaded.push({ name: file.name, type: file.type });
        return { url: `file-media://new-${++counter}` };
      },
    });
    expect(fetched.sort()).toEqual(["sha256:a", "sha256:b"]);
    expect(uploaded[0]).toEqual({ name: "orig.png", type: "image/png" });
    expect(uploaded[1].type).toBe("application/pdf");
    expect(uploaded[1].name).toMatch(/\.pdf$/);
    // 同一 hash は 1 回しか upload しない（dedup 済）
    expect(uploaded).toHaveLength(2);
    expect(result.doc.pages[0].blocks[0].props.url).toBe("file-media://new-1");
    expect(result.doc.pages[0].blocks[1].props.url).toBe("file-media://new-1");
    expect(result.doc.pages[0].blocks[2].props.url).toBe("file-media://new-2");
    expect(result.missing).toEqual([]);
  });

  it("対応 BlobRef が無い hash は missing に積み、doc 内の url は shared-blob: のまま残す", async () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "shared-blob:sha256:exists" } },
      { id: "b2", type: "image", props: { url: "shared-blob:sha256:gone" } },
    ]);
    const blobs = [makeBlobRef("sha256:exists")];
    const result = await materializeSharedBlobs(d, {
      blobs,
      fetchBytes: async () => PNG,
      uploadMedia: async () => ({ url: "file-media://restored" }),
    });
    expect(result.missing).toEqual(["sha256:gone"]);
    expect(result.doc.pages[0].blocks[0].props.url).toBe("file-media://restored");
    expect(result.doc.pages[0].blocks[1].props.url).toBe("shared-blob:sha256:gone");
  });

  it("fetchBytes が失敗した hash も missing に積む", async () => {
    const d = doc([
      { id: "b1", type: "image", props: { url: "shared-blob:sha256:bad" } },
    ]);
    const result = await materializeSharedBlobs(d, {
      blobs: [makeBlobRef("sha256:bad")],
      fetchBytes: async () => {
        throw new Error("disk read fail");
      },
      uploadMedia: async () => ({ url: "x" }),
    });
    expect(result.missing).toEqual(["sha256:bad"]);
  });

  it("shared-blob: が無いノートは何もせず同一参照", async () => {
    const d = doc([{ id: "b1", type: "paragraph", content: [] }]);
    const result = await materializeSharedBlobs(d, {
      blobs: [],
      fetchBytes: async () => PNG,
      uploadMedia: async () => ({ url: "x" }),
    });
    expect(result.doc).toBe(d);
    expect(result.mapping.size).toBe(0);
    expect(result.missing).toEqual([]);
  });
});

// ── カスタムブロック（mcpApp）の取り込み ──

import { collectMcpAppSharedRefs, rewriteMcpAppSharedRefs } from "./materialize-blobs";

describe("collectMcpAppSharedRefs / rewriteMcpAppSharedRefs", () => {
  const mcp = (props: Record<string, unknown>, children: any[] = []) => ({ id: "m", type: "mcpApp", props, children });

  it("shared-blob: の htmlFileId・snapshotFileId を集める（入れ子も・手元の fileId は対象外）", () => {
    const d = doc([
      mcp({ source: "html", htmlFileId: "shared-blob:sha256:h1", snapshotFileId: "local-1", tool: "秤量" }),
      { id: "c", type: "column", props: {}, children: [mcp({ snapshotFileId: "shared-blob:sha256:s1" })] },
    ]);
    expect(collectMcpAppSharedRefs(d)).toEqual([
      { prop: "htmlFileId", hash: "sha256:h1", name: "秤量" },
      { prop: "snapshotFileId", hash: "sha256:s1", name: "" },
    ]);
  });

  it("書き換えは写しだけ変わり、元の doc は変わらない", () => {
    const d = doc([mcp({ source: "html", htmlFileId: "shared-blob:sha256:h1" })]);
    const out = rewriteMcpAppSharedRefs(d, new Map([["htmlFileId|sha256:h1", "F-new"]]));
    expect(out.pages[0].blocks[0].props.htmlFileId).toBe("F-new");
    expect(d.pages[0].blocks[0].props.htmlFileId).toBe("shared-blob:sha256:h1");
  });
});

describe("materializeSharedBlobs（mcpApp）", () => {
  const HTML_BYTES = new TextEncoder().encode("<html></html>");
  const ref = (hash: string, filename?: string): BlobRef => ({ provider: "local-folder", uri: `local-folder://${hash}`, hash, size: 8, filename });
  const block = (props: Record<string, unknown>) => ({ id: "m", type: "mcpApp", props, children: [] });
  const extractFileId = (url: string) => url.replace("file-media://", "");

  it("HTML を .html の素材として保存し直し、htmlFileId を手元の fileId にする（htmlSha256 はそのまま）", async () => {
    const d = doc([block({ source: "html", htmlFileId: "shared-blob:sha256:h1", htmlSha256: "abc", tool: "秤量/表" })]);
    const uploaded: { name: string; type: string }[] = [];
    const r = await materializeSharedBlobs(d, {
      blobs: [ref("sha256:h1", "orig-file-id")],
      fetchBytes: async () => HTML_BYTES,
      uploadMedia: async (file) => {
        uploaded.push({ name: file.name, type: file.type });
        return { url: "file-media://NEW-HTML" };
      },
      extractFileId,
    });
    expect(uploaded).toEqual([{ name: "秤量_表.html", type: "text/html" }]);
    const p = r.doc.pages[0].blocks[0].props;
    expect(p.htmlFileId).toBe("NEW-HTML");
    expect(p.htmlSha256).toBe("abc");
    expect(r.missing).toEqual([]);
    expect(d.pages[0].blocks[0].props.htmlFileId).toBe("shared-blob:sha256:h1");
  });

  it("申告された種類が文書・スクリプトなら、動かない種類にして登録する", async () => {
    const d = doc([{ id: "f", type: "file", props: { url: "shared-blob:sha256:w" } }]);
    let type = "";
    await materializeSharedBlobs(d, {
      blobs: [{ ...ref("sha256:w", "a.bin"), mime: "text/html" } as BlobRef],
      fetchBytes: async () => HTML_BYTES,
      uploadMedia: async (file) => {
        type = file.type;
        return { url: "file-media://x" };
      },
      extractFileId,
    });
    expect(type).toBe("text/plain");
  });

  it("静止画は画像として保存し、snapshotFileId を手元の fileId にする", async () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const d = doc([block({ server: "viz", snapshotFileId: "shared-blob:sha256:s1" })]);
    let type = "";
    const r = await materializeSharedBlobs(d, {
      blobs: [ref("sha256:s1")],
      fetchBytes: async () => PNG,
      uploadMedia: async (file) => {
        type = file.type;
        return { url: "file-media://NEW-IMG" };
      },
      extractFileId,
    });
    expect(type).toBe("image/png");
    expect(r.doc.pages[0].blocks[0].props.snapshotFileId).toBe("NEW-IMG");
  });

  it("BlobRef が無い・読めない・上限超えの HTML は missing に積み、shared-blob: のまま残す", async () => {
    const d = doc([
      block({ source: "html", htmlFileId: "shared-blob:sha256:none" }),
      block({ source: "html", htmlFileId: "shared-blob:sha256:bad" }),
      block({ source: "html", htmlFileId: "shared-blob:sha256:big" }),
    ]);
    const r = await materializeSharedBlobs(d, {
      blobs: [ref("sha256:bad"), ref("sha256:big")],
      fetchBytes: async (b) => {
        if (b.hash === "sha256:bad") throw new Error("io");
        return new Uint8Array(512 * 1024 + 1);
      },
      uploadMedia: async () => ({ url: "file-media://X" }),
      extractFileId,
    });
    expect(r.missing.sort()).toEqual(["sha256:bad", "sha256:big", "sha256:none"]);
    for (const b of r.doc.pages[0].blocks) expect(String(b.props.htmlFileId)).toMatch(/^shared-blob:/);
  });
});

describe("clearMcpAppHtmlTables（フォークで表の選びを外す）", () => {
  it("mcpApp の htmlTables を空にする（入れ子の中も）。ほかの props は変えない", () => {
    const sel = JSON.stringify([{ blockId: "t1" }]);
    const d = doc([
      { id: "b1", type: "mcpApp", props: { source: "html", htmlFileId: "f1", htmlTables: sel } },
      { id: "b2", type: "paragraph", props: {}, children: [{ id: "b3", type: "mcpApp", props: { htmlTables: sel, tool: "x" } }] },
    ]);
    const out = clearMcpAppHtmlTables(d);
    expect(out.pages[0].blocks[0].props).toEqual({ source: "html", htmlFileId: "f1", htmlTables: "" });
    expect(out.pages[0].blocks[1].children[0].props).toEqual({ htmlTables: "", tool: "x" });
    // 元の doc は変えない
    expect(d.pages[0].blocks[0].props.htmlTables).toBe(sel);
  });

  it("選びが無ければ同じ doc を返す", () => {
    const d = doc([{ id: "b1", type: "mcpApp", props: { htmlTables: "" } }]);
    expect(clearMcpAppHtmlTables(d)).toBe(d);
  });

  it("materializeSharedBlobs（共有の素材が無い doc でも）を通すと外れる", async () => {
    const d = doc([{ id: "b1", type: "mcpApp", props: { source: "html", htmlFileId: "f1", htmlTables: '[{"blockId":"t1"}]' } }]);
    const r = await materializeSharedBlobs(d, { blobs: [], fetchBytes: async () => new Uint8Array(), uploadMedia: async () => ({ url: "" }) });
    expect(r.doc.pages[0].blocks[0].props.htmlTables).toBe("");
  });
});

describe("materializeSharedBlobs（Python ブロックの結果の図）", () => {
  const pyOut = (...ids: string[]) => JSON.stringify({ v: 1, ranAt: "2026-12-11T00:00:00.000Z", codeSha256: "a".repeat(64), runtime: "pyodide 314.0.8", packages: [], stdout: "", stderr: "", repr: "", error: "", images: ids.map((fileId) => ({ fileId, width: 10, height: 10 })) });
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ref = (hash: string): BlobRef => ({ provider: "local-folder", uri: `local-folder://${hash}`, hash, size: 8 });
  const py = (output: string) => ({ id: "py", type: "python", props: { code: "x", output }, children: [] });

  it("shared-blob: の図を画像の素材として保存し直し、output の fileId を手元の fileId にする。受け手に図が出る", async () => {
    const d = doc([py(pyOut("shared-blob:sha256:p1"))]);
    const refs = collectMcpAppSharedRefs(d);
    expect(refs).toMatchObject([{ prop: "pythonImage", hash: "sha256:p1" }]);
    let type = "";
    const r = await materializeSharedBlobs(d, {
      blobs: [ref("sha256:p1")],
      fetchBytes: async () => PNG,
      uploadMedia: async (file) => {
        type = file.type;
        return { url: "file-media://NEW-FIG" };
      },
      extractFileId: (url: string) => url.replace("file-media://", ""),
    });
    expect(type).toBe("image/png");
    expect(JSON.parse(r.doc.pages[0].blocks[0].props.output).images[0].fileId).toBe("NEW-FIG");
    expect(r.missing).toEqual([]);
  });

  it("BlobRef が無ければ missing に積み、shared-blob: のまま残す", async () => {
    const d = doc([py(pyOut("shared-blob:sha256:none"))]);
    const r = await materializeSharedBlobs(d, { blobs: [], fetchBytes: async () => PNG, uploadMedia: async () => ({ url: "x" }), extractFileId: () => "x" });
    expect(r.missing).toEqual(["sha256:none"]);
    expect(JSON.parse(r.doc.pages[0].blocks[0].props.output).images[0].fileId).toBe("shared-blob:sha256:none");
  });
});
