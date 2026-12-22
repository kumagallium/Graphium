import { describe, it, expect } from "vitest";
import {
  buildClipMemoText,
  clipTitle,
  findClipUrlEntry,
  normalizeClipUrl,
} from "./clip-note";
import type { MediaIndexEntry } from "../asset-browser/media-index";

function urlEntry(fileId: string, url: string, extra: Partial<MediaIndexEntry> = {}): MediaIndexEntry {
  return {
    fileId,
    name: fileId,
    type: "url",
    mimeType: "text/x-uri",
    url,
    thumbnailUrl: "",
    uploadedAt: "2026-11-01T00:00:00Z",
    usedIn: [],
    ...extra,
  };
}

describe("normalizeClipUrl", () => {
  it("# と追跡用クエリを外し、ホストを小文字に、末尾の / を落とす", () => {
    expect(normalizeClipUrl("https://Example.com/a/b/?utm_source=x&id=3&fbclid=y#sec")).toBe("https://example.com/a/b?id=3");
    expect(normalizeClipUrl("https://example.com/")).toBe("https://example.com");
  });

  it("意味のあるクエリは残す（別ページとみなす）", () => {
    expect(normalizeClipUrl("https://example.com/p?id=1")).not.toBe(normalizeClipUrl("https://example.com/p?id=2"));
  });

  it("URL として読めなければそのまま", () => {
    expect(normalizeClipUrl(" not a url ")).toBe("not a url");
  });
});

describe("findClipUrlEntry", () => {
  const index = {
    media: [
      urlEntry("a", "https://example.com/article?utm_medium=mail"),
      urlEntry("b", "https://journal.example/doi-page", { webClip: { noteId: "n1", doi: "10.1000/XYZ" } }),
      { ...urlEntry("c", "https://example.com/pdf"), type: "pdf" as const },
    ],
  };

  it("追跡用クエリ違い・# 違いの URL を同じ素材とみなす", () => {
    expect(findClipUrlEntry(index, { url: "https://example.com/article#intro" })?.fileId).toBe("a");
  });

  it("DOI が同じなら別 URL でも同じ素材（大文字小文字は見ない）", () => {
    expect(findClipUrlEntry(index, { url: "https://mirror.example/x", doi: "10.1000/xyz" })?.fileId).toBe("b");
  });

  it("URL 素材以外とは照合しない", () => {
    expect(findClipUrlEntry(index, { url: "https://example.com/pdf" })).toBeUndefined();
  });
});

describe("メモの本文と題", () => {
  it("既存の出典付きメモの書式（本文\\n\\n— 出典）にする", () => {
    expect(buildClipMemoText({ url: "https://e.com", title: " Page ", text: " sel " })).toBe("sel\n\n— Page");
  });

  it("題が無ければホストで呼ぶ", () => {
    expect(clipTitle({ url: "https://www.example.com/x", title: "  " })).toBe("www.example.com");
  });
});

describe("findClipUrlEntry — リンクした素材", () => {
  it("置き場の URL の素材は Web クリップの当て先にしない", () => {
    const placeUrl = "graphium-place://place-1/docs/a.pdf";
    const index = { media: [urlEntry("l", placeUrl, { webClip: { noteId: "n1", doi: "10.1000/XYZ" } })] };
    expect(findClipUrlEntry(index, { url: placeUrl })).toBeUndefined();
    expect(findClipUrlEntry(index, { url: "https://x.example/", doi: "10.1000/xyz" })).toBeUndefined();
  });
});
