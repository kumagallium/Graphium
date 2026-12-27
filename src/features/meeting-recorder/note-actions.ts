// 音声ノートのブロックから呼ぶ、アプリ側のノート操作（メインエディタが登録する）
//
// ブロックは BlockNote の中で描かれ、NoteApp の関数（新しいノートの作成・サイドピーク・
// ノート間の派生の線）に直接は届かない。メインエディタ（NoteEditorInner）が開いているあいだ、
// ここに関数を登録し、ブロックはそれを呼ぶ（currentNoteTitleForHint と同じ流儀）。
// サイドピークの中のブロックからは使わない（派生の線をメインのノートに誤って足さないため）。

import type { AppliedSkill, SkillPurpose } from "../skill/skill-purpose";

export type MeetingNoteActions = {
  /** このブロックがメインエディタのものか（サイドピークの中では「メモを取る」を出さない） */
  isMainEditor: (editor: unknown) => boolean;
  /** 新しいノートを作る（派生元はいま開いているノート）。作れなければ null */
  createLinkedNote: (title: string) => Promise<string | null>;
  /** ノートをサイドピークで開く */
  openInSidePeek: (noteId: string) => void;
  /** 開いているノートの noteLinks に「このブロックから noteId へ」の派生の線を足す */
  linkDerived: (noteId: string, sourceBlockId: string) => void;
  /** 開いていないノートの本文の文字（清書・要約の手がかり用）。読めなければ null */
  loadNoteText: (noteId: string) => Promise<string | null>;
  /** メインエディタで開いているノートの ID と題（新規で未保存なら null） */
  currentNote: () => { id: string; title: string } | null;
  /** メインエディタで開いているノートが「参照しない」か（未保存の新規ノートは、入っているフォルダの印で決める） */
  isCurrentNoteExcludedFromAi: () => boolean;
  /**
   * ノートの末尾にブロックと、そのノートからほかのノートへの @ リンクの記録を足す。
   * サイドピークで開いていればその画面に、開いていなければファイルに書く。
   * ノートが無い（消した・ゴミ箱）なら false
   */
  appendToNote: (noteId: string, blocks: any[], links?: NoteMentionLink[]) => Promise<boolean>;
  /**
   * purpose に効かせるスキル（用途を明示したものだけ）。録音の要約に足す。
   * ブロックは NoteApp のスキル一覧に直接は届かないので、メインエディタが渡す。無ければ足さない
   */
  explicitSkills?: (purpose: SkillPurpose) => AppliedSkill[];
};

/** 足すブロックのうち sourceBlockId のブロックから、targetNoteId のノートへの @ リンク */
export type NoteMentionLink = { sourceBlockId: string; targetNoteId: string };

let actions: MeetingNoteActions | null = null;

export function setMeetingNoteActions(next: MeetingNoteActions | null): void {
  actions = next;
}

export function getMeetingNoteActions(): MeetingNoteActions | null {
  return actions;
}
