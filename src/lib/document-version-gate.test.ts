import { describe, it, expect } from "vitest";
import {
  isNewerDocumentVersion,
  assertWritableDocumentVersion,
  NewerDocumentVersionError,
  isNewerSharedBody,
  NEWER_SHARED_COPY_ERROR,
  NEWER_VERSION_SHARE_ERROR,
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

describe("isNewerSharedBody（共有フォルダ側の本文が新しい版か）", () => {
  it("知っている版より大きい数値だけ true（Infinity も数値なので true）", () => {
    expect(isNewerSharedBody({ version: LATEST_DOCUMENT_VERSION + 1 })).toBe(true);
    expect(isNewerSharedBody({ version: 99 })).toBe(true);
    expect(isNewerSharedBody({ version: Infinity })).toBe(true);
  });

  it("等しい・小さい・版が無い・数値でない版は false", () => {
    expect(isNewerSharedBody({ version: LATEST_DOCUMENT_VERSION })).toBe(false);
    expect(isNewerSharedBody({ version: 1 })).toBe(false);
    expect(isNewerSharedBody({ version: 0 })).toBe(false);
    expect(isNewerSharedBody({ version: -Infinity })).toBe(false);
    expect(isNewerSharedBody({})).toBe(false);
    expect(isNewerSharedBody({ version: NaN })).toBe(false);
    expect(isNewerSharedBody({ version: null })).toBe(false);
  });

  it("数字だけの文字列は数として読む（手元の関所と揃える）", () => {
    expect(isNewerSharedBody({ version: String(LATEST_DOCUMENT_VERSION + 1) })).toBe(true);
    expect(isNewerSharedBody({ version: "99" })).toBe(true);
    expect(isNewerSharedBody({ version: ` ${LATEST_DOCUMENT_VERSION + 1} ` })).toBe(true);
    expect(isNewerSharedBody({ version: String(LATEST_DOCUMENT_VERSION) })).toBe(false);
    expect(isNewerSharedBody({ version: "1" })).toBe(false);
  });

  it("空・空白・数として読めない文字列、数でも文字列でもない版は false", () => {
    for (const version of ["", " ", "abc", `${LATEST_DOCUMENT_VERSION + 1}abc`, "NaN", true, false, {}, [], [99], () => 99]) {
      expect(isNewerSharedBody({ version }), String(version)).toBe(false);
    }
    // Infinity は数として読めて、知っている版より大きいので true（文字列でも同じ）
    expect(isNewerSharedBody({ version: Infinity })).toBe(true);
    expect(isNewerSharedBody({ version: "Infinity" })).toBe(true);
  });

  it("オブジェクトでない値・配列は false（形は信用しない）", () => {
    expect(isNewerSharedBody(undefined)).toBe(false);
    expect(isNewerSharedBody(null)).toBe(false);
    expect(isNewerSharedBody("99")).toBe(false);
    expect(isNewerSharedBody(99)).toBe(false);
    expect(isNewerSharedBody([{ version: 99 }])).toBe(false);
    const arr = Object.assign([], { version: 99 });
    expect(isNewerSharedBody(arr)).toBe(false);
  });

  it("エラー文は空でなく、手元の版のエラーとは別", () => {
    expect(NEWER_SHARED_COPY_ERROR.length).toBeGreaterThan(0);
    expect(NEWER_SHARED_COPY_ERROR).not.toBe(NEWER_VERSION_SHARE_ERROR);
  });
});
