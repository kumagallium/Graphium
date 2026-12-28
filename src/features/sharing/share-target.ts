// 共有の書き込み先を決める（共有フォルダが複数あるときの規則を 1 か所に閉じる）。
//
// - 新しく共有する（既存の共有コピーが無い）→ 既定の共有先とその大きなファイルの置き場
// - 自分の共有コピーを更新する → そのコピーがあるフォルダ（resolveOwnCopyRoot）。
//   行き先が決まらないときは null（書かずに失敗させる。文言は own-copy-message.ts）

import { LocalFolderSharedProvider } from "../../lib/storage/shared";
import { getBlobRoot, getSharedRoot } from "../../lib/storage/shared/config";
import { matchesRecordedShare } from "../../lib/storage/shared/hash";
import { getOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import {
  decideOwnCopyRoot,
  ensureSharedEntryRoots,
  getSharedLibrarySnapshot,
  reloadSharedLibrary,
  sharedRootsHolding,
  type OwnCopyDecision,
} from "./shared-library-store";
import { hasListedCopy } from "./folder-share-plan";

export type ShareTarget = {
  root: string;
  blobRoot: string | null;
};

/** 手元が覚えている自分の共有コピー（ノート・ナレッジ・素材の sharedRef。hash は最後に出したときの値） */
export type OwnSharedRef = { id: string; hash?: string; bodyHash?: string };

/**
 * 出した先の控えが無い共有コピー（控えを始める前の版で共有したもの）を、中身で見分ける。
 *
 * ほかの共有フォルダが読めない間は、1 か所に見えていても id だけでは自分の出した先と言い切れない。
 * そこにある中身のハッシュが手元の記録と同じなら、自分が最後に出したものと分かるので、そのフォルダを返す。
 * 控えがあるとき・決められない理由がほかにあるとき・一致しないときは null
 */
export async function findOwnCopyByContent(ref: OwnSharedRef | null | undefined): Promise<string | null> {
  if (!ref || getOwnCopyRoot(ref.id) !== null) return null;
  const decision = decideOwnCopyRoot(ref.id, undefined, { remember: false });
  if (decision.root !== null || decision.reason !== "unreadable") return null;
  const [root, ...more] = sharedRootsHolding(ref.id);
  if (!root || more.length > 0) return null;
  try {
    const { entry, body } = await new LocalFolderSharedProvider(root).read(ref.id);
    return (await matchesRecordedShare(ref, entry, body)) ? root : null;
  } catch {
    return null;
  }
}

/** 利用者に置き場を選んでもらえば書ける決定か */
export function needsNewPlace(decision: OwnCopyDecision): boolean {
  return "reason" in decision && (decision.reason === "unplaced" || decision.reason === "unregistered");
}

/**
 * 自分の共有コピーの置き場を選び直す必要があるか（共有フォルダが 2 件以上で共有をやめた後の
 * 再共有、出した先のフォルダが登録から外れた）。初回共有は false。
 */
export async function isOwnCopyUnplaced(existingSharedId?: string | null): Promise<boolean> {
  if (!existingSharedId) return false;
  await ensureSharedEntryRoots();
  return needsNewPlace(decideOwnCopyRoot(existingSharedId, undefined, { remember: false }));
}

/** 出した先の共有フォルダが登録から外れているか（選ぶ画面で理由を伝え、1 件でも示すため） */
export function isOwnCopyFolderUnregistered(existingSharedId?: string | null): boolean {
  if (!existingSharedId) return false;
  const decision = decideOwnCopyRoot(existingSharedId, undefined, { remember: false });
  return "reason" in decision && decision.reason === "unregistered";
}

/**
 * @param existing 自分の共有コピー（初回共有なら省く）。id だけを渡すと、中身では見分けない
 * @returns 書き込み先。共有先が未設定、または書き込み先が決まらないとき null
 */
export async function resolveShareTarget(
  existing?: OwnSharedRef | string | null,
  /** 利用者が選んだ共有フォルダ。初回共有（省くと既定の共有先）と、置き場を選び直すときだけ使う */
  chosenRoot?: string | null,
): Promise<ShareTarget | null> {
  if (!existing) {
    const root = chosenRoot || getSharedRoot();
    return root ? { root, blobRoot: getBlobRoot(root) } : null;
  }
  // 居場所を引く前に一覧を読み終えておく（起動直後に既定の共有先へ二重作成しないため）
  await ensureSharedEntryRoots();
  const ref = typeof existing === "string" ? { id: existing } : existing;
  const decision = decideOwnCopyRoot(ref.id, getSharedRoot());
  const root =
    decision.root ?? (needsNewPlace(decision) ? chosenRoot : null) ?? (await findOwnCopyByContent(ref));
  return root ? { root, blobRoot: getBlobRoot(root) } : null;
}

/**
 * 確認の小窓を通さない更新（押すだけで書く）の行き先。直前に読み直し、写しが見えないときは
 * "confirm"（書かずに確かめる）。手元の記録だけを頼りに書くと、やめた共有が黙って戻る。
 * @returns 行き先が決まらないときは null
 */
export async function resolveSilentUpdateTarget(existing: OwnSharedRef): Promise<ShareTarget | "confirm" | null> {
  await reloadSharedLibrary();
  if (await isOwnCopyUnplaced(existing.id)) return "confirm";
  const target = await resolveShareTarget(existing);
  if (!target) return null;
  return hasListedCopy(getSharedLibrarySnapshot().entryRoots, existing.id) ? target : "confirm";
}
