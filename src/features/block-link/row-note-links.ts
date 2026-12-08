// 表の行に紐付いたノートを、グラフ表示用の noteLinks へ足す（ノートを開いたときの復元）
//
// 表の注釈（tableMeta[blockId].noteLinks）にあって noteLinks に無い相手を、派生の線として足す。
// Knowledge に紐付けた行は引用なので足さない（linkTableRowToNote と同じ判定）。
//
// **受け取った配列は書き換えない。** エディタが持つ noteLinks は、読み込み済みの文書（doc キャッシュ）の
// noteLinks から始まる。その配列へその場で push すると、保存していないのにキャッシュの文書が変わり、
// 「開いたときの形」を基準にした未保存の判定が、基準の作り直しの回数（開発用の StrictMode では 2 回）で
// 結果を変える。足すものがあれば新しい配列を返し、無ければ受け取った配列そのものを返す。

import type { NoteLink } from "../../lib/document-types";

export type RowNoteLinkSource = readonly [blockId: string, meta: { noteLinks?: Record<string, string> }];

export function withRowNoteLinks(
  noteLinks: ReadonlyArray<NoteLink>,
  tableMetaEntries: ReadonlyArray<RowNoteLinkSource>,
  isKnowledgeTarget: (noteId: string) => boolean,
): { noteLinks: ReadonlyArray<NoteLink>; added: boolean } {
  let next: NoteLink[] | null = null;
  for (const [blockId, meta] of tableMetaEntries) {
    for (const noteId of Object.values(meta.noteLinks ?? {})) {
      if (isKnowledgeTarget(noteId)) continue;
      const exists = (next ?? noteLinks).some((l) => l.targetNoteId === noteId);
      if (!exists) {
        next ??= [...noteLinks];
        next.push({
          targetNoteId: noteId,
          sourceBlockId: blockId,
          type: "derived_from",
        });
      }
    }
  }
  return next ? { noteLinks: next, added: true } : { noteLinks, added: false };
}

/**
 * エディタが持つ noteLinks の初期値。開いた文書の noteLinks の**写し**を返す。
 * 開いた文書は読み込み済みの文書（doc キャッシュ）と同じオブジェクトなので、配列をそのまま持たない。
 * - 配列 → 写し（要素のオブジェクトは同じもの）
 * - 無い（undefined・null）→ 空の配列
 * - 配列でない値（壊れた文書）→ 受け取った値そのまま。前の書き方（`doc.noteLinks ?? []`）と同じ結果にする。
 *   ここで写そうとすると、エディタの描画のたびに投げる（数や {} は反復できない）
 */
export function initialNoteLinks(value: unknown): NoteLink[] {
  if (Array.isArray(value)) return [...(value as NoteLink[])];
  return (value ?? []) as NoteLink[];
}
