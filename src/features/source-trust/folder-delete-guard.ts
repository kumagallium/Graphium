// フォルダを消してよいかを、「AI の扱い」の印から決める。
//
// フォルダの削除はタグを剥がすだけで、中のノート・素材・メモは残る。フォルダの印
//（親から受け継いだ印も）で「参照しない」になっていた資料は、フォルダが消えた瞬間に
// 印なしへ戻り、AI に渡るようになってしまう。ゴミ箱・アーカイブのノートやメモまで
// 1 件ずつ印を付け直すのは取りこぼしやすいので、「参照しない」が効いているフォルダは
// 消させず、先に印を外してもらう（外すのは利用者が自分で決めたこと、になる）。

import { resolveFolderTrust, trustKey, type SourceTrust } from "./trust";

/** path か、その子フォルダに「参照しない」が効いていれば true（消させない） */
export function folderDeleteBlocked(path: string, folders: Readonly<Record<string, SourceTrust>>): boolean {
  const key = trustKey(path);
  if (!key) return false;
  const marks = new Map(Object.entries(folders));
  if (resolveFolderTrust(path, marks)?.trust === "excluded") return true;
  return Object.entries(folders).some(([k, v]) => v === "excluded" && k.startsWith(`${key}/`));
}
