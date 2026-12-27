import { describe, expect, it } from "vitest";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { appendableVersion, listBooklets } from "./booklet-list";

const pdf = (fileId: string, day: number, extra: Partial<MediaIndexEntry> = {}): MediaIndexEntry => ({
  fileId, name: `${fileId}.pdf`, type: "pdf", mimeType: "application/pdf", url: fileId, thumbnailUrl: "",
  uploadedAt: `2026-12-${String(day).padStart(2, "0")}T00:00:00.000Z`, usedIn: [], booklet: { pages: 2 }, ...extra,
});

describe("booklet-list", () => {
  it("最新の版だけを新しい順に出し、冊子でない PDF は出さない", () => {
    const media = [pdf("a1", 1), pdf("a2", 3, { revisionOf: "a1" }), pdf("b", 2), pdf("paper", 9, { booklet: undefined })];
    expect(listBooklets(media).map((m) => m.fileId)).toEqual(["a2", "b"]);
    expect(appendableVersion(media, media[0])?.fileId).toBe("a2");
  });
  it("アーカイブした版には足さず、1 つ前の版に戻る", () => {
    const media = [pdf("a1", 1), pdf("a2", 3, { revisionOf: "a1", archivedAt: "x" })];
    expect(listBooklets(media).map((m) => m.fileId)).toEqual(["a1"]);
  });
  it("最新の版が外のアプリで直されていたら、足す先に出さない", () => {
    const media = [pdf("a1", 1), pdf("a2", 3, { revisionOf: "a1", booklet: undefined })];
    expect(listBooklets(media)).toEqual([]);
    expect(appendableVersion(media, media[0])).toBeNull();
  });
});
