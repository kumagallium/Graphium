// team-shared storage 共有ダイアログ + トリガーボタンをセットにしたコンポーネント
// 旧 MediaDetailModal から分離。MaterialSidePeek / MaterialFullView から再利用する。
// Phase 2b-media: Tauri 専用、shared root + identity 必須、URL は reference 共有。

import { DIALOG_LAYER } from "@/ui/z-layers";
import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Loader2, Share2 } from "lucide-react";
import { useT } from "../../i18n";
import { isTauri } from "../../lib/platform";
import { loadAuthorIdentity } from "../identity";
import { getSharedRoot, getBlobRoot, getSharedFolders } from "../../lib/storage/shared";
import { isPlaceUrl } from "../linked-files/link-url";
import { notifySharedLibraryChanged, resolveShareTarget, shareMedia, shareReference, SharedFolderPicker, shareTargetFailureMessage, isOwnCopyUnplaced, isOwnCopyFolderUnregistered } from "../sharing";
import type { MediaIndexEntry, MediaSharedRef } from "./media-index";
import { assetFolderValues, type NoteFolderLookup } from "./asset-folders";

/** lookup 未指定時の空表。毎回新しい Map を作らないよう共有する */
const EMPTY_NOTE_FOLDER_LOOKUP: NoteFolderLookup = new Map();

export type ShareMediaDialogProps = {
  entry: MediaIndexEntry;
  /**
   * ノート id → フォルダ。共有時に「素材ギャラリーが表示している実効フォルダ」を
   * extra.noteContexts へ載せるために使う。渡されなければフォルダ無しで共有する。
   */
  noteFolderLookup?: NoteFolderLookup;
  onSharedRefUpdated?: (entry: MediaIndexEntry, sharedRef: MediaSharedRef) => Promise<void> | void;
  /** トリガーボタンの className を上書き（既定はパネルアクション色） */
  buttonClassName?: string;
};

/**
 * 共有トリガーボタンとダイアログをセットで描画する。共有状態は entry.sharedRef に従い、
 * 成功時に onSharedRefUpdated を呼ぶ。Tauri 以外では disabled。
 */
