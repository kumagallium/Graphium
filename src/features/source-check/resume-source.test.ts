import { describe, expect, it } from "vitest";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import { findResumeSource } from "./resume-source";

const at = "2026-12-01T00:00:00Z";
const pdf = (extra: object = {}) => ({ fileId: "p1", type: "pdf", name: "a.pdf", ...extra }) as unknown as MediaIndexEntry;

describe("ナレッジ化の続きの元の資料", () => {
  it("素材: ゴミ箱は無い扱い、アーカイブだけなら読める", () => {
    expect(findResumeSource("pdf:p1", [pdf()], [])?.media?.fileId).toBe("p1");
    expect(findResumeSource("pdf:p1", [pdf({ archivedAt: at })], [])?.media?.fileId).toBe("p1");
    expect(findResumeSource("pdf:p1", [pdf({ archivedAt: at, deletedAt: at })], [])).toBeNull();
    expect(findResumeSource("pdf:p1", undefined, [])).toBeNull();
  });

  it("メモ: ゴミ箱・見つからない・空は null", () => {
    const captures = [{ id: "m1", text: " 本文 " }, { id: "m2", text: "本文", deletedAt: at }, { id: "m3", text: "  " }];
    expect(findResumeSource("memo:m1", [], captures)).toEqual({ memoText: "本文" });
    for (const id of ["memo:m2", "memo:m3", "memo:none", "other:m1"]) expect(findResumeSource(id, [], captures)).toBeNull();
  });
});
