// 人のノートの「この版に戻す」。
//
// 順序に意味がある: 今のファイルを読む → 戻す直前の状態を版に残す → 戻した内容を書く。
// 版に残せなかったときは例外のまま抜けるので、ノートは何も書き換わらない。
// エディタ側の順序（入力を止める → 未保存を確定 → 書き込みを止める → 戻す）は runNoteRestore が持つ。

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
  /**
   * 版の全文の読み方。画面で版を見せるときと同じ読み方（固定した版は固定時の中身）を渡す。
   * 省くと版のファイルをそのまま読む。見せた中身と戻す中身を食い違わせないため、画面からは必ず渡す
   */
  loadVersion?: (provider: StorageProvider, snapshotId: string) => Promise<GraphiumDocument | null>;
  /**
   * 戻す直前の状態の残し方。省くと版にする。控えから戻すときは控えに残す（版の番号を増やさない）。
   * 残せなければ例外にする（ノートは書き換わらない）
   */
  keepBefore?: (current: GraphiumDocument) => Promise<void>;
}): Promise<RestoreNoteResult> {
  const { provider, noteId, snapshotId, beforeLabel, record, write } = args;
  const current = await provider.loadFile(noteId);
  if (isNewerDocumentVersion(current)) return { status: "newer" };
  const snapshot = await (args.loadVersion ?? loadSnapshot)(provider, snapshotId);
  if (!snapshot) return { status: "missing" };
  if (isNewerDocumentVersion(snapshot)) return { status: "newer" };

  // 本文が直前の版と同じでも、題や注釈は違いうるので必ず残す（force）
  if (args.keepBefore) await args.keepBefore(current);
  else await takeSnapshot(provider, noteId, current, beforeLabel, undefined, true);

  // 古い形の版は、読み込みと同じ移行をかけてから戻す
  let doc = buildRestoredNote(current, migrateAndStampDocumentVersion(snapshot));
  doc = await recordRevision(doc, current.pages[0] ?? null, "snapshot_restore", { ...record, force: true });
  await write(doc);
  return { status: "restored", before: current, doc };
}

/**
 * 開いているエディタからノートを版に戻すときの順序。
 * 入力を止める → 未保存の編集を書き切る → 古いエディタの書き込みを止める → 戻す（restore）。
 * 戻せたときは締めを解かない（古いエディタは作り直されて消える。解くと古い内容で上書きする）。
 * 戻せなかった（例外・新しい版・版が無い）ときは締めを解く。
 */
export async function runNoteRestore(io: {
  /** 入力を止め、解く関数を返す */
  lockInput: () => () => void;
  /** 未保存の編集を書き切る。書けずに残れば false */
  flushUnsaved: () => Promise<boolean>;
  /** このエディタの書き込みを止め、解く関数を返す */
  blockWrites: () => () => void;
  restore: () => Promise<RestoreNoteResult>;
}): Promise<RestoreNoteResult> {
  const unlockInput = io.lockInput();
  let unblockWrites: (() => void) | undefined;
  let restored = false;
  try {
    if (!(await io.flushUnsaved())) throw new Error("未保存の編集を保存できませんでした");
    unblockWrites = io.blockWrites();
    const result = await io.restore();
    restored = result.status === "restored";
    return result;
  } finally {
    if (!restored) {
      unblockWrites?.();
      unlockInput();
    }
  }
}
