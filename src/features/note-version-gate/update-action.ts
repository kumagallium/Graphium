// 新しい版のページの帯から押される「更新」の動き。
// デスクトップ版: 更新を確かめる（見つかれば、いつもの更新の知らせが出る）。Web 版: 再読み込み。
// iPad 版: App Store が更新を配るので、ボタンは出さずに案内だけ出す。

import { isTauri } from "../../lib/platform";
import { checkForUpdates, hasDesktopUpdater } from "../../lib/updater";

export type NewerVersionUpdateAction = "desktop" | "web" | "store";

/** この端末での更新のしかた */
export function newerVersionUpdateAction(): NewerVersionUpdateAction {
  if (hasDesktopUpdater()) return "desktop";
  return isTauri() ? "store" : "web";
}

export async function runNewerVersionUpdate(): Promise<void> {
  const action = newerVersionUpdateAction();
  if (action === "web") {
    window.location.reload();
    return;
  }
  if (action === "desktop") await checkForUpdates();
}
