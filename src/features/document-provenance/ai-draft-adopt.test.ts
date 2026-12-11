// AI の下書きの確定の来歴: 種類・agent・used・force・「AI」のラベル・人の編集に数えない

import { describe, expect, it, vi } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { activityTypeLabelKey } from "./activity-label";
import {
  aiDraftAdoptLabel,
  aiDraftAdoptSources,
  originFields,
  recordAiDraftAdopts,
  reportAiDraftAdopt,
  setAiDraftAdoptHandler,
} from "./ai-draft-adopt";
import { hasHumanEditHistory, isHumanActivityType } from "./tracker";

const page = (code: string) => ({
  id: "main",
  title: "t",
  blocks: [{ id: "py1", type: "python", props: { code }, children: [] }],
  labels: {},
  provLinks: [],
  knowledgeLinks: [],
});
const docOf = (code: string) => ({ version: 7, title: "t", pages: [page(code)], source: "human", createdAt: "", modifiedAt: "" }) as unknown as GraphiumDocument;

describe("recordAiDraftAdopts", () => {
  it("ai_draft_adopt を 1 つ残す。agent は ai でモデル名、used は chat:<id>、本文の差分を持つ", async () => {
    const { doc } = await recordAiDraftAdopts(docOf("b = 2"), page("a = 1") as never, [{ blockId: "py1", kind: "python", model: "gpt-oss-120b", chatId: "c1" }]);
    const p = doc.documentProvenance!;
    expect(p.activities).toHaveLength(1);
    expect(p.activities[0]).toMatchObject({ type: "ai_draft_adopt", used: ["chat:c1"] });
    expect(p.agents[0]).toMatchObject({ type: "ai", label: "gpt-oss-120b" });
    expect(p.revisions[0].summary.blocksModified).toBe(1);
  });

  it("モデル名が無ければ「AI」、チャット id が無ければ used を付けない", async () => {
    const { doc } = await recordAiDraftAdopts(docOf("b"), page("a") as never, [{ blockId: "py1", kind: "customBlock" }]);
    expect(doc.documentProvenance!.agents[0]).toMatchObject({ type: "ai", label: "AI" });
    expect(doc.documentProvenance!.activities[0].used).toBeUndefined();
    expect(aiDraftAdoptLabel({ model: "  " })).toBe("AI");
    expect(aiDraftAdoptSources({ chatId: "" })).toEqual([]);
  });

  it("差分が空でも残す（force）。複数あれば 1 件ずつ版にし、2 件目以降は差分なし。0 件なら何もしない", async () => {
    const d = docOf("same");
    const r = await recordAiDraftAdopts(d, page("same") as never, [
      { blockId: "py1", kind: "python", model: "m1" },
      { blockId: "py1", kind: "python", model: "m2" },
    ]);
    expect(r.doc.documentProvenance!.activities.map((a) => a.type)).toEqual(["ai_draft_adopt", "ai_draft_adopt"]);
    expect(r.doc.documentProvenance!.revisions[1].summary.blocksModified).toBe(0);
    const none = await recordAiDraftAdopts(d, null, []);
    expect(none.doc).toBe(d);
  });

  it("人の操作には数えない（isHumanActivityType・hasHumanEditHistory）。ラベルの i18n キーがある", async () => {
    expect(isHumanActivityType("ai_draft_adopt")).toBe(false);
    const { doc } = await recordAiDraftAdopts(docOf("b"), page("a") as never, [{ blockId: "py1", kind: "python" }]);
    expect(hasHumanEditHistory(doc.documentProvenance)).toBe(false);
    expect(activityTypeLabelKey("ai_draft_adopt")).toBe("history.type.aiDraftAdopt");
  });
});

describe("受け口", () => {
  it("登録した受け口へ届く。解除・未登録のエディタでは何も起きない", () => {
    const editor = {};
    const cb = vi.fn();
    setAiDraftAdoptHandler(editor, cb);
    reportAiDraftAdopt(editor, { blockId: "b", kind: "python" });
    expect(cb).toHaveBeenCalledWith({ blockId: "b", kind: "python" });
    setAiDraftAdoptHandler(editor, null);
    reportAiDraftAdopt(editor, { blockId: "b", kind: "python" });
    reportAiDraftAdopt({}, { blockId: "b", kind: "python" });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("下書きに持たせる出どころは、文字列で空でないものだけ", () => {
    expect(originFields({ model: " m ", chatId: "" })).toEqual({ model: "m" });
    expect(originFields(undefined)).toEqual({});
  });
});
