import { describe, expect, it } from "vitest";
import { canonicalMentionLabel, formatWikiMentionLabel, isWikiMentionOf, legacyWikiMentionLabels } from "./wiki-mention-label";

describe("wiki-mention-label", () => {
  it("以前の形も今の形も、同じ題のページを指すとみなす", () => {
    for (const label of [formatWikiMentionLabel("発酵"), ...legacyWikiMentionLabels("発酵")]) {
      expect(isWikiMentionOf(label, "発酵")).toBe(true);
      expect(isWikiMentionOf(label, "塩")).toBe(false);
    }
  });

  it("題が「Concept: 」で始まるページも、どちらの形でも当たる", () => {
    for (const label of [formatWikiMentionLabel("Concept: A"), ...legacyWikiMentionLabels("Concept: A")]) {
      expect(isWikiMentionOf(label, "Concept: A")).toBe(true);
    }
  });

  it("人が書いたノートの題は変えない", () => {
    expect(canonicalMentionLabel("Topic: 発酵")).toBe("Topic: 発酵");
    expect(isWikiMentionOf("Topic: 発酵", "発酵")).toBe(false);
  });
});
