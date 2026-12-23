import { beforeEach, describe, expect, it } from "vitest";
import {
  buildMentionSuggestions,
  detectMentionQuery,
  removeMentionQuery,
  MENTION_MAX,
} from "./chat-mention";
import { emptyTrustFile } from "../source-trust/trust-file-format";
import { __setTrustFileForTest } from "../source-trust/trust-store";

// 印は「読み込み済みで空」にしておく（未読込のあいだは、どれも AI に渡さない扱いになる）
beforeEach(() => {
  __setTrustFileForTest(emptyTrustFile());
});

const note = (id: string, title: string, modifiedAt: string, extra: Record<string, unknown> = {}) =>
  ({ noteId: id, title, modifiedAt, ...extra }) as any;
const asset = (fileId: string, name: string, type: string, uploadedAt: string, extra: Record<string, unknown> = {}) =>
  ({ fileId, name, type, mimeType: "", url: "", thumbnailUrl: "", uploadedAt, usedIn: [], ...extra }) as any;

const noteIndex = (notes: any[]) => ({ version: 1, notes }) as any;
const none = new Set<string>();

describe("buildMentionSuggestions", () => {
  it("素材は pdf・document・data・url だけ。画像・音声・動画は出さない", () => {
    const out = buildMentionSuggestions({
      query: "",
      noteIndex: noteIndex([]),
      mediaIndex: {
        version: 1,
        media: [
          asset("a", "a.pdf", "pdf", "2026-01-01"),
          asset("b", "b.docx", "document", "2026-01-02"),
          asset("c", "c.csv", "data", "2026-01-03"),
          asset("d", "d", "url", "2026-01-04"),
          asset("e", "e.png", "image", "2026-01-05"),
          asset("f", "f.mp3", "audio", "2026-01-06"),
          asset("g", "g.mp4", "video", "2026-01-07"),
        ],
      } as any,
      attachedIds: none,
      hiddenKinds: new Set(),
    });
    expect(out.map((s) => s.id).sort()).toEqual(["a", "b", "c", "d"]);
    expect(out.every((s) => s.source === "asset")).toBe(true);
  });

  it("アーカイブ済みの素材は出さない", () => {
    const out = buildMentionSuggestions({
      query: "",
      noteIndex: noteIndex([]),
      mediaIndex: { version: 1, media: [asset("a", "a.pdf", "pdf", "2026-01-01", { archivedAt: "2026-02-01" })] } as any,
      attachedIds: none,
      hiddenKinds: new Set(),
    });
    expect(out).toEqual([]);
  });

  it("添付済みはノート・素材とも除く。題の部分一致（大文字小文字を問わない）で絞る", () => {
    const out = buildMentionSuggestions({
      query: "PAPER",
      noteIndex: noteIndex([note("n1", "paper memo", "2026-01-01"), note("n2", "paper two", "2026-01-02"), note("n3", "other", "2026-01-03")]),
      mediaIndex: { version: 1, media: [asset("a1", "Paper.pdf", "pdf", "2026-01-04"), asset("a2", "paper2.pdf", "pdf", "2026-01-05")] } as any,
      attachedIds: new Set(["n1", "a2"]),
      hiddenKinds: new Set(),
    });
    expect(out.map((s) => s.id).sort()).toEqual(["a1", "n2"]);
  });

  const mk = (nNotes: number, nAssets: number) =>
    buildMentionSuggestions({
      query: "",
      noteIndex: noteIndex(Array.from({ length: nNotes }, (_, i) => note(`n${i}`, `ノート${i}`, `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`))),
      mediaIndex: {
        version: 1,
        media: Array.from({ length: nAssets }, (_, i) => asset(`a${i}`, `素材${i}`, "pdf", `2026-02-${String(i + 1).padStart(2, "0")}T00:00:00Z`)),
      } as any,
      attachedIds: none,
      hiddenKinds: new Set(),
    }).map((s) => s.id);

  it("合計 8 件。双方が多いときはノート 4・素材 4 で、ノートが先、それぞれ新しい順", () => {
    expect(mk(6, 6)).toEqual(["n5", "n4", "n3", "n2", "a5", "a4", "a3", "a2"]);
    expect(MENTION_MAX).toBe(8);
  });

  it("片方が 4 件に満たなければ、余りをもう片方に回す", () => {
    expect(mk(10, 1)).toEqual(["n9", "n8", "n7", "n6", "n5", "n4", "n3", "a0"]);
    expect(mk(2, 10)).toEqual(["n1", "n0", "a9", "a8", "a7", "a6", "a5", "a4"]);
    expect(mk(0, 3)).toEqual(["a2", "a1", "a0"]);
  });

  it("隠すナレッジの種別は出さない。素材の索引が無ければノートだけ", () => {
    const out = buildMentionSuggestions({
      query: "",
      noteIndex: noteIndex([
        note("k", "知見", "2026-01-01", { source: "ai", wikiKind: "claim" }),
        note("t", "トピック", "2026-01-02", { source: "ai", wikiKind: "topic" }),
      ]),
      attachedIds: none,
      hiddenKinds: new Set(["claim"]),
    });
    expect(out.map((s) => s.id)).toEqual(["t"]);
    expect(out[0].isWiki).toBe(true);
  });

  it("ノートの索引が無ければ何も出さない", () => {
    expect(buildMentionSuggestions({ query: "", noteIndex: null, attachedIds: none, hiddenKinds: new Set() })).toEqual([]);
  });
});

describe("detectMentionQuery / removeMentionQuery", () => {
  it("行頭・空白の後の @ から query を切り出す。単語の途中の @ は無視", () => {
    expect(detectMentionQuery("@abc", 4)).toBe("abc");
    expect(detectMentionQuery("見て @ab", 6)).toBe("ab");
    expect(detectMentionQuery("a@b", 3)).toBeNull();
    expect(detectMentionQuery("@a\nb", 4)).toBeNull();
    expect(detectMentionQuery("@a b c", 6)).toBeNull();
    expect(detectMentionQuery("なし", 2)).toBeNull();
  });

  it("@query を取り除き、カーソルを @ の位置に戻す", () => {
    expect(removeMentionQuery("見て @ab 続き", 6, 6)).toEqual({ text: "見て  続き", caret: 3 });
  });
});
