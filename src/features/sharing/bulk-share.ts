// 複数選択したノート / Knowledge / 素材を一括で team-shared storage に共有する。
//
// 設計判断:
// - 逐次処理（並列にしない）。Share は blob 化を伴い 1 件が重く、
//   shared root（NAS 等）への並列書き込みはエラー時の切り分けを難しくする
// - 対象は「保存済みのドキュメント」。エディタで開いている未保存編集は含まれない
// - 既に共有済み（sharedRef あり）のものは同 id 上書き = minor 改訂（Update 扱い）
// - 1 件の失敗で全体を止めない。失敗は結果に集計して UI で見せる
// - 保存書き戻し（sharedRef の永続化）は呼び出し側から注入する。ここで
//   provider を直接触らないのは、docCache / activeDoc への追従（use-file-manager
//   の作法）を呼び出し側の責務として一箇所に保つため

import type { GraphiumDocument } from "../../lib/document-types";
import type { AuthorIdentity } from "../document-provenance/types";
import type { GraphiumIndex } from "../navigation/index-file";
import type {
  MediaIndexEntry,
  MediaSharedRef,
} from "../asset-browser/media-index";
import {
  assetFolderValues,
  type NoteFolderLookup,
} from "../asset-browser/asset-folders";
import { t } from "../../i18n";
import { shareNote } from "./share-note";
import { resolvePlanRowForNote } from "./plan-row-ref";
import { isPlanNote } from "../note-context/reserved-folders";
import { saveSharedNoteLink } from "./shared-note-link";
import { shareKnowledge } from "./share-knowledge";
import { shareMedia } from "./share-media";
import { shareReference } from "./share-reference";
import { isPlaceUrl } from "../linked-files/link-url";
import {
  ensureSharedEntryRoots,
  getSharedLibrarySnapshot,
  resolveOwnCopyRoot,
} from "./shared-library-store";
import { getBlobRoot } from "../../lib/storage/shared/config";
import { crossFolderCitationText, findCrossFolderCitations } from "./cross-folder";
import { collectReferencedSourceIds, resolveUnsharedSourceIds } from "./unshared-sources";

/**
 * 一括共有の 1 件ぶんの書き込み先。新規は deps の既定の共有先、
 * 既に sharedRef があるもの（自分の共有コピーの更新）はそのコピーがあるフォルダ。
 * 届かないフォルダがあって居場所が分からないときは null（書かずに失敗させる）。
 */
function targetFor(
  deps: BulkShareDeps,
  existingSharedId: string | undefined,
  /** この回で書いたエントリの置き場所（一覧の読み直しより新しい） */
  rootsInRun: Readonly<Record<string, string>> = {},
): { root: string; blobRoot: string | null } | null {
  if (!existingSharedId) return { root: deps.root, blobRoot: deps.blobRoot ?? null };
  const root = rootsInRun[existingSharedId] ?? resolveOwnCopyRoot(existingSharedId, deps.root);
  if (!root) return null;
  return { root, blobRoot: root === deps.root ? deps.blobRoot ?? null : getBlobRoot(root) };
}

/** lookup 未指定時の空表。毎回新しい Map を作らないよう共有する */
const EMPTY_NOTE_FOLDER_LOOKUP: NoteFolderLookup = new Map();

export type BulkShareTarget = {
  id: string;
  /** media の id は MediaIndexEntry.fileId */
  kind: "note" | "knowledge" | "media";
};

export type BulkShareItemResult = {
  id: string;
  kind: BulkShareTarget["kind"];
  title: string;
  ok: boolean;
  /** ok のとき: 既存共有の更新だったか */
  isUpdate?: boolean;
  /** ok のとき: 読める写しだけ置けなかった（共有そのものは成功） */
  readableCopyFailed?: boolean;
  error?: string;
};

