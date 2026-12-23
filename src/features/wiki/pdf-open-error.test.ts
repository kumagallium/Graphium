import { describe, expect, it } from "vitest";
import { t } from "../../i18n";
import { pdfOpenErrorMessage } from "./pdf-open-error";

/** pdf.js の例外と同じ形（name で種類を見分ける） */
function pdfjsError(name: string, message: string): Error {
  const err = new Error(message);
  err.name = name;
  return err;
}

describe("pdfOpenErrorMessage", () => {
  it("パスワード付きの PDF", () => {
    expect(pdfOpenErrorMessage(pdfjsError("PasswordException", "No password given"))).toBe(t("ingest.pdfPasswordProtected"));
  });

  it("壊れた PDF", () => {
    expect(pdfOpenErrorMessage(pdfjsError("InvalidPDFException", "Invalid PDF structure."))).toBe(t("ingest.pdfBroken"));
    expect(pdfOpenErrorMessage(pdfjsError("FormatError", "Bad XRef entry"))).toBe(t("ingest.pdfBroken"));
  });

  it("原因の分からない失敗は言い換えない", () => {
    expect(pdfOpenErrorMessage(new Error("something else"))).toBeUndefined();
    expect(pdfOpenErrorMessage("string error")).toBeUndefined();
    expect(pdfOpenErrorMessage(null)).toBeUndefined();
  });
});
