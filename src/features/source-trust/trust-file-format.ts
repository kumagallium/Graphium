// 「AI の扱い」の印の保存形式（appdata の ai-trust）。
//
// 読み書きは trust-store.ts（ストレージプロバイダ経由）が持つ。形式だけをここに分けているのは、
// MCP サーバー（src/mcp/trust.ts）がプロバイダ層を import せずに同じファイルを読めるようにするため
//（folder-defs-format.ts と同じ分け方）。
//
// 索引（note-index / media-index）に欄を足さず、専用の 1 ファイルにした理由:
//   - 索引は作り直しがある。作り直しで「参照しない」が消えると、外したはずの資料が AI に渡る
//   - フォルダ・ノート・素材の印を 1 か所で読めると、判定を 1 本にまとめられる
//   - 索引の版を上げずに済む（既存の利用者の索引を作り直させない）
//
// 版が変わっても中身を捨てない（folders の定義とは違う）。読める欄は読む。
// 知らない値・壊れた値はその項目だけ落とす。

import { trustKey, type SourceTrust } from "./trust";

export const TRUST_FILE_VERSION = 1;

/** appdata のキー（ローカルでは appdata/ai-trust.json） */
export const TRUST_APP_DATA_KEY = "ai-trust";
/** Google Drive での隠しファイル名 */
export const TRUST_DRIVE_FILE_NAME = ".graphium-ai-trust.json";

export type TrustFile = {
  version: number;
  updatedAt?: string;
  /** フォルダの path（trustKey でそろえた小文字）→ 印 */
  folders: Record<string, SourceTrust>;
  /** noteId → 印（ノート・ナレッジのページ） */
  notes: Record<string, SourceTrust>;
  /** 素材の fileId → 印 */
  media: Record<string, SourceTrust>;
};

export function emptyTrustFile(): TrustFile {
  return { version: TRUST_FILE_VERSION, folders: {}, notes: {}, media: {} };
}

function isTrust(value: unknown): value is SourceTrust {
  return value === "trusted" || value === "excluded";
}

function parseMarks(raw: unknown, normalizeKey: (key: string) => string): Record<string, SourceTrust> {
  const out: Record<string, SourceTrust> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const k = normalizeKey(key);
    if (k && isTrust(value)) out[k] = value;
  }
  return out;
}

/**
 * 読んだ JSON を TrustFile にそろえる。形が合わない項目だけ落とし、残りは生かす。
 * 版が新しくても古くても、読める欄は読む（「参照しない」を黙って失わないため）。
 */
export function parseTrustFile(raw: unknown): TrustFile {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyTrustFile();
  const r = raw as Record<string, unknown>;
  return {
    version: typeof r.version === "number" ? r.version : TRUST_FILE_VERSION,
    ...(typeof r.updatedAt === "string" ? { updatedAt: r.updatedAt } : {}),
    folders: parseMarks(r.folders, trustKey),
    notes: parseMarks(r.notes, (k) => k),
    media: parseMarks(r.media, (k) => k),
  };
}

/** 印が 1 つも無いか */
export function isTrustFileEmpty(file: TrustFile): boolean {
  return (
    Object.keys(file.folders).length === 0 &&
    Object.keys(file.notes).length === 0 &&
    Object.keys(file.media).length === 0
  );
}
