// モバイルキャプチャ Inbox（受信箱）の public API。
export {
  getInboxRoot,
  setInboxRoot,
  getInboxKeepArchive,
  setInboxKeepArchive,
  useInboxConfig,
  INBOX_CONFIG_EVENT,
} from "./config";
export {
  getOutboxRoot,
  activeOutboxRoot,
  setOutboxRoot,
  useOutboxRoot,
  sendFileToInbox,
  sendMemoToInbox,
  OutboxTooLargeError,
  OUTBOX_MAX_BYTES,
  OUTBOX_CONFIG_EVENT,
} from "./outbox";
export { getMobileAppUrl, GRAPHIUM_PUBLIC_APP_URL } from "./app-url";
export { MobileConnectQrCard } from "./MobileConnectQrCard";
export type { MobileConnectQrCardProps } from "./MobileConnectQrCard";
export { mimeFromExtension, kindFromMime } from "./mime";
export { FolderInbox } from "./transport";
export { runInboxImport } from "./importer";
export { InboxView } from "./InboxView";
export type { InboxViewProps, InboxSource } from "./InboxView";
export { MobileInboxPanel, INBOX_DRAG_MIME } from "./MobileInboxPanel";
export type { MobileInboxPanelProps } from "./MobileInboxPanel";
export { useInboxPending, useAutoRescan, INBOX_POLL_INTERVAL_MS } from "./use-inbox-pending";
export type { InboxPending } from "./use-inbox-pending";
export {
  cursorInsertTarget,
  dropInsertTarget,
  insertInboxItems,
  readInboxDragNames,
} from "./insert-into-note";
export type {
  InboxInsertable,
  InboxCapturedPayload,
  InboxInsertTarget,
  InboxInsertResult,
  MobileInboxBinding,
} from "./insert-into-note";
export type {
  UploadCapturedAsset,
  InboxImportOptions,
  InboxImportResult,
  InboxCapturePayloadHandlers,
  CapturePayloadContext,
} from "./importer";
export {
  GRAPHIUM_CAPTURE_EXTENSION,
  GRAPHIUM_CAPTURE_FILE_VERSION,
  GRAPHIUM_CAPTURE_MIME,
  buildMemoCaptureFile,
  buildUrlCaptureFile,
  captureFilePreview,
  captureKindFromName,
  isGraphiumCaptureName,
  parseGraphiumCaptureFile,
} from "./capture-file";
export type {
  GraphiumCaptureKind,
  GraphiumCapturePayload,
  GraphiumMemoCapturePayload,
  GraphiumUrlCapturePayload,
} from "./capture-file";
export type {
  CaptureKind,
  CaptureMeta,
  CaptureRef,
  CaptureBundle,
  InboxTransport,
} from "./types";
