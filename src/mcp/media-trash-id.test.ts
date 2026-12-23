// ゴミ箱の素材は、id をファイル名の形や大文字小文字違いで呼んでも返さない（実体探しはその形でも開ける）
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resetMediaIndexCache } from "./sources";
import { getMediaFile } from "./media-tools";
import { resolveFullSourceText } from "./source-text";
import { vaultMaterialImageResolver } from "./material-image-blocks";

describe("ゴミ箱の素材の id の表記違い", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "graphium-mcp-trash-id-"));
    for (const d of ["notes", "appdata", "media"]) mkdirSync(join(root, d), { recursive: true });
    const at = "2026-02-01T00:00:00.000Z";
    const entry = { url: "", thumbnailUrl: "", uploadedAt: at, usedIn: [], deletedAt: at, archivedAt: at };
    writeFileSync(
      join(root, "appdata", "media-index.json"),
      JSON.stringify({
        version: 1,
        media: [
          { ...entry, fileId: "p1", name: "secret.pdf", type: "pdf", mimeType: "application/pdf" },
          { ...entry, fileId: "img1", name: "secret.png", type: "image", mimeType: "image/png" },
        ],
      }),
    );
    writeFileSync(join(root, "media", "p1.pdf"), "secret");
    writeFileSync(join(root, "media", "img1.png"), "secret");
    resetMediaIndexCache();
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    resetMediaIndexCache();
  });

  it("get_media_file", async () => {
    for (const id of ["p1", "p1.pdf", "P1", "P1.PDF"]) {
      await expect(getMediaFile({ id, inline: true }, root), id).rejects.toThrow("素材が見つかりません");
    }
  });

  it("資料の全文", async () => {
    for (const id of ["pdf:p1", "pdf:p1.pdf", "pdf:P1"]) {
      const got = await resolveFullSourceText(id, root);
      expect(got.ok, id).toBe(false);
      expect(!got.ok && got.message, id).toMatch(/^UNKNOWN_SOURCE/);
    }
  });

  it("素材の画像ブロック", () => {
    const resolve = vaultMaterialImageResolver(root);
    for (const id of ["img1", "IMG1"]) {
      expect(() => resolve(id, "test"), id).toThrow();
    }
  });
});
