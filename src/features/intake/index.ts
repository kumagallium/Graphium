export { IntakeModal } from "./IntakeModal";
export type { IntakeState } from "./IntakeModal";

export { IntakeReceptacle } from "./IntakeReceptacle";
export { IntakeDropOverlay } from "./IntakeDropOverlay";

export { useIntake } from "./use-intake";
export { useGlobalFileDrop } from "./use-global-file-drop";

export { runIntake, mergeOutcome } from "./run-intake";
export type { IntakeDeps, IntakeOutcome, MarkdownImportResult, IntakeProgress } from "./run-intake";

export { findExistingImportId } from "./note-dedupe";
export { intakeChatAttachments } from "./chat-attachments";
export { classifyIntakeFiles, intakeKindOf } from "./classify";
export type { IntakeKind } from "./classify";
export { commonRootOf, folderOf } from "./folders";
export { collectDroppedFiles } from "./collect-dropped-files";
export { toIntakeFiles } from "./types";
export type { IntakeFile, IntakeSelectionExtra, IntakeSource } from "./types";
export type { IntakeConversationProps } from "./IntakeModal";
