// shared エントリを tombstone 化する（誤共有リカバリ、Phase 2c）。
//
// 設計:
// - author 本人にしか実行できない（provider 側で email 一致チェック）
// - tombstone 後も body は残らないが、`status="unshared"` として _meta/tombstones に保管
// - `extra.blobs` を持つ entry（素材 manifest だけでなく、auto-blob でメディアを
//   持ち出したノート・テンプレートも該当）は、参照していた blob を
//   **reference-counted GC** で削除する。他の active な entry が同じ hash を
//   参照していなければ blob 本体も消す。
//   なぜ type で絞らないか: blob は content-addressed なので、同じ画像を
//   ノートとテンプレートで共有すると hash が一致する。片方の type だけ数えると
//   「まだ使われている blob を消す」か「永久に残す」かのどちらかになる。
// - 更新で本文から外れた blob は、その場で片付ける（releaseBlobs）。片付けきれなかった・
//   前の版がまだ指している分は、封筒の extra.retiredBlobs に残し、次の更新・共有解除で試し直す
// - ローカル側の sharedRef 削除は呼び出し側で行う（ノート編集状態を直接触らないため）
//
// 設計詳細: docs/internal/team-shared-storage-design.md §3 Unshare

import type { AuthorIdentity } from "../document-provenance/types";
import {
  LocalFolderSharedProvider,
  LocalFolderBlobProvider,
  type SharedEntry,
  type SharedEntryType,
  type BlobRef,
} from "../../lib/storage/shared";

/**
 * blob を参照しうる entry type。GC の参照数え上げはこの範囲を全部見る。
 * - data-manifest: 素材共有（share-media）
 * - note: ノート共有の auto-blob（share-note）
 * - template: テンプレート共有の auto-blob（share-template）
 * - proposal: 変更の提案（share-proposal）。auto-blob の extra.blobs に加えて
 *   基準版の本文を置いた extra.baseRef も blob を指す
 * - knowledge: ナレッジのページの auto-blob（share-knowledge）
 * 他の type（reference / report）は現状 extra.blobs を書かない。
 * 書くようになったらここに足すこと（漏れると参照中の blob を消す事故になる）。
 */
const BLOB_REFERENCING_TYPES: SharedEntryType[] = [
  "data-manifest",
  "note",
  "template",
  "proposal",
  "knowledge",
];

export type UnshareEntryOptions = {
  /** Settings の shared root */
  root: string;
  /** Settings 登録済みの AuthorIdentity（必須） */
  author: AuthorIdentity;
  /** blob GC を行うための blob root（任意。未設定なら GC しない） */
  blobRoot?: string;
};

export type UnshareEntryResult =
  | {
      ok: true;
      /** GC で削除した blob hash 群（blob を持たない entry では空） */
      deletedBlobs: string[];
      /** 他 entry からまだ参照されているため残した blob hash 群 */
      retainedBlobs: string[];
    }
  | { ok: false; error: string };

function blobHashOf(value: unknown): string | null {
  if (value && typeof value === "object" && typeof (value as BlobRef).hash === "string") {
    return (value as BlobRef).hash;
  }
  return null;
}

/**
 * entry が指している blob の hash を全部集める。
 *
 * 数える側と消す側で同じ関数を使うのが要点。片方だけに新しい参照フィールドを
 * 足すと「まだ使われている blob を消す」事故になるので、参照は必ずここに集約する。
 * - extra.blobs: 素材共有と auto-blob（ノート / テンプレート / 提案）
 * - extra.baseRef: 提案の基準版本文（content-addressed なので、同じ基準版から
 *   出た複数の提案が同じ hash を指す。数え漏らすと他人の提案の基準版が消える）
 */
export function extractBlobHashes(entry: SharedEntry): string[] {
  const extra = (entry.extra ?? {}) as Record<string, unknown>;
  const hashes: string[] = [];
  if (Array.isArray(extra.blobs)) {
    for (const b of extra.blobs) {
      const hash = blobHashOf(b);
      if (hash) hashes.push(hash);
    }
  }
  const baseHash = blobHashOf(extra.baseRef);
  if (baseHash) hashes.push(baseHash);
  return hashes;
}

/**
 * 封筒の extra.retiredBlobs（本文から外れたが、置き場から消せたと確かめていない hash）。
 * 参照としては数えない（数えると、いつまでも消えない）
 */
export function retiredBlobHashes(entry: SharedEntry): string[] {
  const raw: unknown = (entry.extra as Record<string, unknown> | undefined)?.retiredBlobs;
  return Array.isArray(raw) ? raw.filter((h): h is string => typeof h === "string" && h.length > 0) : [];
}

