// 素材一覧（グリッドのカード・リストの行）に出すメモの件数を、全素材分まとめて数える。
//
// 件数は素材の「メモ」タブと必ず同じ集合（filterMemosByAsset）の大きさ:
//   アーカイブ・ゴミ箱でないメモのうち、
//   1. sourceAsset.fileId が素材の fileId と一致する、または
//   2. 本文に出典ラベル「— {素材名}」が含まれる（旧仕様の後方互換）
//
// 素材ごとに全メモを走査すると「素材数 × メモ数」になるので、メモを 1 回だけ走査して
// 全素材分の Map を作る。1 は fileId で引くだけ。2 は「— 」の出現位置ごとに、その直後が
// どの素材名で始まるかを、名前の先頭 NAME_KEY_MAX 文字までの索引で引く
// （素材名が 1 文字でも 100 文字でも、候補を絞ってから startsWith で確かめる）。

import type { CaptureEntry, CaptureIndex } from "../mobile-capture";
import type { MediaIndexEntry } from "./media-index";

/** 出典ラベルの記号（filterMemosByAsset の needle と同じ「— 」＝em dash＋空白） */
const LABEL_PREFIX = "— ";

/** 名前の先頭から索引に使う最大文字数 */
const NAME_KEY_MAX = 6;

/** メモ 1 件ごとに、付いている素材の fileId を渡す（素材のメモタブ filterMemosByAsset と同じ当て方） */
function forEachMemoAssetHit(
  captures: readonly CaptureEntry[],
  media: readonly Pick<MediaIndexEntry, "fileId" | "name">[],
  visit: (memo: CaptureEntry, fileIds: Set<string>) => void,
): void {
  // fileId ごとに最初の素材だけを採る（filterMemosByAsset を素材ごとに呼ぶ側が find で引くのと同じ）
  const seen = new Set<string>();
  const entries: Pick<MediaIndexEntry, "fileId" | "name">[] = [];
  for (const m of media) {
    if (seen.has(m.fileId)) continue;
    seen.add(m.fileId);
    entries.push(m);
  }

  // 名前の先頭 min(長さ, NAME_KEY_MAX) 文字 → その名前の素材
  const byNameKey = new Map<string, Pick<MediaIndexEntry, "fileId" | "name">[]>();
  // 名前が空の素材（needle は「— 」だけ＝「— 」を含むメモ全部に当たる）
  const emptyNamed: Pick<MediaIndexEntry, "fileId" | "name">[] = [];
  for (const e of entries) {
    if (!e.name) {
      emptyNamed.push(e);
      continue;
    }
    const key = e.name.slice(0, NAME_KEY_MAX);
    const list = byNameKey.get(key);
    if (list) list.push(e);
    else byNameKey.set(key, [e]);
  }

  for (const c of captures) {
    // 1 件のメモは 1 つの素材に 1 回だけ数える（fileId 一致と出典ラベルの両方に当たっても 1）
    const hit = new Set<string>();
    const sourceFileId = c.sourceAsset?.fileId;
    if (sourceFileId && seen.has(sourceFileId)) hit.add(sourceFileId);

    let at = c.text.indexOf(LABEL_PREFIX);
    while (at !== -1) {
      const rest = c.text.slice(at + LABEL_PREFIX.length);
      for (const e of emptyNamed) hit.add(e.fileId);
      // 直後が素材名で始まるか。名前の長さは 1〜NAME_KEY_MAX 文字は全文キー、それ以上は先頭キー
      for (let len = 1; len <= NAME_KEY_MAX; len++) {
        const candidates = byNameKey.get(rest.slice(0, len));
        if (!candidates) continue;
        for (const e of candidates) {
          if (!hit.has(e.fileId) && rest.startsWith(e.name)) hit.add(e.fileId);
        }
      }
      at = c.text.indexOf(LABEL_PREFIX, at + 1);
    }

    if (hit.size > 0) visit(c, hit);
  }
}

/** 素材の fileId → 付いているメモの件数（0 件の素材はキーを持たない）。 */
export function countMemosByAsset(
  captureIndex: CaptureIndex | null | undefined,
  media: readonly Pick<MediaIndexEntry, "fileId" | "name">[] | null | undefined,
): Map<string, number> {
  const counts = new Map<string, number>();
  if (!captureIndex || !media || media.length === 0) return counts;
  const live = captureIndex.captures.filter((c) => !c.archivedAt && !c.deletedAt);
  forEachMemoAssetHit(live, media, (_memo, fileIds) => {
    for (const fileId of fileIds) counts.set(fileId, (counts.get(fileId) ?? 0) + 1);
  });
  return counts;
}

/** 素材を使っているノート 1 件 */
export type AssetNoteRef = { noteId: string; noteTitle: string };

/**
 * 素材の fileId → 使っているノート（重複なし。0 件の素材はキーを持たない）。
 *
 * 本文への挿入（usedIn）に加えて、引用のつながりも数える: 素材に付いたメモのうちノートへ
 * 挿入したもの（引用ブロックはメモを経由するので、ここで分かる）。素材を消すと引用の出典が
 * 開けなくなるため。アーカイブしたメモもノートには残るので数え、ゴミ箱のメモは数えない。
 */
export function noteRefsByAsset(
  captureIndex: CaptureIndex | null | undefined,
  media: readonly Pick<MediaIndexEntry, "fileId" | "name" | "usedIn">[] | null | undefined,
  /** 渡すと、索引にあってゴミ箱でないノートだけを数える */
  noteIndex?: { notes: ReadonlyArray<{ noteId: string; deletedAt?: string }> } | null,
): Map<string, AssetNoteRef[]> {
  const live = noteIndex ? new Set(noteIndex.notes.filter((n) => !n.deletedAt).map((n) => n.noteId)) : null;
  const byAsset = new Map<string, Map<string, string>>();
  const add = (fileId: string, noteId: string, noteTitle: string) => {
    // usedIn のナレッジは "wiki:<id>"、索引の id は接頭辞なし
    if (live && !live.has(noteId.replace(/^(wiki|skill):/, ""))) return;
    let notes = byAsset.get(fileId);
    if (!notes) byAsset.set(fileId, (notes = new Map()));
    if (!notes.has(noteId)) notes.set(noteId, noteTitle);
  };
  for (const m of media ?? []) {
    for (const u of m.usedIn) add(m.fileId, u.noteId, u.noteTitle);
  }
  if (captureIndex && media && media.length > 0) {
    const inserted = captureIndex.captures.filter((c) => !c.deletedAt && (c.usedIn?.length ?? 0) > 0);
    forEachMemoAssetHit(inserted, media, (memo, fileIds) => {
      for (const fileId of fileIds) {
        for (const u of memo.usedIn ?? []) add(fileId, u.noteId, u.noteTitle);
      }
    });
  }
  return new Map(
    [...byAsset].map(([fileId, notes]) => [
      fileId,
      [...notes].map(([noteId, noteTitle]) => ({ noteId, noteTitle })),
    ]),
  );
}
