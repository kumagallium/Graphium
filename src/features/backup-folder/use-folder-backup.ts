// 「フォルダに丸ごと控えを作る」の状態管理。
// 保存先の選択は Rust 側のダイアログで行う（画面はパスを持たない）。

import { useCallback, useEffect, useRef, useState } from "react";
import {
  classifyBackupError,
  classifyBackupSummary,
  type BackupOutcome,
  type BackupProgress,
  type BackupSummary,
} from "./backup-result";

export interface FolderBackupState {
  busy: boolean;
  progress: BackupProgress | null;
  outcome: BackupOutcome | null;
  start: () => Promise<void>;
  cancel: () => Promise<void>;
}

export function useFolderBackup(): FolderBackupState {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [outcome, setOutcome] = useState<BackupOutcome | null>(null);
  // 画面を閉じたあとに state を更新しない
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const start = useCallback(async () => {
    setBusy(true);
    setProgress(null);
    setOutcome(null);
    let unlisten: (() => void) | null = null;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const { listen } = await import("@tauri-apps/api/event");
      unlisten = await listen<BackupProgress>("backup-progress", (e) => {
        if (aliveRef.current) setProgress(e.payload);
      });
      const summary = await invoke<BackupSummary | null>("backup_to_folder");
      // フォルダ選択をやめたときは何も出さない
      if (summary && aliveRef.current) setOutcome(classifyBackupSummary(summary));
    } catch (err) {
      if (aliveRef.current) setOutcome(classifyBackupError(err));
    } finally {
      unlisten?.();
      if (aliveRef.current) {
        setBusy(false);
        setProgress(null);
      }
    }
  }, []);

  const cancel = useCallback(async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("cancel_backup");
    } catch {
      // 取り消しの失敗は致命ではない（そのまま続く）
    }
  }, []);

  return { busy, progress, outcome, start, cancel };
}
