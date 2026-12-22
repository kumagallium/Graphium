// 素材のゴミ箱（索引の印）の純関数のテスト。
//
// 対象の不変条件:
// - ゴミ箱に入れると deletedAt と archivedAt の両方が付き、索引のエントリと中身は残る
// - 復元すると元の形に戻る。元からアーカイブ済みだったものはアーカイブに戻る
// - 完全削除だけがエントリを消す
// - 同じ中身・同じ URL を入れ直したときに、ゴミ箱の素材に吸われない

import { describe, it, expect } from "vitest";
import {
  archiveMediaEntry,
  hasExtractedImages,
  isTrashedMedia,
  removeMediaEntry,
  restoreTrashedMediaEntry,
  trashMediaEntry,
  type MediaIndex,
  type MediaIndexEntry,
} from "./media-index";
import { findSameAsset } from "./dedupe";
import { addLinkedEntry } from "../linked-files/linked-entry";

const entry: MediaIndexEntry = {
  fileId: "p",
  name: "paper.pdf",
  type: "pdf",
  mimeType: "application/pdf",
  url: "local-media://p",
  thumbnailUrl: "",
  uploadedAt: "2026-10-30T00:00:00.000Z",
  usedIn: [],
  contentHash: "hash-p",
  ocrText: "本文",
};
const base: MediaIndex = { version: 16, updatedAt: "2026-10-30T00:00:00.000Z", media: [entry] };

describe("素材のゴミ箱", () => {
  it("ゴミ箱に入れて復元すると元に戻る", () => {
    const trashed = trashMediaEntry(base, "p");
    const t = trashed.media[0];
    expect(isTrashedMedia(t)).toBe(true);
    expect(t.archivedAt).toBe(t.deletedAt);
    expect(t.ocrText).toBe("本文");
    expect(restoreTrashedMediaEntry(trashed, "p").media[0]).toEqual(entry);
  });

  it("アーカイブ済みを消して復元すると、アーカイブに戻る", () => {
    const archived: MediaIndex = { ...base, media: [{ ...entry, archivedAt: "2026-11-01T00:00:00.000Z" }] };
    const trashed = trashMediaEntry(archived, "p");
    expect(trashed.media[0].archivedAt).toBe("2026-11-01T00:00:00.000Z");
    expect(restoreTrashedMediaEntry(trashed, "p").media[0]).toEqual(archived.media[0]);
  });

  it("完全削除はエントリを消す", () => {
    expect(removeMediaEntry(trashMediaEntry(base, "p"), "p").media).toEqual([]);
  });

  it("古い版が復元して deletedAt だけ残ったものは、ゴミ箱でなく、アーカイブし直しても戻らない", () => {
    const stale: MediaIndex = { ...base, media: [{ ...entry, deletedAt: "2026-11-01T00:00:00.000Z" }] };
    expect(isTrashedMedia(stale.media[0])).toBe(false);
    expect(isTrashedMedia(archiveMediaEntry(stale, "p").media[0])).toBe(false);
  });

  it("同じ中身の取り込み直しは、ゴミ箱の素材に合流しない", () => {
    expect(findSameAsset(trashMediaEntry(base, "p"), "hash-p")).toBeUndefined();
  });

  it("同じ URL をリンクし直すと、ゴミ箱から戻る", () => {
    const link: MediaIndexEntry = { ...entry, fileId: "u", type: "url", url: "graphium-place://x/a.csv" };
    const trashed = trashMediaEntry({ ...base, media: [link] }, "u");
    const result = addLinkedEntry(trashed, { ...link, fileId: "u2" });
    expect(result.added).toBe(true);
    expect(result.entry.fileId).toBe("u");
    expect(isTrashedMedia(result.index.media[0])).toBe(false);
    expect(result.index.media).toHaveLength(1);
  });

  it("ゴミ箱の抽出画像は「抽出済み」に数えない", () => {
    const image: MediaIndexEntry = { ...entry, fileId: "i", type: "image", derivedFromAssets: ["p"] };
    const index: MediaIndex = { ...base, media: [entry, image] };
    expect(hasExtractedImages(entry, index)).toBe(true);
    expect(hasExtractedImages(entry, trashMediaEntry(index, "i"))).toBe(false);
  });
});
