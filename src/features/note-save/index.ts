// ノート保存の共有モジュール（メインエディタ / SidePeek 共通）
export {
  buildSavedPageFields,
  saveNoteDoc,
  type BuildSavedPageFieldsInput,
  type SavedPageFields,
  type SaveNoteDocInput,
  type LinkSource,
  type LabelSnapshotSource,
  type AlignmentSource,
} from "./save-note-doc";
export { buildSavedForm, buildOpenedForm, isFolderOnlyChange } from "./saved-form";
