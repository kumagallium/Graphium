// メモの索引（captures）を、読むときに型どおりに直す。
//
// 置き場のファイルは他人も書ける。型の合わない欄があると、メモ一覧や記録の画面が落ちる。
// メモは正本なので、知らない欄は残し、型の合わない欄だけを直す（lib/document-shape.ts）。

import { applyFixes, object, objects, orElse, requiring, type Fix } from "../../lib/document-shape";
import { isPlainObject, nonEmptyStr, num, str, strArray } from "../../lib/shape";
import type { CaptureEntry, CaptureIndex } from "./capture-store";

const empty = () => "";

/** 欠かせない欄が文字列でないまとまりは、まとまりごと消す */
const withStrings =
  (fields: string[], fix: Fix): Fix =>
  (v) =>
    isPlainObject(v) && fields.every((f) => typeof v[f] === "string") ? fix(v) : undefined;

const listOf =
  (fix: Fix, defaults: Record<string, () => unknown>): Fix =>
  (v) => {
    const items = fix(v);
    if (Array.isArray(items)) for (const item of items) requiring((e) => e, defaults)(item);
    return items;
  };

const ENTRY_FIXES: Record<keyof CaptureEntry, Fix> = {
  id: str,
  text: str,
  createdAt: str,
  modifiedAt: str,
  createdBy: str,
  usedIn: listOf(objects({ noteId: str, noteTitle: str, insertedAt: str }), { noteId: empty, noteTitle: empty, insertedAt: empty }),
  editHistory: listOf(objects({ editedAt: str, previousText: str }), { editedAt: empty, previousText: empty }),
  sourceAsset: withStrings(
    ["fileId"],
    object({
      type: str,
      pageNumber: num,
      quote: withStrings(["exact"], object({ prefix: str, suffix: str })),
    }),
  ),
  sourceNote: withStrings(["fileId"], object({ title: str, blockId: str, blockText: str })),
  sourceEdge: withStrings(["graph", "from", "to"], object({ fromLabel: str, toLabel: str })),
  generatedBy: object({ activity: str, sourceFileId: str, model: str }),
  knowledgedInto: listOf(objects({ noteId: str, noteTitle: str, knowledgedAt: str }), { noteId: empty, noteTitle: empty, knowledgedAt: empty }),
  archivedAt: str,
  deletedAt: str,
  noteContexts: strArray,
};

const captures: Fix = (v) => {
  if (!Array.isArray(v)) return undefined;
  // id の無い要素は指しようがないので落とす
  const kept = v.filter((e) => isPlainObject(e) && nonEmptyStr(e.id) !== undefined);
  for (const item of kept) {
    requiring((e) => applyFixes(e as Record<string, unknown>, ENTRY_FIXES), { text: empty, createdAt: empty })(item);
  }
  return kept.length === v.length ? v : kept;
};

/** 読んだ索引をその場で直して返す。オブジェクトでなければ null（索引なしと同じ） */
export function repairCaptureIndex(raw: unknown): CaptureIndex | null {
  if (!isPlainObject(raw)) return null;
  applyFixes(raw, { updatedAt: str, captures: orElse(captures, () => []) });
  raw.updatedAt ??= "";
  raw.captures ??= [];
  return raw as unknown as CaptureIndex;
}
