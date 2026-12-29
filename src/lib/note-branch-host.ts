// ステップの続きを別のノートへ分ける処理の、画面をまたぐ受け渡し口（提案・試作）
//
// - 横に開いたノート（SidePeek）は、ノートを作る・分ける処理（use-file-manager）を props で
//   受け取っていない。アプリの根がここに登録し、横のノートが引く。
// - 計画ノートが画面で開いているとき、ファイルへ行を足しても、開いているエディタの次の保存で
//   上書きされる。主の画面のエディタは、ここに「自分の表へ行を足す口」を登録する。

import type { GraphiumDocument } from "./document-types";

export type NoteBranchHost = {
  createContinuation: (args: {
    sourceNoteId: string;
    sourceBlockId: string;
    title: string;
    bodyWidth?: any;
  }) => Promise<string | null>;
  splitNote: (
    fileId: string,
    splitBlockId: string,
    opts: {
      fallbackTitle: string;
      nameHeader?: string;
      bodyWidth?: any;
      confirm: (plan: { lostOrders: { from: string; to: string }[]; droppedLinks: number; calcAtRisk: number }) => Promise<boolean>;
      onCreated?: (newId: string) => void;
    },
  ) => Promise<
    | { status: "done"; newId: string; title: string; before: GraphiumDocument; kept: GraphiumDocument }
    | { status: "refused"; reason: string }
    | { status: "cancelled" }
    | { status: "failed" }
  >;
  undoSplit: UndoSplit;
  undoNewNote: UndoNewNote;
};

/**
 * 分けたノートを元に戻す。分けたあとに書き足していたら、戻すとその分が消えるので
 * 何もせず "edited" を返す
 */
export type UndoSplit = (
  fileId: string,
  split: { before: GraphiumDocument; kept: GraphiumDocument; newId: string },
) => Promise<"done" | "edited">;

/** 作ったばかりの空のノートを取り消す（ゴミ箱へ送る）。何か書いてあったら何もせず "edited" を返す */
export type UndoNewNote = (note: { newId: string; title: string }) => Promise<"done" | "edited">;

// 主の画面のエディタの「未保存を書き切って待つ」口（書けなければ false）。
// 元に戻す前に、作り直されたエディタへ書き足した分があるかを確かめるために使う
const mainSavers = new Map<string, () => Promise<boolean>>();

export function setMainNoteSaver(noteId: string, saver: (() => Promise<boolean>) | null): void {
  if (saver) mainSavers.set(noteId, saver);
  else mainSavers.delete(noteId);
}

export function getMainNoteSaver(noteId: string): (() => Promise<boolean>) | null {
  return mainSavers.get(noteId) ?? null;
}

let host: NoteBranchHost | null = null;

export function setNoteBranchHost(next: NoteBranchHost | null): void {
  host = next;
}

export function getNoteBranchHost(): NoteBranchHost | null {
  return host;
}

/**
 * 開いている計画ノートの表へ、行を足す（newTitle が null なら外す）。
 * 引き受けたら true（ファイルへは書かなくてよい。エディタが自分で保存する）
 */
export type PlanRowApplier = (sourceNoteId: string, newNoteId: string, newTitle: string | null) => boolean;

const appliers = new Map<string, PlanRowApplier>();

export function setPlanRowApplier(noteId: string, applier: PlanRowApplier | null): void {
  if (applier) appliers.set(noteId, applier);
  else appliers.delete(noteId);
}

export function getPlanRowApplier(noteId: string): PlanRowApplier | null {
  return appliers.get(noteId) ?? null;
}