export function ShareMediaDialog({
  entry,
  noteFolderLookup,
  onSharedRefUpdated,
  buttonClassName,
}: ShareMediaDialogProps) {
  const t = useT();

  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(entry.name);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sharedRefState, setSharedRefState] = useState(entry.sharedRef);
  // 置き場（初回共有と、置き場を選び直すときに選べる。2 件以上のときだけ選択欄が出る）。初期値は既定の共有先
  const [folderRoot, setFolderRoot] = useState<string>(() => getSharedRoot() ?? "");
  // 共有コピーがどこにも無い再共有（共有をやめた後など）。初回と同じく置き場を選んでもらう
  const [unplaced, setUnplaced] = useState(false);

  useEffect(() => {
    setSharedRefState(entry.sharedRef);
  }, [entry.sharedRef]);

  const isShared = !!sharedRefState;
  const sharedRoot = getSharedRoot();
  // どれか 1 つの共有フォルダに置き場があれば押せる（書くフォルダの置き場は押したあとに確かめる）
  const blobRoot = getSharedFolders().some((f) => f.blobRoot) ? "any" : getBlobRoot();
  const sharedAuthor = loadAuthorIdentity();
  const isUrlEntry = entry.type === "url";
  // リンクした素材（置き場のファイル）は共有の対象外
  const isLinked = entry.type === "url" && isPlaceUrl(entry.url);
  const disabledReason: string | undefined = !isTauri()
    ? t("share.disabled.desktopOnly")
    : !sharedRoot
      ? t("share.disabled.noRoot")
      : !sharedAuthor
        ? t("share.disabled.noIdentity")
        : !isUrlEntry && !blobRoot
          ? t("share.media.disabled.noBlobRoot")
          : undefined;

  const openDialog = useCallback(() => {
    setTitle(entry.name);
    setDescription("");
    setError(null);
    setFolderRoot(getSharedRoot() ?? "");
    setUnplaced(false);
    void isOwnCopyUnplaced(sharedRefState?.id).then(setUnplaced);
    setOpen(true);
  }, [entry.name, sharedRefState]);

  const handleShare = useCallback(async () => {
    if (!sharedRoot || !sharedAuthor) return;
    setBusy(true);
    setError(null);
    try {
      // 選択欄を見せる前に押されたときは、ここでは書かずに選択欄を出す
      if (!unplaced && (await isOwnCopyUnplaced(sharedRefState?.id))) {
        setUnplaced(true);
        return;
      }
      // 初回は選んだ共有フォルダへ。再共有は自分の共有コピーがあるフォルダへ（届かないときは書かない）
      const target = await resolveShareTarget(sharedRefState, folderRoot);
      if (!target) {
        setError(shareTargetFailureMessage(sharedRefState?.id));
        return;
      }
      // 置き場は共有フォルダごと。このフォルダに無ければ、黙らずに理由を出す
      if (!isUrlEntry && !target.blobRoot) {
        setError(t("share.media.disabled.noBlobRoot"));
        return;
      }
      const entryWithRef: MediaIndexEntry = sharedRefState
        ? { ...entry, sharedRef: sharedRefState }
        : entry;
      // 素材ギャラリーの「フォルダ」と同じ値を共有側にも載せる（AssetGalleryView と同じ引き方）
      const noteContexts = assetFolderValues(entryWithRef, noteFolderLookup ?? EMPTY_NOTE_FOLDER_LOOKUP);
      const result = isUrlEntry
        ? await shareReference(entryWithRef, {
            sharedRoot: target.root,
            author: sharedAuthor,
            title,
            description,
            noteContexts,
          })
        : await shareMedia(entryWithRef, {
            sharedRoot: target.root,
            blobRoot: target.blobRoot!,
            author: sharedAuthor,
            title,
            description,
            noteContexts,
          });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSharedRefState(result.sharedRef);
      // 共有ライブラリが変わった（Library / 引用ピッカー / 語彙索引はこの通知で追従）
      notifySharedLibraryChanged();
      if (onSharedRefUpdated) {
        await onSharedRefUpdated(entryWithRef, result.sharedRef);
      }
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }, [sharedRoot, sharedAuthor, isUrlEntry, entry, noteFolderLookup, sharedRefState, title, description, onSharedRefUpdated, t, folderRoot, unplaced]);

  // 出した先が登録から外れたときは、残りが 1 件でも示して、押して確定してもらう
  const unregistered = open && unplaced && isOwnCopyFolderUnregistered(sharedRefState?.id);

  if (isLinked) return null;

  return (
    <>
      <button
        onClick={openDialog}
        disabled={!!disabledReason}
        data-tooltip={disabledReason}
        className={
          buttonClassName ??
          "text-xs px-2.5 py-1 rounded-md bg-primary/10 text-primary hover:bg-primary/20 transition-colors font-medium inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
        }
      >
        <Share2 size={14} />
        {isShared ? t("share.reshareToTeam") : t("share.shareToTeam")}
      </button>

      {open && (
        <div
          className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setOpen(false);
          }}
        >
          <div className="bg-background border border-border rounded-lg shadow-2xl w-[90%] max-w-md p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-foreground mb-1">
                {isShared ? t("share.media.dialog.titleReshare") : t("share.media.dialog.titleFirst")}
              </h3>
              <p className="text-xs text-muted-foreground">
                {t("share.media.dialog.help")}
              </p>
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground block mb-1">
                {t("share.media.dialog.titleLabel")}
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={busy}
                className="w-full px-3 py-2 text-sm rounded-md border border-border bg-background text-foreground focus:border-primary focus:outline-none"
              />
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground block mb-1">
                {t("share.media.dialog.descLabel")}
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={busy}
                rows={3}
                className="w-full px-3 py-2 text-sm rounded-md border border-border bg-background text-foreground focus:border-primary focus:outline-none resize-none"
              />
            </div>
            {(!isShared || unplaced) && (
              <SharedFolderPicker
                value={folderRoot}
                onChange={setFolderRoot}
                disabled={busy}
                alwaysShow={unregistered}
              />
            )}
            {unregistered && <p className="text-xs text-foreground">{t("share.folder.unregisteredNotice")}</p>}
            {error && (
              <p className="text-xs text-red-500 flex items-start gap-1">
                <AlertCircle size={12} className="mt-0.5 shrink-0" />
                <span className="break-all">{error}</span>
              </p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setOpen(false)}
                disabled={busy}
                className="text-xs px-3 py-1.5 rounded-md text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={handleShare}
                disabled={busy || !title.trim()}
                className="text-xs px-3 py-1.5 rounded-md bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {busy ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    {t("share.sharing")}
                  </>
                ) : isShared ? (
                  t("share.media.dialog.update")
                ) : (
                  t("share.media.dialog.share")
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * shared バッジ（共有済み表示用）。
 * MaterialSidePeek / MaterialFullView のヘッダーに置く。
 */
export function SharedBadge() {
  const t = useT();
  return (
    <span
      className="text-[10px] px-1.5 py-0.5 rounded-md bg-primary/10 text-primary shrink-0 inline-flex items-center gap-1"
      data-tooltip={t("share.badgeTooltip")}
    >
      <Share2 size={10} />
      {t("share.badge")}
    </span>
  );
}
