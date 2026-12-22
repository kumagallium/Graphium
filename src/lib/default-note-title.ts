// 題の欄の「既定名」の扱い
//
// 新しいノートの題は、索引・リンク・ファイルのために本物の値（editor.newNote）を持つ。
// 題の入力欄だけは、値が既定名のとき空として見せ、既定名を薄い字（placeholder）で出す。
// 打てばその値がそのまま題になり、全部消せば既定名に戻る。
// 保存した言語と今の表示言語が違っても効くように、全言語の既定名を見る。

import { en } from "../i18n/en";
import { ja } from "../i18n/ja";
import { ko } from "../i18n/ko";

const DEFAULT_NOTE_TITLES: ReadonlySet<string> = new Set(
  [en, ja, ko].map((dictionary) => dictionary["editor.newNote"]),
);

export function isDefaultNoteTitle(title: string): boolean {
  return DEFAULT_NOTE_TITLES.has(title);
}

/**
 * 題の欄に見せる値と placeholder。
 * typed は「利用者がいま打った文字が既定名と同じになっている」とき true。
 * その間は欄を空にしない（「New note」の先を打ち続ける途中で、打った文字が消えるため）
 */
export function titleFieldView(
  title: string,
  typed: boolean,
  emptyPlaceholder: string,
): { value: string; placeholder: string } {
  if (!typed && isDefaultNoteTitle(title)) return { value: "", placeholder: title };
  return { value: title, placeholder: emptyPlaceholder };
}

/** 題の欄の入力から、保存する題を決める（改行は 1 行にし、全部消したら既定名に戻す） */
export function titleFromFieldInput(input: string, defaultTitle: string): string {
  return input.replace(/\r?\n/g, "") || defaultTitle;
}
