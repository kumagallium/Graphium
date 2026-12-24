// 版スナップショット内の素材参照の走査。
//
// 版は listFiles() を通らないため media-index の usedIn スキャンの対象外で、
// 「ライブノートからは消えたが版の中には残っている」素材は usedIn が空に見える。
// 素材の削除ダイアログを開いたときにこの関数をオンデマンドで呼び、版内の参照を
// 集計する（版は手動作成で数が少ない前提。常時追跡はせず削除時だけ数える）。

import type { StorageProvider } from "../../lib/storage/types";
import { listSnapshots, loadSnapshot } from "./snapshot-store";
import {
  collectAssetUsage,
  isReferencedByDocRefs,
  type MediaIndexEntry,
} from "../asset-browser/media-index";

export type SnapshotAssetReference = {
  noteId: string;
  snapshotId: string;
  version: number;
  label?: string;
};

/**
 * 素材（fileId + 表示 URL）を参照している版スナップショットを、素材の fileId ごとに返す。
 * 素材が何件でも、版は 1 回ずつしか読まない。
 *
 * 照合は usedIn スキャンと同じ 2 系統:
 * - ブロック参照: ブロックの props.url / インラインリンク href と asset.url の一致
 * - doc-level 参照: sourcePdfFileId / sourceDocumentFileId / citedAssetFileIds /
 *   sourceTextFileId / "url:" 系と asset の一致（isReferencedByDocRefs）
 *
 * 読み取りの失敗は例外にする（「参照なし」と取り違えると、使っている素材を確かめずに消す）。
 */
export async function findSnapshotsReferencingAssets(
  provider: StorageProvider,
  noteIds: string[],
  assets: Pick<MediaIndexEntry, "fileId" | "type" | "url">[],
): Promise<Map<string, SnapshotAssetReference[]>> {
  const found = new Map<string, SnapshotAssetReference[]>();
  if (assets.length === 0) return found;
  // readAppData は読めなかったときも null を返すので、失敗を投げる読み方があれば使う
  const reader = provider.readAppDataStrict
    ? ({ readAppData: (key: string) => provider.readAppDataStrict!(key) } as StorageProvider)
    : provider;
  for (const noteId of noteIds) {
    const metas = await listSnapshots(reader, noteId);
    for (const meta of metas) {
      const doc = await loadSnapshot(reader, meta.id);
      if (!doc) continue;
      const { mediaMap: blockUrls, docRefIds } = collectAssetUsage(noteId, doc, { nullishBlocksOnly: true });
      for (const asset of assets) {
        if (!blockUrls.has(asset.url) && !isReferencedByDocRefs(asset, docRefIds)) continue;
        const refs = found.get(asset.fileId) ?? [];
        refs.push({ noteId, snapshotId: meta.id, version: meta.version, label: meta.label });
        found.set(asset.fileId, refs);
      }
    }
  }
  return found;
}

/** 素材 1 件を参照している版スナップショットの一覧 */
export async function findSnapshotsReferencingAsset(
  provider: StorageProvider,
  noteIds: string[],
  asset: Pick<MediaIndexEntry, "fileId" | "type" | "url">,
): Promise<SnapshotAssetReference[]> {
  const found = await findSnapshotsReferencingAssets(provider, noteIds, [asset]);
  return found.get(asset.fileId) ?? [];
}
