// 旧形式の Office（.doc / .xls / .ppt）の見分けと、読み方の版。
// 本文を読む側（extract.ts）は大きいので、使うときに読み込む。ここには軽いものだけを置く

/** 旧形式の Office の MIME（.doc / .xls / .ppt） */
const LEGACY_OFFICE_MIMES = new Set(["application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint"]);

export function isLegacyOfficeMime(mimeType: string | undefined): boolean {
  return mimeType !== undefined && LEGACY_OFFICE_MIMES.has(mimeType);
}

/** これ以上の大きさのファイルは読まない（索引・MCP とも） */
export const LEGACY_OFFICE_MAX_BYTES = 40 * 1024 * 1024;

/**
 * 取り出し方の版。読める範囲を広げたら上げる（索引の印に入っているので、
 * 前の版で「読めなかった」ものも含めて、登録済みの旧形式だけが読み直される）
 */
export const LEGACY_OFFICE_TEXT_VERSION = 2;
