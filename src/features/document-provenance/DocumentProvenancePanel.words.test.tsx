// @vitest-environment jsdom
// 履歴の 1 件は、日時と、したことを言葉で出す。自分の編集では名前を出さない
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { clearAuthorIdentity, saveAuthorIdentity } from "../identity/store";
import { DocumentProvenancePanel } from "./DocumentProvenancePanel";
import type { DocumentProvenance } from "./types";

beforeEach(() => syncLocale("ja"));
afterEach(() => {
  cleanup();
  clearAuthorIdentity();
});

function show(agent: object, type = "human_edit", counts: object = {}) {
  const provenance = {
    agents: [{ id: "ag", ...agent }],
    activities: [{ id: "ed", type, startedAt: "", endedAt: "", wasAssociatedWith: "ag" }],
    revisions: [
      {
        id: "rev_007",
        savedAt: "2026-07-10T09:01:00Z",
        summary: {
          blocksAdded: 1, blocksRemoved: 3, blocksModified: 2, labelsChanged: [],
          provLinksAdded: 0, provLinksRemoved: 0, knowledgeLinksAdded: 0, knowledgeLinksRemoved: 0,
          ...counts,
        },
        contentHash: "h",
        wasGeneratedBy: "ed",
      },
    ],
  } as unknown as DocumentProvenance;
  return render(<LocaleProvider><DocumentProvenancePanel provenance={provenance} /></LocaleProvider>).container.textContent;
}

const taro = { type: "human", label: "user", author: { name: "Taro", email: "taro@example.com" } };

describe("履歴の言葉", () => {
  it("追加・変更・削除を言葉で出し、番号・user・種類は出さない", () => {
    const text = show({ type: "human", label: "user" });
    expect(text).toContain("1 か所を追加、2 か所を変更、3 か所を削除");
    expect(text).not.toMatch(/rev_007|user|ブロック/);
    expect(text).not.toContain("編集1");
  });

  it("ほかの人の名前は出し、自分の名前は出さない", () => {
    expect(show(taro)).toContain("Taro");
    cleanup();
    saveAuthorIdentity(taro.author);
    expect(show(taro)).not.toContain("Taro");
  });

  it("AI の操作は、種類とモデルを出す", () => {
    const text = show({ type: "ai", label: "claude" }, "ai_generation");
    expect(text).toContain("AI claude");
    expect(text).toContain("AI 生成");
    cleanup();
    expect(show({ type: "ai", label: "ai" }, "ai_generation")).not.toContain("AI ai");
  });

  it("外で作られた記録で、名前やラベルが文字でなくても落ちない", () => {
    expect(() => show({ type: "ai" }, "ai_generation", { labelsChanged: [null, 3] })).not.toThrow();
  });

  it("書くことが無い編集は、種類だけ出す", () => {
    expect(show({ type: "human", label: "user" }, "human_edit", { blocksAdded: 0, blocksRemoved: 0, blocksModified: 0 })).toMatch(/編集$/);
  });
});
