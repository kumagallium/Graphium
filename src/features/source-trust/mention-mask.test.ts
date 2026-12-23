import { describe, expect, it } from "vitest";
import { collectMentionTitles, maskExcludedMentions } from "./mention-mask";
import type { ExcludedSets } from "./trust-resolve";

const sets = (noteIds: string[], mediaIds: string[] = []): ExcludedSets => ({
  noteIds: new Set(noteIds), mediaIds: new Set(mediaIds), sourceIds: new Set(),
});
const notes = [
  { noteId: "a", title: "試作7" },
  { noteId: "b", title: "試作7 改良版" },
  { noteId: "c", title: "Run1" },
  { noteId: "d", title: "同じ題" },
  { noteId: "e", title: "同じ題" },
];
const media = [{ fileId: "m", name: "古い報告書.pdf" }];

describe("maskExcludedMentions", () => {
  const titles = collectMentionTitles(notes, media, sets(["a", "c", "d"], ["m"]));
  const mask = (s: string) => maskExcludedMentions(s, titles);

  it("外れたノート・素材・ページを指す @題 を落とす", () => {
    expect(mask("Source: @試作7 と @古い報告書 と @古い報告書.pdf と @🤖 試作7。")).toBe("Source:  と  と  と 。");
  });
  it("外れた題で始まる、別の資料の題は残す", () => {
    expect(mask("@試作7 改良版 と @Run10 と @Run1")).toBe("@試作7 改良版 と @Run10 と ");
  });
  it("@ の付かない言及と、同じ題の外れていない資料は残す", () => {
    expect(mask("試作7 と @同じ題")).toBe("試作7 と @同じ題");
  });
  it("外れた資料が無ければ何も変えない", () => {
    expect(maskExcludedMentions("@試作7", collectMentionTitles(notes, media, sets([])))).toBe("@試作7");
  });
});