export type BulkShareSummary = {
  results: BulkShareItemResult[];
  shared: number;
  updated: number;
  failed: number;
  /** 共有はできたが、読める写しだけ置けなかった件数 */
  readableCopyFailed?: number;
  /** リンクした素材（置き場のファイル）は共有の対象外なので飛ばした件数（shared / failed には数えない） */
  skippedLinked?: number;
  /** キャンセルで打ち切った場合 true（results は処理済み分のみ） */
  cancelled: boolean;
};

export type BulkShareDeps = {
  root: string;
  author: AuthorIdentity;
  blobRoot?: string | null;
  /**
   * true のときだけ chats と documentProvenance を共有コピーに残す（既定 false）。
   * ノート / Knowledge にのみ効く（素材は元から本文を持たない）。
   */
  includePrivateHistory?: boolean;
  /**
   * true のとき、単発の共有で聞いている 2 つのことを、聞かずに安全な側へ倒す（フォルダの共有）。
   *   - 共有先に無い資料の題や一節は、共有コピーから外す（「外して共有」と同じ）
   *   - 別の共有フォルダにあるものを引用しているノートは、共有せずに理由を返す
   */
  safeSources?: boolean;
  /** 読める写しの来歴で、つながりの相手の種類と題を引くためのノートの索引（無ければ相手は出ない） */
  noteIndex?: GraphiumIndex | null;
  /** 読める写しの来歴で、素材の名前を引くための素材の索引 */
  mediaIndex?: MediaIndexEntry[] | null;
  /** 保存済みノートを読む（見つからなければ null） */
  loadNote: (id: string) => Promise<GraphiumDocument | null>;
  /** sharedRef 付き doc の書き戻し（docCache / activeDoc 追従込み） */
  saveNote: (id: string, doc: GraphiumDocument) => Promise<void>;
  loadKnowledge: (id: string) => Promise<GraphiumDocument | null>;
  /** false が返ったら保存失敗として扱う（handleSaveWikiFile の契約） */
  saveKnowledge: (id: string, doc: GraphiumDocument) => Promise<boolean>;
  /**
   * 素材インデックスから entry を引く（見つからなければ null）。
   * ノート / Knowledge のように storage から読み直さないのは、素材の共有に
   * 必要な情報（fileId / type / usedIn / sharedRef）が全てインデックス側にあるため。
   * kind: "media" を渡すなら必須。
   */
  loadMedia?: (fileId: string) => Promise<MediaIndexEntry | null> | MediaIndexEntry | null;
  /**
   * 素材の sharedRef 書き戻し。単体経路（MaterialActionsMenu の onSharedRefUpdated）
   * と同じ関数を渡すこと — media index への保存作法を 1 箇所に保つため。
   * kind: "media" を渡すなら必須。
   */
  saveMediaSharedRef?: (
    entry: MediaIndexEntry,
    sharedRef: MediaSharedRef,
  ) => Promise<void> | void;
  /**
   * 素材の実効フォルダを導くための参照表。共有側に載せるフォルダを
   * 素材ギャラリー（と単体共有）が表示している値と一致させるために使う。
   * 未指定ならフォルダ無しで共有する（共有ライブラリの表で空欄になるだけ）。
   */
  noteFolderLookup?: NoteFolderLookup;
  onProgress?: (done: number, total: number, currentTitle: string) => void;
  isCancelled?: () => boolean;
};

/**
 * 素材 1 件を共有する。URL ブックマークはバイト実体を持たないので reference、
 * それ以外は blob 付き data-manifest（単体経路 material-actions-menu と同じ振り分け）。
 */
