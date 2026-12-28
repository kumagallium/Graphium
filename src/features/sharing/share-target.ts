// 共有の書き込み先を決める（共有フォルダが複数あるときの規則を 1 か所に閉じる）。
//
// - 新しく共有する（既存の共有コピーが無い）→ 既定の共有先とその大きなファイルの置き場
// - 自分の共有コピーを更新する → そのコピーがあるフォルダ（resolveOwnCopyRoot）。
//   行き先が決まらないときは null（書かずに失敗させる。文言は own-copy-message.ts）

import { LocalFolderSharedProvider, type SharedEntryType } from "../../lib/storage/shared";
import { TYPE_TO_FOLDER, type SharedCopyState } from "../../lib/storage/shared/local-folder";
import { getBlobRoot, getSharedFolders, getSharedRoot } from "../../lib/storage/shared/config";
import { matchesRecordedShare } from "../../lib/storage/shared/hash";
import { getOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import {
  decideOwnCopyRoot,
  ensureSharedEntryRoots,
  isSharedCopyGone,
  sharedRootsHolding,
  type OwnCopyDecision,
} from "./shared-library-store";

export type ShareTarget = {
  root: string;
  blobRoot: string | null;
};

/** 手元が覚えている自分の共有コピー（ノート・ナレッジ・素材の sharedRef。hash は最後に出したときの値） */
export type OwnSharedRef = { id: string; type?: SharedEntryType; hash?: string; bodyHash?: string };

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

/** 共有フォルダごとに、この共有物の 1 件だけを確かめる。種類の分からない古い記録は全種類を見る */
export async function probeSharedCopy(
  existing: OwnSharedRef,
  roots: readonly string[],
): Promise<Map<string, SharedCopyState>> {
  const types = existing.type ? [existing.type] : (Object.keys(TYPE_TO_FOLDER) as SharedEntryType[]);
  const out = new Map<string, SharedCopyState>();
  await Promise.all(
    [...new Set(roots)].map(async (root) => {
      const provider = new LocalFolderSharedProvider(root);
      const states = await Promise.all(types.map((type) => provider.probe(type, existing.id)));
      out.set(
        root,
        states.includes("present") ? "present" : states.includes("unreadable") ? "unreadable" : "absent",
      );
    }),
  );
  return out;
}

const registeredRoots = () => getSharedFolders().map((f) => f.root);

/** chosen のほかに、写しがあるか確かめられない登録フォルダがあるか */
export function hasUnreadableElsewhere(states: ReadonlyMap<string, SharedCopyState>, chosen: string): boolean {
  return registeredRoots().some((root) => root !== chosen && states.get(root) === "unreadable");
}

/**
 * 出し直すときに最初に選んでおく共有フォルダ。前の出し先が分かればそこ。分からず 2 件以上なら
 * 選ばない（黙って別の範囲にしないため、利用者が選ぶまで押せない）
 */
export function reshareInitialRoot(sharedId: string): string | null {
  const roots = registeredRoots();
  const previous = getOwnCopyRoot(sharedId);
  if (previous && roots.includes(previous)) return previous;
  return roots.length > 1 ? null : getSharedRoot();
}

/** 「別の共有フォルダへ移す」を書く直前に、移す元の写しを確かめる */
export async function probeMoveSource(existing: OwnSharedRef, fromRoot: string): Promise<SharedCopyState> {
  return (await probeSharedCopy(existing, [fromRoot])).get(fromRoot)!;
}

/** 単発の共有を、押した時点でどう進めるか */
export type SharePlan =
  /** 書かずに共有先の小窓を出す。foundIn は、選んだ先でないフォルダに写しがあったとき */
  | { kind: "confirm"; foundIn?: string[] }
  /** 行き先が決まらない（理由は shareTargetFailureMessage） */
  | { kind: "blocked" }
  /** 選んだ先に写しが無く、読めないフォルダがあるので、ほかに写しがあるか確かめられない */
  | { kind: "unverified" }
  /** asFirst: 共有先から見ると初めての共有（知らせも初回の文にする） */
  | { kind: "write"; target: ShareTarget; asFirst: boolean };

/**
 * ノート・ナレッジ・素材の共有の分岐。chosenRoot は画面で共有先を見て押したときだけ渡す。
 * 画面で見えている共有先のほかには書かない。押した後の確認で違っていれば、小窓に戻す。
 * 確かめるのは該当の 1 件だけで、一覧は読み直さない
 */
export async function planShare(existing: OwnSharedRef | null | undefined, chosenRoot?: string): Promise<SharePlan> {
  if (!existing) {
    if (!chosenRoot && getSharedFolders().length > 1) return { kind: "confirm" };
    const target = await resolveShareTarget(undefined, chosenRoot);
    return target ? { kind: "write", target, asFirst: true } : { kind: "blocked" };
  }
  if (!chosenRoot) {
    // 画面が未共有に見せているものは、必ず共有先を見せてから書く
    if (isSharedCopyGone(existing.id) || (await isOwnCopyUnplaced(existing.id))) return { kind: "confirm" };
    const target = await resolveShareTarget(existing);
    if (!target) return { kind: "blocked" };
    // 無いと分かったら書かない。読めないときは従来どおり（届かなければ書き込みが失敗する）
    const state = (await probeSharedCopy(existing, [target.root])).get(target.root);
    return state === "absent" ? { kind: "confirm" } : { kind: "write", target, asFirst: false };
  }
  const states = await probeSharedCopy(existing, [...registeredRoots(), chosenRoot]);
  if (states.get(chosenRoot) !== "present") {
    const foundIn = [...states].filter(([, state]) => state === "present").map(([root]) => root);
    if (foundIn.length > 0) return { kind: "confirm", foundIn };
    if (hasUnreadableElsewhere(states, chosenRoot)) return { kind: "unverified" };
  }
  return {
    kind: "write",
    target: { root: chosenRoot, blobRoot: getBlobRoot(chosenRoot) },
    asFirst: states.get(chosenRoot) === "absent",
  };
}

/**
 * 引用や資料の確認の小窓（prepare）を閉じた後、書く直前にもう一度確かめる。
 * 小窓を開いている間に状態が変わっていたら書かない。prepare が null を返したら取りやめ
 */
export async function prepareThenRecheck<T>(
  existing: OwnSharedRef | null | undefined,
  chosenRoot: string | undefined,
  planned: Extract<SharePlan, { kind: "write" }>,
  prepare: () => Promise<T | null>,
): Promise<
  | { kind: "ready"; prepared: T }
  | { kind: "cancelled" }
  | { kind: "stop"; plan: Exclude<SharePlan, { kind: "write" }> }
> {
  const prepared = await prepare();
  if (prepared === null) return { kind: "cancelled" };
  // 初回の共有は、前の写しが無いので確かめ直すものが無い
  if (existing) {
    const now = await planShare(existing, chosenRoot);
    if (now.kind !== "write") return { kind: "stop", plan: now };
    if (now.target.root !== planned.target.root || now.asFirst !== planned.asFirst) {
      return { kind: "stop", plan: { kind: "confirm" } };
    }
  }
  return { kind: "ready", prepared };
}

/** 「別の共有フォルダへ移す」用。移す元の写しを、確認の小窓の前と後（書く直前）に確かめる */
export async function prepareMove<T>(
  existing: OwnSharedRef,
  fromRoot: string,
  prepare: () => Promise<T | null>,
): Promise<{ kind: "ready"; prepared: T } | { kind: "cancelled" } | { kind: "stop"; source: "absent" | "unreadable" }> {
  const before = await probeMoveSource(existing, fromRoot);
  if (before !== "present") return { kind: "stop", source: before };
  const prepared = await prepare();
  if (prepared === null) return { kind: "cancelled" };
  const after = await probeMoveSource(existing, fromRoot);
  if (after !== "present") return { kind: "stop", source: after };
  return { kind: "ready", prepared };
}
