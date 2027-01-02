// フォルダの改名に、画面が覚えているパス（開いているフォルダ・絞り込み）を追従させる

import { isFolderOrChild, rebaseFolderPath } from "../../lib/folder-path";

export type FolderRename = { from: string; to: string };

/** 本人か子（from/ で始まるもの）なら新しいパスにする。ほかはそのまま */
export function renameFolderPath(path: string, { from, to }: FolderRename): string {
  return isFolderOrChild(path, from) ? rebaseFolderPath(path, from, to) : path;
}

/** フォルダそのものか、その中か */
export function isInFolder(path: string, folder: string): boolean {
  return isFolderOrChild(path, folder);
}

/** 絞り込みの一覧に当てる。変わらなければ同じ配列を返す */
export function followFolderRename(paths: string[], rename: FolderRename): string[] {
  const next = paths.map((p) => renameFolderPath(p, rename));
  return next.some((p, i) => p !== paths[i]) ? next : paths;
}
