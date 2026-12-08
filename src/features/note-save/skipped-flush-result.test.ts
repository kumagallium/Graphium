// 書き出しが「書かない」と決まったときに列へ載せる文書（skipped-flush-result.ts）
import { describe, it, expect } from "vitest";
import type { GraphiumDocument } from "../../lib/document-types";
import { buildSavedForm } from "./saved-form";
import { skippedFlushResult } from "./skipped-flush-result";

const sharedRef = { id: "shared-1" } as unknown as NonNullable<GraphiumDocument["sharedRef"]>;
const doc = (over: Partial<GraphiumDocument>): GraphiumDocument =>
  ({
    title: "t",
    pages: [{ id: "p1", title: "t", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    createdAt: "2026-12-01T00:00:00.000Z",
    modifiedAt: "2026-12-01T00:00:00.000Z",
    ...over,
  }) as unknown as GraphiumDocument;

describe("skippedFlushResult", () => {
  it("最後に書いた文書がいまも保存先の形なら、それを載せる（sharedRef と片付け済みの noteLinks を持つ）", () => {
    // 書いた文書: sharedRef を足し、本文から参照の無くなったつながりの線を外したもの
    const lastWritten = doc({ sharedRef, noteLinks: [] });
    // 取り置いた文書: sharedRef が無く、外す前の線を持ち、時刻は新しい
    const captured = doc({
      noteLinks: [{ targetNoteId: "gone", type: "derived_from" }] as unknown as GraphiumDocument["noteLinks"],
      modifiedAt: "2026-12-01T00:00:05.000Z",
    });
    const result = skippedFlushResult({
      captured,
      sharedRef,
      lastWritten,
      lastSavedForm: buildSavedForm(lastWritten),
    });
    expect(result).toBe(lastWritten);
    expect(result.sharedRef).toBe(sharedRef);
    expect(result.noteLinks).toEqual([]);
  });

  it("まだ一度も書いていなければ、取り置いた文書に sharedRef を足して載せる", () => {
    const captured = doc({});
    const result = skippedFlushResult({ captured, sharedRef, lastWritten: null, lastSavedForm: "x" });
    expect(result).not.toBe(captured);
    expect(result.sharedRef).toBe(sharedRef);
    expect(captured.sharedRef).toBeUndefined(); // 取り置いた文書は書き換えない
  });

  it("共有していないノートは、取り置いた文書をそのまま載せる", () => {
    const captured = doc({});
    expect(skippedFlushResult({ captured, sharedRef: undefined, lastWritten: null, lastSavedForm: null })).toBe(captured);
  });

  it("外からの書き換えで保存先の形が進んでいたら、最後に書いた文書は載せない（古い形で開かせない）", () => {
    const lastWritten = doc({ sharedRef });
    // 幅の一括変更など: 保存先とエディタの持つ形は進んだが、このエディタは書いていない
    const captured = doc({ title: "t", bodyWidth: "full" } as unknown as Partial<GraphiumDocument>);
    const current = { ...captured, sharedRef } as GraphiumDocument;
    const result = skippedFlushResult({
      captured,
      sharedRef,
      lastWritten,
      lastSavedForm: buildSavedForm(current),
    });
    expect(result).not.toBe(lastWritten);
    expect(buildSavedForm(result)).toBe(buildSavedForm(current));
    expect(result.sharedRef).toBe(sharedRef);
  });
});
