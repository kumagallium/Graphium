// フォルダへの控え（backup_to_folder）の結果を、画面に出す文言の種類へ振り分ける純粋な関数。
// Tauri に触らないので単体テストできる。

import { formatBytes } from "../../lib/format-bytes";

/** Rust 側 BackupSummary（camelCase） */
export interface BackupSummary {
  folderName: string;
  files: number;
  bytes: number;
  failed: number;
  skipped: number;
  cancelled: boolean;
}

/** Rust 側 BackupProgress（`backup-progress` イベントの中身） */
export interface BackupProgress {
  filesDone: number;
  filesTotal: number;
  bytesDone: number;
  bytesTotal: number;
}

export type BackupOutcome =
  | { kind: "done"; summary: BackupSummary }
  | { kind: "doneWithFailures"; summary: BackupSummary }
  | { kind: "cancelled"; summary: BackupSummary }
  | { kind: "insideRoot" }
  | { kind: "running" }
  | { kind: "error"; message: string };

type Translate = (key: string, params?: Record<string, string>) => string;

/** 成功の戻り値を文言の種類に振り分ける（取り消し → 写せなかった・飛ばしたものあり → 成功の順） */
export function classifyBackupSummary(summary: BackupSummary): BackupOutcome {
  if (summary.cancelled) return { kind: "cancelled", summary };
  // 飛ばしたもの（シンボリックリンクなど）も「揃っていない」側に入れる。成功と出すと控えを信じすぎる
  if (summary.failed > 0 || summary.skipped > 0) return { kind: "doneWithFailures", summary };
  return { kind: "done", summary };
}

/** Rust のエラー文字列を種類に振り分ける。接頭辞 BACKUP_DEST_INSIDE_ROOT は専用の案内にする */
export function classifyBackupError(err: unknown): BackupOutcome {
  const message = err instanceof Error ? err.message : String(err);
  if (message.startsWith("BACKUP_DEST_INSIDE_ROOT")) return { kind: "insideRoot" };
  // 設定を閉じて開き直したあとにもう一度押した場合など（Rust 側ではまだ写している）
  if (message.startsWith("BACKUP_ALREADY_RUNNING")) return { kind: "running" };
  return { kind: "error", message };
}

/** 結果の本文（成功・取り消し・案内系）。エラーは呼び出し側が settings.export.failed の形で出す */
export function backupOutcomeText(outcome: BackupOutcome, t: Translate): string {
  switch (outcome.kind) {
    case "done":
      return t("settings.export.folderBackup.done", {
        folder: outcome.summary.folderName,
        count: String(outcome.summary.files),
        size: formatBytes(outcome.summary.bytes),
      });
    case "doneWithFailures":
      return t("settings.export.folderBackup.doneWithFailures", {
        folder: outcome.summary.folderName,
        count: String(outcome.summary.files),
        size: formatBytes(outcome.summary.bytes),
        failed: String(outcome.summary.failed),
        skipped: String(outcome.summary.skipped),
      });
    case "cancelled":
      return t("settings.export.folderBackup.cancelled", { folder: outcome.summary.folderName });
    case "insideRoot":
      return t("settings.export.folderBackup.insideRoot");
    case "running":
      return t("settings.export.folderBackup.running");
    case "error":
      return `${t("settings.export.failed")}: ${outcome.message}`;
  }
}

/** 進み具合の 1 行（「{done} / {total} 件・{size}」） */
export function backupProgressText(p: BackupProgress, t: Translate): string {
  return t("settings.export.folderBackup.progress", {
    done: String(p.filesDone),
    total: String(p.filesTotal),
    size: formatBytes(p.bytesDone),
  });
}
