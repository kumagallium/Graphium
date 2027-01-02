// 画像ブロックの端末内 OCR（Tesseract.js, LLM 不使用）。
//
// 標準の image ブロックはそのまま使い、抽出テキストは page.mediaOcr サイドストアに
// 保存する（mediaInlineLabels と同じ独立アノテーション層方式）。これにより画像の
// 入れ方を問わず、どの画像でも後から文字を読める。

export {
  MediaOcrProvider,
  useMediaOcrStore,
  useMediaOcrStoreOptional,
  type MediaOcrStore,
} from "./store";
export { runOcrForImage, resolveMediaUrl } from "./run-ocr";
export {
  runBulkOcr,
  BULK_OCR_MAX_CONSECUTIVE_TIMEOUTS,
  type BulkOcrTarget,
  type BulkOcrProgress,
} from "./bulk-ocr";
export { registerPendingOcrFile } from "./pending-files";
export { collectOcrText, collectOcrAltText, OCR_CAPABLE_BLOCK_TYPES } from "./collect";
export { ImageOcrToolbarButton } from "./ImageOcrToolbarButton";
export { OcrToast, type OcrToastState } from "./OcrToast";
export { ManualOcrToast } from "./ManualOcrToast";
export { useAutoImageOcr } from "./use-auto-ocr";
export { useQueuedBulkOcr } from "./use-queued-bulk-ocr";
export { useAutoAiRead } from "./use-auto-ai-read";
export { queueAiReadByUser } from "./ai-read-entry";
export {
  getAiReadQueueState,
  subscribeAiReadQueue,
  pendingAiReads,
  lastAiReadError,
  cancelAiReads,
  type AiReadQueueState,
} from "./ai-read-queue";
export { ImageReadSettingsSection } from "./AiImageReadSettingSection";
