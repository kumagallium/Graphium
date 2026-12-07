/**
 * 投影ロジック（generator + adapter）の版。
 * 出力の形が変わったら上げる → 読み込み時に全再投影される。
 * note-index の INDEX_SCHEMA_VERSION とは独立に上げてよい（別ファイルにした理由）。
 *
 * 依存の無い小さなファイルに置く: 書き出し（prov-export）や固定の記録（version-seal）が
 * 「どの版の生成コードが組んだか」を記すために読む。process-index.ts は i18n や保存先を
 * import していて重いので、そちらからは re-export するだけにしている。
 */
export const PROCESS_INDEX_VERSION = 5;