/** previous が指していた（指していたまま未処理だった）もののうち、next が指さない hash */
export function droppedBlobHashes(previous: SharedEntry, next: SharedEntry): string[] {
  const kept = new Set(extractBlobHashes(next));
  return [...new Set([...extractBlobHashes(previous), ...retiredBlobHashes(previous)])].filter(
    (h) => !kept.has(h),
  );
}

/** extra.retiredBlobs を hashes にした写し。空なら欄を持たない */
export function withRetiredBlobs(entry: SharedEntry, hashes: readonly string[]): SharedEntry {
  const extra: Record<string, unknown> = { ...(entry.extra ?? {}) };
  delete extra.retiredBlobs;
  if (hashes.length > 0) extra.retiredBlobs = [...hashes];
  return { ...entry, extra };
}

/** 受け付け中のノートの前の版が指す hash。読めなければ例外 */
async function versionBlobHashes(provider: LocalFolderSharedProvider, id: string): Promise<string[]> {
  const out: string[] = [];
  for (const name of await provider.listVersions(id)) {
    out.push(...extractBlobHashes((await provider.readVersion(id, name)).entry));
  }
  return out;
}

/**
 * hashes のうち、共有フォルダのどの共有物も前の版も指していないものを置き場から消す。
 * 数え漏れがありうる（読めないものがある）ときは何も消さない（残すほうが安全）
 */
export async function releaseBlobs(
  provider: LocalFolderSharedProvider,
  blobRoot: string,
  hashes: readonly string[],
): Promise<{ deletedBlobs: string[]; retainedBlobs: string[] }> {
  const all = [...new Set(hashes)];
  const keepAll = { deletedBlobs: [], retainedBlobs: all };
  if (all.length === 0) return keepAll;
  const stillReferenced = new Set<string>();
  let complete = true;
  for (const type of BLOB_REFERENCING_TYPES) {
    try {
      const entries = await provider.list(type, () => {
        complete = false;
      });
      for (const e of entries) {
        for (const h of extractBlobHashes(e)) stillReferenced.add(h);
        // 前の版を持つのはノートだけ
        if (type === "note") {
          for (const h of await versionBlobHashes(provider, e.id)) stillReferenced.add(h);
        }
      }
    } catch {
      complete = false;
    }
  }
  if (!complete) return keepAll;

  const blobProvider = new LocalFolderBlobProvider(blobRoot);
  const deletedBlobs: string[] = [];
  const retainedBlobs: string[] = [];
  for (const hash of all) {
    if (stillReferenced.has(hash)) {
      retainedBlobs.push(hash);
      continue;
    }
    try {
      await blobProvider.delete(hash);
      deletedBlobs.push(hash);
    } catch {
      // 個別の delete 失敗は致命ではない（blob だけ残る）。続行
      retainedBlobs.push(hash);
    }
  }
  return { deletedBlobs, retainedBlobs };
}

/**
 * 指定 entry を tombstone 化し、参照されなくなった blob も GC する。
 */
export async function unshareEntry(
  sharedId: string,
  options: UnshareEntryOptions,
): Promise<UnshareEntryResult> {
  try {
    const provider = new LocalFolderSharedProvider(options.root, {
      email: options.author.email,
    });

    // 削除前にエントリを読み、blob を参照していれば hash を控えておく。
    // type では絞らない（ノート・テンプレートも auto-blob で extra.blobs を持つ）
    let blobHashesToCheck: string[] = [];
    try {
      const { entry } = await provider.read(sharedId);
      // 更新で外れて残っている分も試し直す。同じ hash を 2 通りで指していることがあるので畳む
      blobHashesToCheck = [...new Set([...extractBlobHashes(entry), ...retiredBlobHashes(entry)])];
      // 前の版は共有解除で消えるので、指していた分を消す前に控える
      if (entry.type === "note") {
        const older = await versionBlobHashes(provider, sharedId).catch(() => []);
        blobHashesToCheck = [...new Set([...blobHashesToCheck, ...older])];
      }
    } catch {
      // 読み出せない（既に消えている等）場合は GC せず削除のみ試行
    }

    await provider.delete(sharedId);

    const { deletedBlobs, retainedBlobs } =
      blobHashesToCheck.length > 0 && options.blobRoot
        ? await releaseBlobs(provider, options.blobRoot, blobHashesToCheck)
        : { deletedBlobs: [], retainedBlobs: [] };

    return { ok: true, deletedBlobs, retainedBlobs };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
