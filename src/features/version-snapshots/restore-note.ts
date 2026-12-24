// 人のノートの「この版に戻す」。
//
// 順序に意味がある: 今のファイルを読む → 戻す直前の状態を版に残す → 戻した内容を書く。
// 版に残せなかったときは例外のまま抜けるので、ノートは何も書き換わらない。
// 未保存の編集の確定は、呼び出し側（エディタ）が先に済ませてから呼ぶ。

import type { GraphiumDocument, NoteLink } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { migrateAndStampDocumentVersion } from "../../lib/document-version";
import { isNewerDocumentVersion } from "../../lib/document-version-gate";
import { recordRevision, type RecordRevisionOptions } from "../document-provenance/tracker";
import { buildRestoredDocument, loadSnapshot, takeSnapshot } from "./snapshot-store";

// ノートの版は「中身」を戻すもの。置き場・会話の履歴・出どころ・見え方は今のまま残す
const KEEP_FROM_CURRENT = [
  "noteContexts",
  "kind",
  "chats",
  "derivedFromNoteId",
  "derivedFromBlockId",
  "forkedFrom",
  "templateFrom",
  "partOfPlanNoteId",
  "importSource",
  "generatedBy",
  "source",
  "fullWidth",
  "paperSize",
  "sourceUrl",
  "sourceFetchedAt",
  "sourceTitle",
  "sourceTextFileId",
  "sourcePdfFileId",
  "sourcePdfName",
  "sourceDocumentFileId",
  "sourceDocumentName",
] as const satisfies ReadonlyArray<keyof GraphiumDocument>;

/**
 * 版と今の noteLinks を合わせる。版より後に作った派生ノートへの線が消えると系譜が切れるので、
 * 今の線は残す。本文から参照が消えた「つながり」の線は、次の保存で片付く（note-link-cleanup.ts）
 */
function mergeNoteLinks(current: NoteLink[] | undefined, snapshot: NoteLink[] | undefined): NoteLink[] | undefined {
  const merged = [...(current ?? [])];
  for (const link of snapshot ?? []) {
    if (!merged.some((l) => l.targetNoteId === link.targetNoteId && l.sourceBlockId === link.sourceBlockId)) {
      merged.push(link);
    }
  }
  return merged.length > 0 ? merged : undefined;
}

/** 版の中身で今のノートを置き換えた文書を組む（来歴はまだ刻まない） */
export function buildRestoredNote(current: GraphiumDocument, snapshot: GraphiumDocument): GraphiumDocument {
  const restored = { ...buildRestoredDocument(current, snapshot) } as Record<string, unknown>;
  for (const key of KEEP_FROM_CURRENT) {
    if (current[key] === undefined) delete restored[key];
    else restored[key] = current[key];
  }
  const noteLinks = mergeNoteLinks(current.noteLinks, snapshot.noteLinks);
  if (noteLinks) restored.noteLinks = noteLinks;
  else delete restored.noteLinks;
  return restored as GraphiumDocument;
}

export type RestoreNoteResult =
  | { status: "restored"; before: GraphiumDocument; doc: GraphiumDocument }
  /** ノートか版が、このアプリより新しい版の形なので触らない */
  | { status: "newer" }
  /** 版の本体が見つからない */
  | { status: "missing" };

export async function restoreNoteToSnapshot(args: {
  provider: StorageProvider;
  noteId: string;
  snapshotId: string;
  /** 戻す直前の状態に付ける版の名前 */
  beforeLabel: string;
  record?: RecordRevisionOptions;
  write: (doc: GraphiumDocument) => Promise<void>;
}): Promise<RestoreNoteResult> {
  const { provider, noteId, snapshotId, beforeLabel, record, write } = args;
  const current = await provider.loadFile(noteId);
  if (isNewerDocumentVersion(current)) return { status: "newer" };
  const snapshot = await loadSnapshot(provider, snapshotId);
  if (!snapshot) return { status: "missing" };
  if (isNewerDocumentVersion(snapshot)) return { status: "newer" };

  // 本文が直前の版と同じでも、題や注釈は違いうるので必ず残す（force）
  await takeSnapshot(provider, noteId, current, beforeLabel, undefined, true);

  // 古い形の版は、読み込みと同じ移行をかけてから戻す
  let doc = buildRestoredNote(current, migrateAndStampDocumentVersion(snapshot));
  doc = await recordRevision(doc, current.pages[0] ?? null, "snapshot_restore", { ...record, force: true });
  await write(doc);
  return { status: "restored", before: current, doc };
}
