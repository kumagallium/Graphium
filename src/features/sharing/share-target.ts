// 共有の書き込み先を決める（共有フォルダが複数あるときの規則を 1 か所に閉じる）。
//
// - 新しく共有する（既存の共有コピーが無い）→ 既定の共有先とその大きなファイルの置き場
// - 自分の共有コピーを更新する → そのコピーがあるフォルダ（resolveOwnCopyRoot）。
//   行き先が決まらないときは null（書かずに失敗させる。文言は own-copy-message.ts）

import { LocalFolderSharedProvider } from "../../lib/storage/shared";
import { getBlobRoot, getSharedFolders, getSharedRoot } from "../../lib/storage/shared/config";
import { matchesRecordedShare } from "../../lib/storage/shared/hash";
import { getOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import {
  decideOwnCopyRoot,
  ensureSharedEntryRoots,
  getSharedLibrarySnapshot,
  isSharedCopyGone,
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

/** 単発の共有を、押した時点でどう進めるか */
export type SharePlan =
  /** 書かずに共有先の小窓を出す */
  | { kind: "confirm" }
  /** 行き先が決まらない（理由は shareTargetFailureMessage） */
  | { kind: "blocked" }
  /** asFirst: 共有先から見ると初めての共有（知らせも初回の文にする） */
  | { kind: "write"; target: ShareTarget; asFirst: boolean };

/**
 * ノート・ナレッジ・素材の共有の分岐。chosenRoot は小窓で選んで押したときだけ渡す。
 * 手元の記録だけを頼りに黙って書くと、やめた共有が戻るので、写しが見えないときは確かめる
 */
export async function planShare(existing: OwnSharedRef | null | undefined, chosenRoot?: string): Promise<SharePlan> {
  if (!existing) {
    if (!chosenRoot && getSharedFolders().length > 1) return { kind: "confirm" };
    const target = await resolveShareTarget(undefined, chosenRoot);
    return target ? { kind: "write", target, asFirst: true } : { kind: "blocked" };
  }
  // 前に読んだ後に外された写しを「ある」と思わないよう、直前に読み直す
  await reloadSharedLibrary();
  const gone = isSharedCopyGone(existing.id);
  if (!chosenRoot && (await isOwnCopyUnplaced(existing.id))) return { kind: "confirm" };
  // 写しがどこにも無いものを出し直すときは、画面で選んだフォルダへ（控えより選択を優先する）
  const target =
    gone && chosenRoot
      ? { root: chosenRoot, blobRoot: getBlobRoot(chosenRoot) }
      : await resolveShareTarget(existing, chosenRoot);
  if (!target) return { kind: "blocked" };
  if (!chosenRoot && !hasListedCopy(getSharedLibrarySnapshot().entryRoots, existing.id)) return { kind: "confirm" };
  return { kind: "write", target, asFirst: gone };
}
