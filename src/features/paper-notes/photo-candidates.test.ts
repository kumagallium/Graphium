// 「素材の写真から選ぶ」に出す画像の絞り込み
import { describe, it, expect } from "vitest";
import { isPaperPhotoCandidate } from "./photo-candidates";

const m = (over: Partial<{ type: "image" | "pdf"; mimeType: string; name: string; archivedAt: string }>) => ({
  type: "image" as const,
  mimeType: "image/jpeg",
  name: "IMG_2041.jpg",
  ...over,
});

describe("isPaperPhotoCandidate", () => {
  it("写真の形式（JPEG・PNG・HEIC・WebP）は出す", () => {
    expect(isPaperPhotoCandidate(m({}))).toBe(true);
    expect(isPaperPhotoCandidate(m({ mimeType: "image/png", name: "scan.png" }))).toBe(true);
    expect(isPaperPhotoCandidate(m({ mimeType: "image/heic", name: "IMG_1.HEIC" }))).toBe(true);
    expect(isPaperPhotoCandidate(m({ mimeType: "image/webp", name: "a.webp" }))).toBe(true);
  });

  it("SVG・GIF・アイコンは出さない（種類でも拡張子でも見る）", () => {
    expect(isPaperPhotoCandidate(m({ mimeType: "image/svg+xml", name: "caffeine-chempane.svg" }))).toBe(false);
    expect(isPaperPhotoCandidate(m({ mimeType: "", name: "caffeine-chempane.svg" }))).toBe(false);
    expect(isPaperPhotoCandidate(m({ mimeType: "application/octet-stream", name: "logo.SVG" }))).toBe(false);
    expect(isPaperPhotoCandidate(m({ mimeType: "image/gif", name: "anim.gif" }))).toBe(false);
    expect(isPaperPhotoCandidate(m({ mimeType: "image/x-icon", name: "favicon.ico" }))).toBe(false);
  });

  it("画像でない素材と、アーカイブした素材は出さない", () => {
    expect(isPaperPhotoCandidate(m({ type: "pdf", mimeType: "application/pdf", name: "a.pdf" }))).toBe(false);
    expect(isPaperPhotoCandidate(m({ archivedAt: "2026-12-01T00:00:00Z" }))).toBe(false);
  });
});
