// 新しい版のページの帯から押される「更新」の動き。
// デスクトップ版: 更新を確かめる（見つかれば、いつもの更新の知らせが出る）。Web 版: 再読み込み。

import { isTauri } from "../../lib/platform";
import { checkForUpdates } from "../../lib/updater";

export async function runNewerVersionUpdate(): Promise<void> {
  if (!isTauri()) {
    window.location.reload();
    return;
  }
  await checkForUpdates();
}
