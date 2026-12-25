// 素材の索引（media-index）を、読むときに型どおりに直す。
//
// 置き場のファイルは他人も書ける。画面が文字列として描く欄や、配列として回す欄の型が違うと、
// 左ナビや素材一覧が起動のたびに落ちる。素材の索引は人が付けた情報の正本でもあるので、
// ノート本体と同じに、知らない欄は残し、型の合わない欄だけを直す（lib/document-shape.ts）。

import { applyFixes, object, objects, requiring, type Fix } from "../../lib/document-shape";
import { bool, isPlainObject, nonEmptyStr, num, str, strArray } from "../../lib/shape";
import type { CaptureMeta } from "../mobile-capture/inbox/types";
import type {
  ConversationMeta,
  MediaIndex,
  MediaIndexEntry,
  MediaLink,
  MediaSharedRef,
  SourceInfo,
  UrlMeta,
} from "./media-index";

const empty = () => "";
const zero = () => 0;

const LINK_FIXES: Record<keyof MediaLink, Fix> = {
  placeId: str,
  relPath: str,
  size: num,
  mtimeMs: num,
  recordedAt: str,
  history: objects({ size: num, mtimeMs: num, recordedAt: str }),
};
const URL_META_FIXES: Record<keyof UrlMeta, Fix> = {
  domain: str,
  description: str,
  ogImage: str,
  excerpt: str,
  lang: str,
  leadImage: str,
  previewImage: str,
  previewImageAt: str,
  faviconUrl: str,
};
const SHARED_REF_FIXES: Record<keyof MediaSharedRef, Fix> = {
  id: str,
  type: str,
  sharedAt: str,
  hash: str,
  blobHash: str,
};
const SOURCE_INFO_FIXES: Record<keyof SourceInfo, Fix> = {
  authors: strArray,
  year: num,
  venue: str,
  doi: str,
  origin: str,
};
const CAPTURE_FIXES: Record<keyof CaptureMeta, Fix> = {
  id: str,
  checksum: str,
  mime: str,
  bytes: num,
  kind: str,
  capturedAt: str,
  device: object({ platform: str, model: str, app: str }),
  geo: object({ lat: num, lon: num, acc: num }),
  durationMs: num,
  quickNote: str,
  tags: strArray,
  folder: str,
};
const CONVERSATION_FIXES: Record<keyof ConversationMeta, Fix> = {
  provider: str,
  sessionId: str,
  workdir: str,
  startedAt: str,
  endedAt: str,
  ownTurns: num,
  ownChars: num,
  hasBrief: bool,
  bodyChars: num,
  importedAt: str,
  autoName: str,
  createdNoteIds: strArray,
};

/** 指し先の欄が文字列でないまとまりは、まとまりごと消す */
const withStrings =
  (fields: (keyof MediaLink | keyof MediaSharedRef)[], fix: Fix): Fix =>
  (v) =>
    isPlainObject(v) && fields.every((f) => typeof v[f] === "string") ? fix(v) : undefined;

/**
 * 使用先（どのノートのどのブロックで使われているか）。読み手は noteId・noteTitle を文字列として使う。
 * ノートを指せない要素（noteId が空でない文字列でない）は落とし、欠けた題とブロック id は空にする
 */
const usages: Fix = (v) => {
  if (!Array.isArray(v)) return undefined;
  const kept = v.filter((u) => isPlainObject(u) && nonEmptyStr(u.noteId) !== undefined);
  for (const item of kept) {
    requiring(object({ noteTitle: str, blockId: str }), { noteTitle: empty, blockId: empty })(item);
  }
  return kept.length === v.length ? v : kept;
};

const ENTRY_FIXES: Record<keyof MediaIndexEntry, Fix> = {
  link: withStrings(["placeId", "relPath"], object(LINK_FIXES)),
  fileId: str,
  name: str,
  // 知らない種類の文字列は残す（新しい版が足した種類を、保存で消さないため）
  type: str,
  mimeType: str,
  url: str,
  thumbnailUrl: str,
  uploadedAt: str,
  usedIn: usages,
  contentHash: str,
  urlMeta: requiring(object(URL_META_FIXES), { domain: empty }),
  ocrText: str,
  ocrTextBy: str,
  ocrAltText: str,
  memoText: str,
  sharedRef: withStrings(["id"], object(SHARED_REF_FIXES)),
  derivedFromAssets: strArray,
  webClip: object({ noteId: str, doi: str }),
  revisionOf: str,
  // ページ数の無い印は、まとまりごと消す（冊子として扱わない）
  booklet: (v) => (isPlainObject(v) && typeof v.pages === "number" ? v : undefined),
  archivedAt: str,
  deletedAt: str,
  capture: object(CAPTURE_FIXES),
  noteContexts: strArray,
  pageCount: num,
  sourceInfo: object(SOURCE_INFO_FIXES),
  sourceInfoScanned: bool,
  sourceDate: str,
  sourceDateFrom: str,
  sourceDateScanned: bool,
  conversation: requiring(object(CONVERSATION_FIXES), {
    provider: empty,
    sessionId: empty,
    workdir: empty,
    startedAt: empty,
    endedAt: empty,
    ownTurns: zero,
    ownChars: zero,
    bodyChars: zero,
    importedAt: empty,
  }),
};

/** 欠けると画面が落ちる欄（正しい索引は全部持っている） */
const REQUIRED: Record<string, () => unknown> = {
  name: empty,
  type: () => "other",
  mimeType: empty,
  url: empty,
  thumbnailUrl: empty,
  uploadedAt: empty,
  usedIn: () => [],
};

const entries: Fix = (v) => {
  if (!Array.isArray(v)) return undefined;
  // fileId の無い要素は指しようがないので落とす
  const kept = v.filter((e) => isPlainObject(e) && nonEmptyStr(e.fileId) !== undefined);
  for (const item of kept) requiring((e) => applyFixes(e as Record<string, unknown>, ENTRY_FIXES), REQUIRED)(item);
  return kept.length === v.length ? v : kept;
};

/** 読んだ索引をその場で直して返す。オブジェクトでなければ null（索引なしと同じ） */
export function repairMediaIndex(raw: unknown): MediaIndex | null {
  if (!isPlainObject(raw)) return null;
  applyFixes(raw, { updatedAt: str, media: entries });
  raw.updatedAt ??= "";
  raw.media ??= [];
  return raw as unknown as MediaIndex;
}
