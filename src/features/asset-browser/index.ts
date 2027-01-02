// アセットブラウザ feature のエクスポート

export { AssetGalleryView } from "./AssetGalleryView";
export type { AssetGalleryViewProps } from "./AssetGalleryView";

export {
  readMediaIndex,
  saveMediaIndex,
  readMediaIndexOrUnreadable,
  setMediaIndexWriteBlocked,
  createEmptyIndex,
  addMediaEntry,
  removeMediaEntry,
  archiveMediaEntry,
  restoreMediaEntry,
  isTrashedMedia,
  isTrashedSource,
  trashMediaAndSave,
  untrashedEntry,
  trashMediaEntry,
  restoreTrashedMediaEntry,
  syncUsedIn,
  removeNoteFromUsedIn,
  countByType,
  deleteMediaFile,
  renameMediaFile,
  renameMediaEntry,
  setMediaEntryContexts,
  editMediaEntriesContexts,
  remapMediaContexts,
  extractFileIdFromUrl,
  extractMediaFromBlocks,
  collectAssetUsage,
  collectPdfFileIdsFromDoc,
  collectSourceAssetFileIdsFromDoc,
  isDocumentMime,
  DOC_REF_BLOCK_ID,
  CURRENT_MEDIA_INDEX_VERSION,
  findBlockIdsByMediaUrl,
  mediaBlockNameProp,
  updateBlockNameByUrl,
  mimeToMediaType,
  ensureMediaIndex,
  fetchUrlMetadata,
  generateUrlBookmarkId,
  extractDomain,
  getFaviconUrl,
  buildUrlPeekEntry,
  buildMemoPeekEntry,
  persistUrlMetaPatch,
  withFreshUrlMeta,
  isMobileCapture,
  getLatestMediaIndex,
  beginMediaIndexBatch,
  endMediaIndexBatch,
  clearMediaIndexCache,
  previewImageKey,
  isLocalPreviewRef,
  MEDIA_INDEX_CHANGED_EVENT,
  canExpandOffice,
  hasExpandedOffice,
} from "./media-index";
export { findSameAsset, computeAssetContentHash, backfillContentHashes } from "./dedupe";
export type {
  MediaIndex,
  MediaIndexEntry,
  MediaContextsEdit,
  EditMediaContexts,
  MediaType,
  MediaUsage,
  UrlMeta,
  UrlMetaPatch,
} from "./media-index";

export {
  ensureCachedPreviewImage,
  loadPreviewImage,
  usePreviewImage,
  useBookmarkPreviewImage,
  startPreviewBackfill,
} from "./preview-image";

export { MediaPickerModal } from "./MediaPickerModal";
export type { MediaPickerModalProps, AssetDisplayMode } from "./MediaPickerModal";

export { LabelGalleryView } from "./LabelGalleryView";

export { UrlBookmarkModal } from "./UrlBookmarkModal";
export type { UrlBookmarkModalProps } from "./UrlBookmarkModal";

export { getMediaSlashMenuItems, setMediaPickerCallback, DEFAULT_MEDIA_SLASH_KEYS } from "./slash-menu-items";

export { UrlPasteMenu } from "./UrlPasteMenu";
export type { UrlPasteMenuProps } from "./UrlPasteMenu";

export {
  isHttpUrl,
  computeUrlPasteMenuPosition,
  buildPastedTextContent,
  insertBookmarkBlockFromPaste,
  retroLinkifyPastedUrl,
  blockContainsUrlLink,
  registerUrlAsset,
} from "./url-paste";

export { NoteMemosSection, filterMemosByNote } from "./NoteMemosSection";
export type { NoteMemosSectionProps } from "./NoteMemosSection";
export type { EditMemoHandler } from "./MemoEditor";
export { MemoBlockLayer } from "./MemoBlockLayer";
export type { MemoBlockLayerProps } from "./MemoBlockLayer";
export { VersionNoticeLayer } from "./VersionNoticeLayer";
export type { VersionNoticeLayerProps } from "./VersionNoticeLayer";
