/** 旧形式の Office ファイルを読めない理由 */
export type LegacyOfficeFailure =
  /** パスワードで保護されている */
  | "encrypted"
  /** 対応していない古い版（Word 95 以前・Excel 4.0 以前など） */
  | "unsupported-version"
  /** 旧形式の Office ファイルではない */
  | "not-legacy-office"
  /** 壊れている・途中で切れている */
  | "corrupt";

export class LegacyOfficeError extends Error {
  constructor(readonly reason: LegacyOfficeFailure) {
    super(`legacy office: ${reason}`);
  }
}
