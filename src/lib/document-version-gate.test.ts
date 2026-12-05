import { describe, it, expect } from "vitest";
import {
  isNewerDocumentVersion,
  assertWritableDocumentVersion,
  NewerDocumentVersionError,
} from "./document-version-gate";
import { LATEST_DOCUMENT_VERSION } from "./document-migration";

describe("document-version-gate", () => {
  it("境目: undefined・1・最新は新しくない、最新+1 は新しい", () => {
    expect(isNewerDocumentVersion(undefined)).toBe(false);
    expect(isNewerDocumentVersion(null)).toBe(false);
    expect(isNewerDocumentVersion({})).toBe(false);
    expect(isNewerDocumentVersion({ version: 1 })).toBe(false);
    expect(isNewerDocumentVersion({ version: LATEST_DOCUMENT_VERSION })).toBe(false);
    expect(isNewerDocumentVersion({ version: LATEST_DOCUMENT_VERSION + 1 })).toBe(true);
    expect(isNewerDocumentVersion({ version: LATEST_DOCUMENT_VERSION + 1 })).toBe(true);
  });

  it("assert: 新しい版だけ投げる", () => {
    expect(() => assertWritableDocumentVersion({ version: 6 })).not.toThrow();
    expect(() => assertWritableDocumentVersion({})).not.toThrow();
    expect(() => assertWritableDocumentVersion({ version: LATEST_DOCUMENT_VERSION + 1, title: "t" })).toThrow(NewerDocumentVersionError);
  });

  it("エラーは名前と題を持つ", () => {
    try {
      assertWritableDocumentVersion({ version: 99, title: "題" });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).name).toBe("NewerDocumentVersionError");
      expect((e as NewerDocumentVersionError).title).toBe("題");
    }
  });
});
