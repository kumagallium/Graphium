// フォルダだけの変更の見分け（その保存では更新日時を進めない）

import { describe, it, expect } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { buildSavedForm, isFolderOnlyChange } from "./saved-form";

function makeDoc(extra: Partial<GraphiumDocument> = {}, text = "本文"): GraphiumDocument {
  return {
    version: 6,
    title: "ノート",
    pages: [
      {
        id: "main",
        title: "ノート",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text, styles: {} }] }],
        labels: {},
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    noteContexts: ["実験"],
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-02T00:00:00Z",
    ...extra,
  };
}

const saved = buildSavedForm(makeDoc());

describe("isFolderOnlyChange", () => {
  it("フォルダの付け外しだけなら true", () => {
    expect(isFolderOnlyChange(makeDoc({ noteContexts: ["実験", "研究"] }), saved)).toBe(true);
    expect(isFolderOnlyChange(makeDoc({ noteContexts: undefined }), saved)).toBe(true);
  });

  it("本文や題も変わっていれば false", () => {
    expect(isFolderOnlyChange(makeDoc({ noteContexts: ["研究"] }, "直した本文"), saved)).toBe(false);
    expect(isFolderOnlyChange(makeDoc({ noteContexts: ["研究"], title: "新しい題" }), saved)).toBe(false);
  });

  it("フォルダが同じなら false。比べる形が無いときも false", () => {
    expect(isFolderOnlyChange(makeDoc(), saved)).toBe(false);
    expect(isFolderOnlyChange(makeDoc({ noteContexts: ["研究"] }), null)).toBe(false);
  });

  it("kind の無い旧ノートに種類が足されても、フォルダだけの変更とみなす", () => {
    const next = makeDoc({ noteContexts: ["研究"], kind: "note" });
    expect(isFolderOnlyChange(next, saved)).toBe(true);
    // 種類を切り替えたのは中身の変更
    expect(isFolderOnlyChange(makeDoc({ noteContexts: ["研究"], kind: "plan" }), saved)).toBe(false);
  });
});
