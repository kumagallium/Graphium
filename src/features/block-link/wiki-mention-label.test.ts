import { describe, expect, it } from "vitest";
import { canonicalMentionLabel, formatWikiMentionLabel, isWikiMentionOf, legacyWikiMentionLabels, suggestionKind, suggestionTitle } from "./wiki-mention-label";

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

describe("@ の候補の見せ方", () => {
  const shown = (s: Parameters<typeof suggestionTitle>[0] & { assetType?: string }) => [suggestionKind(s), suggestionTitle(s)];

  it("種類は印にし、名前から 🤖 と # を外す", () => {
    expect(shown({ type: "note", label: "🤖 発酵" })).toEqual(["knowledge", "発酵"]);
    expect(shown({ type: "note", label: "試料1" })).toEqual(["note", "試料1"]);
    expect(shown({ type: "asset", label: "測定.csv", assetType: "data" })).toEqual(["data", "測定.csv"]);
    expect(shown({ type: "heading", label: "## 前回の @🤖 発酵" })).toEqual(["heading2", "前回の @発酵"]);
  });

  it("新しく作る候補は、打った文字を変えない", () => {
    expect(shown({ type: "note", label: "「# 🤖」を新規ノートに", createTitle: "# 🤖" })).toEqual(["create", "「# 🤖」を新規ノートに"]);
  });
});
