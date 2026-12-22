// チャットに画像を添える機能（ノートのチャット・ノートなしのチャット共通）
export {
  ChatImageAttachButton,
  ChatImageDropOverlay,
  ChatImageNotices,
  ChatMessageImages,
  PendingChatImageStrip,
  UploadingChatFileChips,
} from "./ChatImageParts";
export {
  useChatImageInput,
  type PendingChatImage,
  type ChatImageInput,
  type ChatAttachedAsset,
  type ChatDocumentIntake,
  type UploadingChatFile,
} from "./use-chat-image-input";
export { chatFileKindOf, chatDragKindOf, CHAT_FILE_ACCEPT } from "./attach-kind";
export { useChatModelAcceptsImages, resolveChatModelAcceptsImages } from "./model-capability";
export { saveChatImage, savePendingChatImages, loadChatImage } from "./storage";
export { buildModelMessages, type ModelMessage, type ModelContentPart, type TurnWithImages } from "./model-content";
export { buildChatModelMessages } from "./send";
