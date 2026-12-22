// PDF を開けなかったときの原因を、短い説明に置き換える（純関数・pdf.js に依存しない）。
//
// pdf.js は失敗を英語の例外（PasswordException "No password given" /
// InvalidPDFException "Invalid PDF structure." 等）で返す。取り込みのトーストに
// その英語がそのまま出ていたので、原因が分かるものだけ利用者の言葉にする。

import { t } from "../../i18n";

/** pdf.js の例外から説明文を作る。分からない原因なら undefined（元の例外をそのまま投げる） */
export function pdfOpenErrorMessage(err: unknown): string | undefined {
  const name = typeof err === "object" && err !== null && "name" in err ? String((err as { name: unknown }).name) : "";
  if (name === "PasswordException") return t("ingest.pdfPasswordProtected");
  if (name === "InvalidPDFException" || name === "FormatError") return t("ingest.pdfBroken");
  return undefined;
}
