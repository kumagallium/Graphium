// メモ（captures.json）の一覧を読む。MCP 側の共通の読み口。
// 無い・壊れている場合は null（呼び出し側が NOT_FOUND などに変換する）。
// 付け先のノート・素材・メモのフォルダ・紙の読み取りの元の写真が「参照しない」のメモは、ここで落とす（どの道具からも無いものになる）。
// captures.json を書き換える側はこの関数を使わない（落としたメモが消えるため）。

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { CaptureEntry, CaptureIndex } from "../features/mobile-capture/capture-store";
import { stripDocKeyPrefix } from "../features/prov-export/note-export";
import { isMediaExcluded, isNoteExcluded, isSourceIdExcluded } from "./trust";
import { appDataDir, notesDir, readNoteIncludingTrashed, resolveGraphiumRoot, wikiDir } from "./vault";

export function readCaptureIndex(root: string = resolveGraphiumRoot()): CaptureIndex | null {
  const index = readRaw(root);
  if (!index || !Array.isArray(index.captures)) return index;
  // 同じノートに付いたメモが多いので、ノートの判定は 1 回にする
  const hiddenNotes = new Map<string, boolean>();
  const captures = index.captures.filter((c) => !isMemoExcluded(c, root, hiddenNotes));
  return { ...index, captures };
}

/** 付け先のノート・引用元の素材・メモのフォルダが「参照しない」か */
function isMemoExcluded(c: CaptureEntry | null, root: string, hiddenNotes: Map<string, boolean>): boolean {
  // メモのフォルダを含むアプリと同じ規則。下の 2 つは、索引に無いノートや ID の表記違いの分
  if (typeof c?.id === "string" && isSourceIdExcluded(`memo:${c.id}`, root)) return true;
  const assetId: unknown = c?.sourceAsset?.fileId;
  if (typeof assetId === "string" && isMediaExcluded(assetId, root)) return true;
  // 紙の読み取りで作ったメモは、元の写真に従う
  const photoId: unknown = c?.generatedBy?.sourceFileId;
  if (typeof photoId === "string" && isMediaExcluded(photoId, root)) return true;
  const fileId: unknown = c?.sourceNote?.fileId;
  if (typeof fileId !== "string") return false;
  const noteId = stripDocKeyPrefix(fileId);
  let hidden = hiddenNotes.get(noteId);
  if (hidden === undefined) {
    // 索引にまだ載っていないノートは本体から判定する（readNote）。消えたノートのメモは残す
    const exists =
      !/[\\/]/.test(noteId) && [notesDir(root), wikiDir(root)].some((d) => existsSync(join(d, `${noteId}.json`)));
    hidden = isNoteExcluded(noteId, root) || (exists && readNoteIncludingTrashed(noteId, root) === null);
    hiddenNotes.set(noteId, hidden);
  }
  return hidden;
}

function readRaw(root: string): CaptureIndex | null {
  const path = join(appDataDir(root), "captures.json");
  try {
    if (!existsSync(path)) return null;
    const parsed = JSON.parse(readFileSync(path, "utf8")) as CaptureIndex | null;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
