// URL ブックマークを team-shared storage に共有する（Phase 2b-media-url）。
//
// 設計:
// - SharedEntry.type = "reference"。design doc §2 で reference は
//   「DOI、書誌情報、ローカル / 外部 PDF への参照」を扱う。
// - URL ブックマークはバイト列を持たないため blob 不使用。body はメタデータ JSON。
// - 同じ fileId（= URL ブックマークの内部 ID）の再 Share は同 SharedEntry id を維持。
//
// 設計詳細: docs/internal/team-shared-storage-design.md §3 Share アクション

import { noteSharedCopyWritten } from "./shared-library-store";
import type { AuthorIdentity } from "../document-provenance/types";
import type {
  MediaIndexEntry,
  MediaSharedRef,
} from "../asset-browser/media-index";
import {
  LocalFolderSharedProvider,
  newSharedId,
  computeSharedEntryHash,
  type SharedEntry,
} from "../../lib/storage/shared";
import { isPlaceUrl } from "../linked-files/link-url";
import { updateOwnCopyRoot } from "../../lib/storage/shared/own-copy-root";
import { appendHistory, existingEntryForUpdate } from "./share-history";
import { carryUnknownEntryFields } from "./entry-unknown-fields";

export type ShareReferenceOptions = {
  /** Settings の shared root */
  sharedRoot: string;
  /** Settings 登録済みの AuthorIdentity（必須） */
  author: AuthorIdentity;
  /** ユーザーが入力したタイトル（未指定なら entry.name を使用） */
  title?: string;
  /** ユーザーが入力した説明（任意。urlMeta.description より優先） */
  description?: string;
  /**
   * 共有した時点の実効フォルダ（素材ギャラリーが表示しているもの ＝
   * 自分で付けた分 ∪ 貼ったノート由来）。ノート共有の extra.noteContexts と同型で、
   * 共有ライブラリの表でも同じ「フォルダ」列で絞り込めるようにする（鏡の原則）。
   */
  noteContexts?: string[];
};

export type ShareReferenceResult =
  | {
      ok: true;
      sharedRef: MediaSharedRef;
      isUpdate: boolean;
    }
  | { ok: false; error: string };

/**
 * URL ブックマークを reference SharedEntry として共有する。blob root は不要。
 */
export async function shareReference(
  entry: MediaIndexEntry,
  options: ShareReferenceOptions,
): Promise<ShareReferenceResult> {
  try {
    if (entry.type !== "url") {
      return {
        ok: false,
        error: "shareReference is only for URL bookmarks. Use shareMedia for files.",
      };
    }
    if (!entry.url) {
      return { ok: false, error: "URL bookmark has no url" };
    }
    // リンクした素材（置き場のファイル）は共有の対象外。受け取った側が Web の URL として開こうとするため
    if (isPlaceUrl(entry.url)) {
      return { ok: false, error: "Linked files in a data place cannot be shared." };
    }

    const isUpdate = !!entry.sharedRef;
    const id = entry.sharedRef?.id ?? newSharedId();
    const now = new Date().toISOString();
    const title = options.title?.trim() || entry.name;
    const description = options.description?.trim() || entry.urlMeta?.description;

    // body は URL メタデータの JSON。受け取り側はこれを decode して bookmark を復元できる。
    //
    // og:image は載せない。remote URL のまま共有フォルダに流すと、受け取った側が
    // カードを描くたびに publisher（多くは CDN・計測ドメイン）へ GET が飛ぶ
    // ——「チームの誰がいつその資料を見たか」を配信元に配る経路になる。
    // 画像は各自の端末でローカルにキャッシュし直す（url があれば復元できる）。
    const referenceBody = {
      url: entry.url,
      title,
      domain: entry.urlMeta?.domain,
      description,
    };
    const body = new TextEncoder().encode(JSON.stringify(referenceBody));

    const provider = new LocalFolderSharedProvider(options.sharedRoot, {
      email: options.author.email,
    });
    // 再共有なら旧版の hash を history に積む（上書き前に読む）
    const existingEntry = await existingEntryForUpdate(provider, id, isUpdate);
    const history = appendHistory(existingEntry);

    const builtEntry: SharedEntry = {
      id,
      type: "reference",
      author: options.author,
      created_at: entry.sharedRef?.sharedAt ?? now,
      updated_at: now,
      hash: "", // provider.write が再計算する
      prov: { derived_from: [] },
      ...(history ? { history } : {}),
      extra: {
        title,
        url: entry.url,
        domain: entry.urlMeta?.domain ?? null,
        description: description ?? null,
        // 再共有も同じ経路を通るので、共有側のフォルダは常に上書きされる
        noteContexts: options.noteContexts ?? [],
      },
    };

    // 共有側の封筒に既にあった、この版が知らない欄（封筒の直下・prov・extra）を保つ
    const baseSharedEntry = carryUnknownEntryFields(builtEntry, existingEntry);

    const hash = await computeSharedEntryHash(baseSharedEntry, body);
    await provider.write(baseSharedEntry, body);
    noteSharedCopyWritten(id);
    // 出し先を選び直して書いたときは、控えもそこに合わせる
    if (isUpdate) updateOwnCopyRoot(id, options.sharedRoot);

    const sharedRef: MediaSharedRef = {
      id,
      type: "reference",
      sharedAt: now,
      hash,
    };

    return { ok: true, sharedRef, isUpdate };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
