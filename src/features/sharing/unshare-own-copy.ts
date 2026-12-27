// 自分の共有物の共有をやめる（共有フォルダが複数あるときを含む）。
//
// 出した先の控えがあっても、ほかの登録済みフォルダに自分の写しがあれば（移し損ねなど）それも外す。
// 「共有をやめる」の後に写しが残ると、共有されたままになり、次の更新がそこへ向くため。
// ほかの人が作者のファイルは、unshareEntry（書き込み層の作者確認）が外さずに失敗を返す。
// 残りがあるかもしれないときは出していた先の控えを残し、次の更新が残った写しへ聞かずに向かないようにする。

import type { AuthorIdentity } from "../document-provenance/types";
import { getBlobRootForCleanup, getSharedFolders } from "../../lib/storage/shared/config";
import { clearOwnCopyRoot, getOwnCopyRoot, rememberOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import { mayHaveUnseenCopy, reloadSharedLibrary, sharedRootsHolding } from "./shared-library-store";
import { unshareEntry } from "./unshare-entry";

export type UnshareOwnCopyResult =
  /** mayRemain: 外せなかった・見えていないフォルダに残っているかもしれない */
  | { ok: true; mayRemain: boolean }
  /** 何も外せていない。error が空なら、外す先のフォルダが見つからなかった */
  | { ok: false; error: string };

export async function unshareOwnCopy(id: string, author: AuthorIdentity): Promise<UnshareOwnCopyResult> {
  const registered = getSharedFolders().map((f) => f.root);
  // 外すと控えが消えることがあるので先に読む
  const recorded = getOwnCopyRoot(id);
  const unregistered = recorded !== null && !registered.includes(recorded);
  let targets = registered;
  if (registered.length > 1) {
    // 前に読んだ後に増えた写しを残さないよう、読み直してから見えている所を全部選ぶ
    await reloadSharedLibrary();
    targets = sharedRootsHolding(id).filter((r) => registered.includes(r));
  }
  // 外すと一覧から消えるので、残りがあるかもしれないかは先に見ておく
  let mayRemain = unregistered || (registered.length > 1 && mayHaveUnseenCopy(id));

  let firstRemoved: string | null = null;
  let firstError = "";
  let removeFailed = false;
  for (const root of targets) {
    const result = await unshareEntry(id, {
      root,
      author,
      // 他の共有フォルダと置き場を共有していれば片付けない（そちらがまだ使っているかもしれない）
      blobRoot: getBlobRootForCleanup(root) ?? undefined,
    });
    if (result.ok) firstRemoved ??= root;
    else {
      mayRemain = true;
      removeFailed = true;
      firstError ||= result.error;
    }
  }
  if (firstRemoved === null) return { ok: false, error: firstError };
  // 残りがあるかもしれないときは控えを書き戻す（外したフォルダの控えは書き込み層が消している）。
  // 控えが無かった共有物は、写しが 1 か所なら、いま外したフォルダを出していた先として控える。
  // 2 か所以上を全部外したときは、どれが出した先か分からないので控えず、次の共有で置き場を聞く。
  // 外し損ねがあるときは控える（控えが無いと、残った写しへ聞かずに書くため）
  const unknownOrigin = recorded === null && targets.length > 1 && !removeFailed;
  if (mayRemain && !unknownOrigin) rememberOwnCopyRoot(id, recorded ?? firstRemoved);
  else clearOwnCopyRoot(id);
  return { ok: true, mayRemain };
}
