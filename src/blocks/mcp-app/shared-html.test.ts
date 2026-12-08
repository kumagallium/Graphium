// 共有ノートのカスタムブロックの HTML 読み込み（shared-blob:<hash>）

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../features/asset-browser/media-index", () => ({ getLatestMediaIndex: () => null }));
vi.mock("../../lib/storage/registry", () => ({ getActiveProvider: () => ({}) }));

import { computeBlobHash } from "../../lib/storage/shared/hash";
import { HTML_BLOCK_MAX_BYTES } from "../../features/custom-blocks/html-block";
import {
  getSharedBlobUrl,
  registerSharedBlobUrl,
  sharedBlobHashOf,
  unregisterSharedBlobUrl,
} from "../../lib/storage/shared/blob-view-registry";
import { loadHtmlMaterial } from "./html-source";
import { loadSharedHtml } from "./shared-html";

const HTML = "<html><title>秤量表</title></html>";

/** url → 中身 の fetch の代わり */
function stubFetch(map: Record<string, Uint8Array>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const bytes = map[url];
      if (!bytes) return { ok: false, status: 404 };
      return { ok: true, status: 200, blob: async () => new Blob([bytes as BlobPart]) };
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  const h = "sha256:" + "0".repeat(64);
  unregisterSharedBlobUrl(h, "blob:x");
});

describe("blob-view-registry", () => {
  it("hash の形が正しい shared-blob: だけ hash を取り出す", () => {
    const h = "sha256:" + "a".repeat(64);
    expect(sharedBlobHashOf(`shared-blob:${h}`)).toBe(h);
    expect(sharedBlobHashOf("shared-blob:sha256:zz")).toBeNull();
    expect(sharedBlobHashOf("file-media://a")).toBeNull();
  });

  it("同じ hash を 2 画面が登録しても、どちらを先に閉じても残りは読める。両方閉じたら消える", () => {
    const h = "sha256:" + "b".repeat(64);
    registerSharedBlobUrl(h, "blob:1");
    registerSharedBlobUrl(h, "blob:2");
    unregisterSharedBlobUrl(h, "blob:2"); // 後に登録した側を先に閉じる
    expect(getSharedBlobUrl(h)).toBe("blob:1");
    unregisterSharedBlobUrl(h, "blob:1");
    expect(getSharedBlobUrl(h)).toBeNull();
  });
});

describe("loadHtmlMaterial（shared-blob:）", () => {
  it("登録された URL から読み、中身の hash が参照と一致すれば HTML の文字列を返す", async () => {
    const bytes = new TextEncoder().encode(HTML);
    const hash = await computeBlobHash(bytes);
    registerSharedBlobUrl(hash, "blob:ok");
    stubFetch({ "blob:ok": bytes });
    await expect(loadHtmlMaterial(`shared-blob:${hash}`)).resolves.toBe(HTML);
    unregisterSharedBlobUrl(hash, "blob:ok");
  });

  it("中身の hash が参照と違えば読まない（取り違え・すり替えの守り）", async () => {
    const hash = await computeBlobHash(new TextEncoder().encode(HTML));
    registerSharedBlobUrl(hash, "blob:swap");
    stubFetch({ "blob:swap": new TextEncoder().encode("<html>別物</html>") });
    await expect(loadSharedHtml(`shared-blob:${hash}`)).rejects.toThrow("hash mismatch");
    unregisterSharedBlobUrl(hash, "blob:swap");
  });

  it("登録が無い（置き場から読めなかった）ときは例外", async () => {
    const hash = "sha256:" + "c".repeat(64);
    await expect(loadHtmlMaterial(`shared-blob:${hash}`)).rejects.toThrow();
  });

  it("上限を超える大きさは読まない", async () => {
    const big = new Uint8Array(HTML_BLOCK_MAX_BYTES + 1).fill(97);
    const hash = await computeBlobHash(big);
    registerSharedBlobUrl(hash, "blob:big");
    stubFetch({ "blob:big": big });
    await expect(loadSharedHtml(`shared-blob:${hash}`)).rejects.toThrow("too large");
    unregisterSharedBlobUrl(hash, "blob:big");
  });
});
