// まとめて共有の書き出し先と、始める前の下調べ（共有先に無い資料・別フォルダへの引用）。

import type { GraphiumDocument } from "../../lib/document-types";
import { isNewerDocumentVersion } from "../../lib/document-version-gate";
import { getBlobRoot, getSharedFolders } from "../../lib/storage/shared/config";
import type { BulkShareDeps, BulkShareTarget } from "./bulk-share";
import { findCrossFolderCitations, type CrossFolderCitation } from "./cross-folder";
import { decideOwnCopyRoot, ensureSharedEntryRoots } from "./shared-library-store";
import { findOwnCopyByContent, hasUnreadableElsewhere, probeSharedCopy, type OwnSharedRef, type ShareTarget } from "./share-target";
import { findSourcesToHide, reloadEntryRootsOnce } from "./share-source-choice";

type PlanDeps = Pick<BulkShareDeps, "root" | "blobRoot" | "loadNote" | "loadKnowledge">;

/**
 * 一括共有の 1 件ぶんの書き込み先。新規は deps の既定の共有先、
 * 既に sharedRef があるもの（自分の共有コピーの更新）はそのコピーがあるフォルダ。
 * 共有をやめた後などでどのフォルダにも無いものは、新規と同じく deps の共有先
 * （一括共有の画面で利用者が見て選んだ置き場）。
 * 居場所が決まらないときは null（書かずに失敗させる）。
 */
export function targetFor(
  deps: Pick<BulkShareDeps, "root" | "blobRoot">,
  existingSharedId: string | undefined,
): ShareTarget | null {
  if (!existingSharedId) return { root: deps.root, blobRoot: deps.blobRoot ?? null };
  const decision = decideOwnCopyRoot(existingSharedId, deps.root);
  const root =
    decision.root ?? ("reason" in decision && decision.reason === "unplaced" ? deps.root : null);
  return root ? withBlobRoot(deps, root) : null;
}

function withBlobRoot(deps: Pick<BulkShareDeps, "root" | "blobRoot">, root: string): ShareTarget {
  return { root, blobRoot: root === deps.root ? deps.blobRoot ?? null : getBlobRoot(root) };
}

/** 一括共有の 1 件の行き先。"unverified" は、写しがあるか確かめられないので書かない */
export type BulkDest = (ShareTarget & { gone?: boolean }) | "unverified" | null;

/**
 * targetFor に、控えの無い共有コピーを中身で見分ける段と、行き先の写しを 1 件読みで確かめる段を足したもの。
 * 行き先に写しが無ければ、画面で選んだ共有先へ初めての共有として書く（gone）。
 * ほかのフォルダに写しが見えるときは、どちらにも黙って書かない（null）
 */
export async function resolveBulkTarget(
  deps: Pick<BulkShareDeps, "root" | "blobRoot">,
  existing: OwnSharedRef | undefined,
): Promise<BulkDest> {
  let dest = targetFor(deps, existing?.id);
  if (!dest) {
    const root = await findOwnCopyByContent(existing);
    dest = root ? withBlobRoot(deps, root) : null;
  }
  if (!existing || !dest) return dest;
  const states = await probeSharedCopy(existing, [...getSharedFolders().map((f) => f.root), deps.root, dest.root]);
  if (states.get(dest.root) !== "absent") return dest;
  if (states.get(deps.root) === "present") return withBlobRoot(deps, deps.root);
  if ([...states.values()].includes("present")) return null;
  if (hasUnreadableElsewhere(states, deps.root)) return "unverified";
  return { ...withBlobRoot(deps, deps.root), gone: true };
}

/** 参照先を開く（ノート → ナレッジの順） */
export function bulkLoadDoc(deps: PlanDeps): (id: string) => Promise<GraphiumDocument | null> {
  return async (id) =>
    (await deps.loadNote(id).catch(() => null)) ?? (await deps.loadKnowledge(id).catch(() => null));
}

type PlannedDoc = { id: string; doc: GraphiumDocument; root: string };

async function loadPlannedDocs(targets: BulkShareTarget[], deps: PlanDeps): Promise<PlannedDoc[]> {
  const out: PlannedDoc[] = [];
  for (const target of targets) {
    if (target.kind === "media") continue;
    try {
      const doc =
        target.kind === "knowledge" ? await deps.loadKnowledge(target.id) : await deps.loadNote(target.id);
      // 新しい版のページは共有されないので、共有先にあるとはみなさない
      if (!doc || isNewerDocumentVersion(doc)) continue;
      const dest = await resolveBulkTarget(deps, doc.sharedRef);
      if (dest && dest !== "unverified") out.push({ id: target.id, doc, root: dest.root });
    } catch {
      // 読めないものは共有の段で失敗になる
    }
  }
  return out;
}

/** 共有先ごとの、この回に出す予定のノート・ナレッジの id（共有できるとは限らない） */
export async function collectPeerIds(
  targets: BulkShareTarget[],
  deps: PlanDeps,
): Promise<Map<string, Set<string>>> {
  await ensureSharedEntryRoots();
  const peers = new Map<string, Set<string>>();
  for (const p of await loadPlannedDocs(targets, deps)) {
    const set = peers.get(p.root) ?? new Set<string>();
    set.add(p.id);
    peers.set(p.root, set);
  }
  return peers;
}

export type BulkShareInspection = {
  /** 共有先に無い資料を持つ件数 */
  docsWithUnshared: number;
  /** 共有先と違うフォルダにあるものの引用（全件の合計） */
  crossFolder: CrossFolderCitation[];
};

/** 確認画面に出すための下調べ。共有はしない */
export async function inspectBulkShare(
  targets: BulkShareTarget[],
  deps: PlanDeps,
): Promise<BulkShareInspection> {
  await ensureSharedEntryRoots();
  const planned = await loadPlannedDocs(targets, deps);
  // 共有の記録はあるのに写しが見当たらない資料を確かめる読み直しは、下調べ 1 回につき 1 回
  const reloadEntryRoots = reloadEntryRootsOnce();
  let docsWithUnshared = 0;
  const cross = new Map<string, CrossFolderCitation>();
  for (const p of planned) {
    const peerIds = new Set(planned.filter((q) => q.root === p.root).map((q) => q.id));
    const found = await findSourcesToHide(p.doc, p.root, {
      selfIds: [p.id],
      peerIds,
      loadDoc: bulkLoadDoc(deps),
      reloadEntryRoots,
    });
    if (found.size > 0) docsWithUnshared++;
    for (const c of findCrossFolderCitations(p.doc, p.root)) {
      const prev = cross.get(c.root);
      cross.set(c.root, prev ? { ...prev, count: prev.count + c.count } : c);
    }
  }
  return { docsWithUnshared, crossFolder: [...cross.values()] };
}
