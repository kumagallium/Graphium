// @vitest-environment jsdom
// 版の履歴の差分に、この版が知らない種類（新しい版が足したもの）があっても、開いたときに落ちない

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { DocumentProvenancePanel } from "./DocumentProvenancePanel";
import type { DocumentProvenance } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => syncLocale("en"));
afterEach(() => {
  cleanup();
  syncLocale("en");
});

const provenance = {
  agents: [{ id: "ag", type: "human", label: "user" }],
  activities: [{ id: "ed1", type: "human_edit", startedAt: "2026-07-10T09:01:00Z", endedAt: "2026-07-10T09:01:00Z", wasAssociatedWith: "ag" }],
  revisions: [
    {
      id: "rev_1",
      savedAt: "2026-07-10T09:01:00Z",
      summary: {
        blocksAdded: 1, blocksRemoved: 0, blocksModified: 0, labelsChanged: [],
        provLinksAdded: 0, provLinksRemoved: 0, knowledgeLinksAdded: 0, knowledgeLinksRemoved: 0,
        contentDiff: [
          { blockId: "blk-moved-0001", type: "move" },
          { blockId: "blk-added-0002", type: "add", after: "足した文" },
        ],
      },
      contentHash: "h1",
      wasGeneratedBy: "ed1",
    },
  ],
} as unknown as DocumentProvenance;

describe("履歴パネル: 知らない種類の差分", () => {
  it("記録を開いても落ちず、知っている種類の差分は見える", () => {
    const { container } = render(
      <LocaleProvider>
        <DocumentProvenancePanel provenance={provenance} snapshots={[]} />
      </LocaleProvider>,
    );
    const row = container.querySelector(".cursor-pointer");
    expect(row).not.toBeNull();
    fireEvent.click(row!);
    expect(container.textContent).toContain("blk-move");
    expect(container.textContent).toContain("足した文");
  });
});
