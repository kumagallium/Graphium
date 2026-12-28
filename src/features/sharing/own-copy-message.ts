// 自分の共有コピーへの操作の行き先が決まらないときの文言。

import { t } from "../../i18n";
import { findSharedFolderByRoot, sharedFolderLabel } from "../../lib/storage/shared/config";
import { decideOwnCopyRoot, type OwnCopyDecision } from "./shared-library-store";

export function ownCopyBlockedMessage(
  decision: OwnCopyDecision,
  /** 他の人の共有物。共有の解除は作者にしかできないので、案内を変える */
  options: { others?: boolean } = {},
): string {
  if ("reason" in decision && decision.reason === "unregistered") return t("share.failed.folderUnregistered");
  if (!("reason" in decision) || decision.reason !== "elsewhere") return t("share.failed.folderUnreachable");
  const folder = decision.folders
    .map((root) => sharedFolderLabel(findSharedFolderByRoot(root) ?? { name: "", root }))
    .join(", ");
  return t(options.others ? "share.failed.otherFolderNotMine" : "share.failed.otherFolder", { folder });
}

/**
 * 共有の書き込み先が決まらなかった（resolveShareTarget が null）ときの文言。
 * 一覧は読み終えている前提（resolveShareTarget / ensureSharedEntryRoots の後に呼ぶ）
 */
export function shareTargetFailureMessage(existingSharedId: string | null | undefined): string {
  if (existingSharedId) {
    const decision = decideOwnCopyRoot(existingSharedId, undefined, { remember: false });
    if (!decision.root) return ownCopyBlockedMessage(decision);
  }
  return t("share.failed.folderUnreachable");
}

/** 選んだ先でないフォルダに写しがあったとき（共有先の小窓に添える） */
export function copyElsewhereNotice(roots: readonly string[]): string {
  const folder = roots
    .map((root) => sharedFolderLabel(findSharedFolderByRoot(root) ?? { name: "", root }))
    .join(", ");
  return t("share.folder.copyElsewhere", { at: folder, pick: folder });
}
