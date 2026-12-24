// @vitest-environment jsdom
// ゴミ箱のナレッジのバナー: ページを書き換える操作を出さない

import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { WikiBanner } from "./WikiBanner";
import { LocaleProvider } from "../../i18n";
import type { WikiMeta } from "../../lib/document-types";

afterEach(cleanup);

const topicMeta: WikiMeta = {
  kind: "topic",
  derivedFromNotes: ["pdf:a"],
  derivedFromChats: [],
  derivedFromClaims: [],
  topicMarkdown: "## 定義\n本文",
  generatedAt: "2026-10-20T00:00:00Z",
  generatedBy: { model: "m", version: "1.0.0" },
};

function renderBanner(trashed: boolean) {
  return render(
    <LocaleProvider>
      <WikiBanner
        wikiMeta={topicMeta}
        trashed={trashed}
        onRegenerate={() => {}}
        onDelete={() => {}}
        onChangeTopicType={() => {}}
        onRunSourceCheck={() => {}}
        similarTopics={[{ id: "t2", title: "似たテーマ" }]}
        onMergeTopicInto={() => {}}
      />
    </LocaleProvider>,
  ).container;
}

describe("WikiBanner — ゴミ箱のページ", () => {
  it("種類の変更・照合・再生成・削除・統合を出さない", () => {
    const live = renderBanner(false);
    expect(live.querySelectorAll("button, select").length).toBeGreaterThan(0);
    cleanup();
    expect(renderBanner(true).querySelectorAll("button, select")).toHaveLength(0);
  });
});
