// shared root から全 type の SharedEntry を一括読み出す（Phase 2c-Library）。
//
// 設計判断:
// - 各 type ごとに provider.list を呼び、エラーは type 単位で握りつぶして他 type の表示を維持
// - active な entry のみ（tombstone は除外、provider 側で実装済み）
// - hash 検証は重いので別パス（カードクリック / verify ボタン）で実行する想定。
//   ここでは検証しない

import {
  LocalFolderSharedProvider,
  type SharedEntry,
  type SharedEntryType,
} from "../../lib/storage/shared";
import { findUnreadableIds } from "./unreadable-ids";

const ALL_TYPES: SharedEntryType[] = [
  "note",
  "reference",
  "data-manifest",
  "template",
  "knowledge",
  "report",
  "comment",
  "proposal",
];

export type SharedLibraryLoadResult = {
  /** type ごとのエントリ配列。失敗した type は空配列 + errors に記録 */
  entries: Record<SharedEntryType, SharedEntry[]>;
  /** type 単位のエラーメッセージ */
  errors: Partial<Record<SharedEntryType, string>>;
  /** 形が読めず一覧から外したファイルの数 */
  unreadable?: number;
  /** ファイルとして読めなかったものの id（このフォルダの全 type ぶん。分かる経路だけ） */
  skippedIds?: string[];
  /** id の一覧に入りきらない読み落としがある */
  truncated?: boolean;
  /** 形が読めず外したもの（unreadable に数えた分）のうち、id の分かるもの。1 ファイルにつき 1 要素 */
  unreadableIds?: string[];
};

export async function loadAllSharedEntries(
  root: string,
): Promise<SharedLibraryLoadResult> {
  const provider = new LocalFolderSharedProvider(root);
  const entries: Record<SharedEntryType, SharedEntry[]> = {
    note: [],
    reference: [],
    "data-manifest": [],
    template: [],
    knowledge: [],
    report: [],
    comment: [],
    proposal: [],
  };
  const errors: Partial<Record<SharedEntryType, string>> = {};

  let unreadable = 0;

  const skippedIds = new Set<string>();
  let truncated = false;
  const unreadableIds: string[] = [];

  await Promise.all(
    ALL_TYPES.map(async (type) => {
      try {
        let count = 0;
        const named: string[] = [];
        const list = await provider.list(
          type,
          (id?: string) => {
            count += 1;
            if (id) named.push(id);
          },
          (skips) => {
            for (const id of skips.skippedIds) skippedIds.add(id);
            if (skips.truncated) truncated = true;
          },
        );
        unreadable += count;
        // どの共有物の話かを特定する（分からない分は、呼び出し側がフォルダ単位で扱う）
        unreadableIds.push(
          ...(count > named.length ? (await findUnreadableIds(root, type)).slice(0, count) : named),
        );
        // updated_at 降順
        list.sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""));
        entries[type] = list;
      } catch (e) {
        errors[type] = e instanceof Error ? e.message : String(e);
      }
    }),
  );

  return {
    entries,
    errors,
    unreadable,
    ...(skippedIds.size > 0 ? { skippedIds: [...skippedIds] } : {}),
    ...(truncated ? { truncated } : {}),
    ...(unreadableIds.length > 0 ? { unreadableIds } : {}),
  };
}