async function shareOneMedia(
  target: BulkShareTarget,
  deps: BulkShareDeps,
  index: number,
  total: number,
): Promise<BulkShareItemResult | "skipped"> {
  let title = "";
  try {
    const entry = deps.loadMedia ? await deps.loadMedia(target.id) : null;
    if (!entry) {
      return { ...target, title: target.id, ok: false, error: "Asset not found" };
    }
    // リンクした素材（置き場のファイル）は共有しない。件数にも数えず飛ばす
    if (entry.type === "url" && isPlaceUrl(entry.url)) return "skipped";
    title = entry.name || target.id;
    deps.onProgress?.(index, total, title);

    // AI との会話は共有の対象にしない（実体のファイルも無い）
    if (entry.type === "conversation") {
      return { ...target, title, ok: false, error: "AI conversations cannot be shared" };
    }

    const dest = targetFor(deps, entry.sharedRef?.id);
    if (!dest) {
      return { ...target, title, ok: false, error: t("share.failed.folderUnreachable") };
    }
    const isUrlEntry = entry.type === "url";
    if (!isUrlEntry && !dest.blobRoot) {
      // blob root が無いと実体バイト列の置き場が無い。ここで止めないと
      // shareMedia が内部エラーで落ちるだけで、原因が UI に出ない
      return { ...target, title, ok: false, error: t("share.media.disabled.noBlobRoot") };
    }

    // 素材ギャラリーの「フォルダ」と同じ値を共有側にも載せる（単体経路と同じ引き方）
    const noteContexts = assetFolderValues(
      entry,
      deps.noteFolderLookup ?? EMPTY_NOTE_FOLDER_LOOKUP,
    );
    const result = isUrlEntry
      ? await shareReference(entry, {
          sharedRoot: dest.root,
          author: deps.author,
          title: entry.name,
          description: "",
          noteContexts,
        })
      : await shareMedia(entry, {
          sharedRoot: dest.root,
          blobRoot: dest.blobRoot!,
          author: deps.author,
          title: entry.name,
          description: "",
          noteContexts,
        });
    if (!result.ok) {
      return { ...target, title, ok: false, error: result.error };
    }

    if (!deps.saveMediaSharedRef) {
      // 共有はできたが sharedRef を残す手段が無い＝次回 Share が同 id に繋がらない。
      // ノート経路の書き戻し失敗と同じ扱いで失敗として報告する（配線漏れの検出も兼ねる）
      return {
        ...target,
        title,
        ok: false,
        error: "Shared, but failed to record sharedRef locally",
      };
    }
    await deps.saveMediaSharedRef(entry, result.sharedRef);

    return { ...target, title, ok: true, isUpdate: result.isUpdate };
  } catch (e) {
    return {
      ...target,
      title: title || target.id,
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** 計画ノートを前に寄せる（それ以外の順は変えない）。export はテスト用 */
export function orderPlansFirst(
  targets: BulkShareTarget[],
  index: GraphiumIndex | null,
): BulkShareTarget[] {
  if (!index) return targets;
  const planIds = new Set(index.notes.filter((n) => isPlanNote(n)).map((n) => n.noteId));
  if (planIds.size === 0) return targets;
  const isPlan = (t: BulkShareTarget) => t.kind === "note" && planIds.has(t.id);
  return [...targets.filter(isPlan), ...targets.filter((t) => !isPlan(t))];
}

/**
 * 参照される側のノートを前に寄せる。先に共有してあれば、参照する側はつながりを付けたまま 1 回で共有できる
 * （互いに参照しているときと、先に出す計画ノートだけ、あとから入れ直す）
 */
async function orderReferencedFirst(
  targets: BulkShareTarget[],
  loadNote: BulkShareDeps["loadNote"],
): Promise<BulkShareTarget[]> {
  const byId = new Map(targets.filter((x) => x.kind === "note").map((x) => [x.id, x]));
  const out: BulkShareTarget[] = [];
  const seen = new Set<BulkShareTarget>();
  // 入れ子の呼び出しにしない（つながりが長くても、呼び出しの深さで落ちないように）
  for (const start of targets) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack: { target: BulkShareTarget; refs: string[] | null }[] = [{ target: start, refs: null }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (!top.refs) {
        const doc = top.target.kind === "note" ? await loadNote(top.target.id).catch(() => null) : null;
        top.refs = doc ? collectReferencedSourceIds(doc, [top.target.id]).filter((id) => byId.has(id)) : [];
      }
      const next = top.refs.shift();
      if (next === undefined) {
        out.push(top.target);
        stack.pop();
        continue;
      }
      const target = byId.get(next)!;
      if (seen.has(target)) continue;
      seen.add(target);
      stack.push({ target, refs: null });
    }
  }
  return out;
}

export async function bulkShare(
  targets: BulkShareTarget[],
  deps: BulkShareDeps,
): Promise<BulkShareSummary> {
  const results: BulkShareItemResult[] = [];
  let cancelled = false;
  let skippedLinked = 0;
  // 再共有の書き込み先（自分の共有コピーがあるフォルダ）を引く前に、一覧を読み終えておく
  await ensureSharedEntryRoots();

  // この回で共有したエントリの置き場所。一覧の読み直しを待たずに「共有先にある」と分かるように
  const rootsInRun: Record<string, string> = {};
  /** この回で共有できたノート（読み直しを待たずに、共有の記録を引けるように） */
  const sharedInRun = new Map<string, GraphiumDocument>();
  /** 相手がまだ共有されていなかったので題を外したノート → その相手 */
  const retries = new Map<string, string[]>();
  const batchNoteIds = new Set(targets.filter((x) => x.kind === "note").map((x) => x.id));

  // 計画ノートを先に共有する。行のノートは、計画の共有の id が決まってからでないと
  // 「どの計画のどの行か」を添えられない（計画と行のノートをまとめて共有する場面）。
  // 索引が無ければ並べ替えない（受け取った順のまま）
  if (deps.safeSources) targets = await orderReferencedFirst(targets, deps.loadNote);
  targets = orderPlansFirst(targets, deps.noteIndex ?? null);

  const total = targets.length;
  const queue = [...targets];
  for (let i = 0; i < queue.length || (i === total && retries.size > 0); i++) {
    // ひと通り終わったら、相手がこの回で同じ共有フォルダに入ったノートだけ、外した題を入れ直す
    if (i === total) {
      const rootOf = (id: string) => rootsInRun[sharedInRun.get(id)?.sharedRef?.id ?? ""];
      for (const target of targets) {
        const own = rootOf(target.id);
        if (own && retries.get(target.id)?.some((id) => rootOf(id) === own)) queue.push(target);
      }
      if (queue.length === total) break;
    }
    const retrying = i >= total;
    if (deps.isCancelled?.()) {
      cancelled = !retrying;
      break;
    }
    const target = queue[i];
    if (target.kind === "media") {
      // 素材はドキュメントを読まない別経路。ノート / Knowledge の流れは触らない
      const one = await shareOneMedia(target, deps, i, targets.length);
      if (one === "skipped") skippedLinked++;
      else results.push(one);
      continue;
    }
    const isKnowledge = target.kind === "knowledge";
    // 入れ直しの結果は数えない（共有は済んでいる。失敗しても、題が外れたまま残るだけ）
    const report = (r: BulkShareItemResult) => {
      if (!retrying) results.push(r);
    };
    let title = "";
    try {
      const doc = isKnowledge
        ? await deps.loadKnowledge(target.id)
        : await deps.loadNote(target.id);
      if (!doc) {
        report({
          ...target,
          title: target.id,
          ok: false,
          error: "Document not found",
        });
        continue;
      }
      title = doc.title || "(untitled)";
      if (!retrying) deps.onProgress?.(i, targets.length, title);

      const entryRoots = deps.safeSources ? { ...getSharedLibrarySnapshot().entryRoots, ...rootsInRun } : {};
      // 共有をやめた・届かないノートを、選んだ共有先へ新しく出し直さない（folder-share-plan の missing）
      if (deps.safeSources && doc.sharedRef && !entryRoots[doc.sharedRef.id]) {
        report({ ...target, title, ok: false, error: t("share.folderShare.missingCopy") });
        continue;
      }
      const dest = targetFor(deps, doc.sharedRef?.id, rootsInRun);
      if (!dest) {
        report({ ...target, title, ok: false, error: t("share.failed.folderUnreachable") });
        continue;
      }
      let hideSourceIds: Set<string> | undefined;
      if (deps.safeSources) {
        const cross = findCrossFolderCitations(doc, dest.root, entryRoots);
        if (cross.length > 0) {
          report({ ...target, title, ok: false, error: crossFolderCitationText(cross, t) });
          continue;
        }
        hideSourceIds = await resolveUnsharedSourceIds(
          collectReferencedSourceIds(doc, [target.id]),
          dest.root,
          {
            // 共有フォルダにある写しだけを「共有先にある」とみなす（roots を渡すと、共有をやめたノートも含まれる）
            entryRoots,
            loadDoc: async (id) => sharedInRun.get(id) ?? (await deps.loadNote(id)) ?? (await deps.loadKnowledge(id)),
          },
        );
        // 一緒に共有するはずの、まだ共有していないノートの題は外しておき、相手が済んでから入れ直す。
        // 先に入れると、相手が失敗・キャンセルになったとき、共有していないノートの題だけが残る
        if (!retrying) {
          const waiting = [...hideSourceIds].filter((id) => batchNoteIds.has(id));
          if (waiting.length > 0) retries.set(target.id, waiting);
        }
      }
      const share = isKnowledge ? shareKnowledge : shareNote;
      // 計画の行の記録なら、どの計画のどの行かを添える（単発の共有と同じ）。
      // 同じ回に計画も共有するときは、計画を先に共有してあるので（下の並べ替え）その id が入る
      const planRow = isKnowledge
        ? null
        : await resolvePlanRowForNote(target.id, doc, {
            index: deps.noteIndex ?? null,
            loadNote: deps.loadNote,
          });
      const result = await share(doc, {
        root: dest.root,
        author: deps.author,
        blobRoot: dest.blobRoot,
        includePrivateHistory: deps.includePrivateHistory,
        // 読める写し（ノートだけ。スイッチが切の共有フォルダでは古い写しが消えるだけ）
        readable: isKnowledge
          ? undefined
          : { noteId: target.id, noteIndex: deps.noteIndex ?? null, mediaIndex: deps.mediaIndex ?? null },
        ...(hideSourceIds && hideSourceIds.size > 0 ? { hideSourceIds } : {}),
        ...(planRow ? { planRow: planRow.ref } : {}),
      });
      if (!result.ok) {
        report({ ...target, title, ok: false, error: result.error });
        continue;
      }

      const saved = isKnowledge
        ? await deps.saveKnowledge(target.id, result.doc)
        : await deps.saveNote(target.id, result.doc).then(() => true);
      // 共有エントリ → 手元のノートの控え。ここは両方の id を知っている数少ない場所で、
      // 控えが無いと「このノートに取り込む」がノートの走査に落ちる（単発の共有と同じ扱い）
      if (result.doc.sharedRef) {
        rootsInRun[result.doc.sharedRef.id] = dest.root;
        void saveSharedNoteLink(result.doc.sharedRef.id, target.id).catch(() => {});
      }
      if (!saved) {
        // shared 側には書けたがローカルの sharedRef 書き戻しに失敗。
        // 次回 Share で同 id に繋がらなくなるので失敗として報告する
        report({
          ...target,
          title,
          ok: false,
          error: "Shared, but failed to record sharedRef locally",
        });
        continue;
      }

      sharedInRun.set(target.id, result.doc);
      report({
        ...target,
        title,
        ok: true,
        isUpdate: result.isUpdate,
        ...(result.readableCopy === "failed" ? { readableCopyFailed: true } : {}),
      });
    } catch (e) {
      report({
        ...target,
        title: title || target.id,
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  const shared = results.filter((r) => r.ok && !r.isUpdate).length;
  const updated = results.filter((r) => r.ok && r.isUpdate).length;
  const failed = results.filter((r) => !r.ok).length;
  const readableCopyFailed = results.filter((r) => r.ok && r.readableCopyFailed).length;
  return { results, shared, updated, failed, readableCopyFailed, skippedLinked, cancelled };
}
