// フォルダの道筋（"親/子"）の揃え方。ツリー・改名・削除・絞り込み・「AI の扱い」の印が
// 別々の比べ方をすると、同じに見えるフォルダが一部の操作だけで別物になる（改名で子が取り残され、
// 「参照しない」が外れる）。比べ方と付け方はここ 1 か所に置く。

import { normalizeNfc } from "./normalize-text";

/** "/" の前後の空白と空の段を落とす（表記の大文字小文字は変えない） */
export function cleanFolderPath(path: string): string {
  return path
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/");
}

/** 比較用の鍵（Unicode の合成・区切りの空白・大文字小文字をそろえる） */
export function folderKey(path: string): string {
  return cleanFolderPath(normalizeNfc(path)).toLowerCase();
}

/** candidate が folder 自身か、その中（子・孫）か */
export function isFolderOrChild(candidate: string, folder: string): boolean {
  const key = folderKey(candidate);
  const target = folderKey(folder);
  return !!target && (key === target || key.startsWith(`${target}/`));
}

/**
 * candidate の先頭の from の部分を to に差し替える。from か、その中であることは呼び出し側が確かめる。
 * 文字数でなく段の数で切る（空白や合成の違いで長さが揃わないため）
 */
export function rebaseFolderPath(candidate: string, from: string, to: string): string {
  const depth = cleanFolderPath(from).split("/").length;
  const rest = cleanFolderPath(candidate).split("/").slice(depth);
  return cleanFolderPath([to, ...rest].join("/"));
}
