// shared root / blob root のフォルダ選択（Tauri 専用）

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { getInProcessBackend } from "../../in-process-backend";
import { isTauri } from "../../platform";
import { detectAppleDevice } from "../../../i18n/ipad";
import { rethrowLocalized } from "../ipad-folder-error";

/**
 * iPad で「ファイル」の選択画面からフォルダを選ぶ。Tauri のダイアログは iOS でフォルダを選べない。
 * remember: true なら Rust が札（ブックマーク）を覚え、次の起動でも同じパスで読み書きできる
 * （src-tauri/src/ios_storage.rs）。設定に残るフォルダは true、1 回読むだけなら false。
 */
export async function pickFolderOnIpad(remember: boolean): Promise<string | null> {
  return await invoke<string | null>("ios_pick_folder", { remember }).catch(rethrowLocalized);
}

/** iPad 向けのビルドか（中核を画面の中で動かす形） */
export function isIpadBuild(): boolean {
  return getInProcessBackend() !== null;
}

/** iPhone で動いているアプリか（iPad と同じビルドを、端末の名前で見分ける） */
export function isIphoneApp(): boolean {
  return isIpadBuild() && detectAppleDevice() === "iPhone";
}

async function pickFolder(title: string, defaultPath?: string): Promise<string | null> {
  if (!isTauri()) {
    throw new Error("Folder picker is desktop-only");
  }
  if (isIpadBuild()) return await pickFolderOnIpad(true);
  const selected = await open({
    directory: true,
    multiple: false,
    defaultPath,
    title,
  });
  if (!selected) return null;
  return typeof selected === "string" ? selected : null;
}

export function pickSharedRoot(defaultPath?: string): Promise<string | null> {
  return pickFolder("Select shared storage folder", defaultPath);
}

export function pickBlobRoot(defaultPath?: string): Promise<string | null> {
  return pickFolder("Select blob storage folder", defaultPath);
}

// モバイルキャプチャ Inbox の同期フォルダ（<root>/Inbox/ にモバイルがメディアを置く）を選ぶ。
export function pickInboxRoot(defaultPath?: string): Promise<string | null> {
  return pickFolder("Select mobile capture sync folder", defaultPath);
}
