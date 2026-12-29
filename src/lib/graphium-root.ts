// Graphium のローカルルートディレクトリ設定（デスクトップ版のみ）
// 実体は Tauri 側が `<OS app config dir>/com.graphium.app/config.json` に保持する。
// OAuth 連携や Web 版の Storage Provider 切替とは独立で、
// `LocalFilesystemProvider` 配下（notes / media / wiki / skills / appdata）の
// 物理配置だけをまとめて差し替えるためのレイヤー。

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { isTauri } from "./platform";
import { getInProcessBackend } from "./in-process-backend";
import { localizeIpadFolderError, rethrowLocalized } from "./storage/ipad-folder-error";
import { assertGraphiumRootChoice, localizeFolderChoiceRefusal } from "./storage/folder-choice";
import { getSharedFolders } from "./storage/shared/config";

/**
 * iPad 向けのビルドか（中核を画面の中で動かす形）。iPad はアプリの外のパスを直に書けないので、
 * 保存先は「ファイル」の選択画面で選び、Rust がブックマークで開き直す（src-tauri/src/ios_storage.rs）
 */
function isIpadBuild(): boolean {
  return getInProcessBackend() !== null;
}

export type GraphiumRootInfo = {
  /** 現在実際に使われているルートの絶対パス */
  current: string;
  /** 未設定時の既定パス（`~/Documents/Graphium/`） */
  defaultRoot: string;
  /** ユーザーがカスタムルートを設定しているか */
  isCustom: boolean;
};

/** 現在の Graphium ルートと既定値を取得する（Tauri 専用） */
export async function getGraphiumRoot(): Promise<GraphiumRootInfo> {
  if (!isTauri()) {
    throw new Error("getGraphiumRoot is desktop-only");
  }
  return await invoke<GraphiumRootInfo>("get_graphium_root");
}

/** Graphium ルートを設定する。`null` を渡すと既定に戻る */
export async function setGraphiumRoot(path: string | null): Promise<GraphiumRootInfo> {
  if (!isTauri()) {
    throw new Error("setGraphiumRoot is desktop-only");
  }
  // 共有フォルダと同じ場所・共有フォルダとして使われているフォルダは断る。
  // 共有フォルダの一覧は画面の設定（localStorage）にあるので、ここから渡す
  await assertGraphiumRootChoice(path, getSharedFolders().map((f) => f.root));
  const info = await invoke<GraphiumRootInfo>("set_graphium_root", { path });
  // 起動検知のハートビートも新しい保存先へ向け直す（ベストエフォート。失敗しても設定は成功）
  try {
    await invoke("start_app_heartbeat", { root: info.current });
  } catch (err) {
    console.warn("[graphium-root] heartbeat restart failed", err);
  }
  return info;
}

/**
 * フォルダを選ばせて保存先にする。取り消したら `null`。
 * iPad は「ファイル」の選択画面（iCloud Drive・Google ドライブ・SMB のサーバーが並ぶ）、
 * デスクトップ版はフォルダ選択ダイアログ。
 */
export async function chooseGraphiumRoot(current?: string): Promise<GraphiumRootInfo | null> {
  if (isIpadBuild()) {
    // 選ぶ・確かめる・保存先にする、を Rust が 1 回で行うので、共有フォルダの一覧を一緒に渡す
    return await invoke<GraphiumRootInfo | null>("ios_choose_storage_folder", {
      sharedRoots: getSharedFolders().map((f) => f.root),
    }).catch((err) => {
      const refusal = localizeFolderChoiceRefusal(err);
      if (refusal) throw new Error(refusal);
      return rethrowLocalized(err);
    });
  }
  const picked = await pickGraphiumRoot(current);
  if (!picked) return null;
  return await setGraphiumRoot(picked);
}

/**
 * 起動時に、覚えた保存先を開き直せなかったときの理由（iPad だけ）。
 * 開けなかったときは既定の置き場に戻っている
 */
export async function getGraphiumRootRestoreError(): Promise<string | null> {
  if (!isIpadBuild()) return null;
  const raw = await invoke<string | null>("ios_storage_folder_error");
  return raw ? localizeIpadFolderError(raw) : null;
}

/** 保存先を変えたあと、画面を読み直す必要があるか（iPad は読み直す。デスクトップ版は再起動を案内する） */
export function reloadsAfterRootChange(): boolean {
  return isIpadBuild();
}

/**
 * フォルダ選択ダイアログを開き、ユーザーが選択したパスを返す。
 * キャンセルされた場合は `null`。
 */
export async function pickGraphiumRoot(
  defaultPath?: string,
): Promise<string | null> {
  if (!isTauri()) {
    throw new Error("pickGraphiumRoot is desktop-only");
  }
  const selected = await open({
    directory: true,
    multiple: false,
    defaultPath,
    title: "Select Graphium local save location",
  });
  if (!selected) return null;
  // v2 の plugin-dialog は string を直接返す（multiple=false 時）
  return typeof selected === "string" ? selected : null;
}
