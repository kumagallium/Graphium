// vault の置き場所を決める（どのモジュールにも依存しない葉）。
//
// vault.ts（ノートを読む）と trust.ts（「参照しない」の印を読む）の両方が使う。
// vault.ts に置くと trust.ts ↔ vault.ts が循環するので、ここへ分けた。
// 既存の呼び出し元は vault.ts の再 export をそのまま使える。

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Graphium アプリの設定ディレクトリ（Tauri v2 の app_config_dir と一致させる） */
function graphiumAppConfigDir(): string {
  const id = "com.graphium.app";
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", id);
  }
  if (process.platform === "win32") {
    const appdata = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
    return join(appdata, id);
  }
  const xdg = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(xdg, id);
}

/** Graphium 本体の config.json から graphiumRoot を読む（未設定・破損なら null） */
function readConfiguredGraphiumRoot(): string | null {
  const configPath = join(graphiumAppConfigDir(), "config.json");
  if (!existsSync(configPath)) return null;
  try {
    const raw = readFileSync(configPath, "utf8").trim();
    if (!raw) return null;
    const root = (JSON.parse(raw) as { graphiumRoot?: unknown })?.graphiumRoot;
    return typeof root === "string" && root.trim() ? root.trim() : null;
  } catch {
    return null;
  }
}

/**
 * vault のルートを解決する。
 * GRAPHIUM_ROOT > アプリ設定の graphiumRoot > ~/Documents/Graphium
 *
 * save.mjs 互換のため GRAPHIUM_NOTES_DIR も尊重する（notes ディレクトリの親をルートとみなす）。
 */
export function resolveGraphiumRoot(): string {
  const explicit = process.env.GRAPHIUM_ROOT?.trim();
  if (explicit) return explicit;

  const notesDirEnv = process.env.GRAPHIUM_NOTES_DIR?.trim();
  if (notesDirEnv) return join(notesDirEnv, "..");

  return readConfiguredGraphiumRoot() ?? join(homedir(), "Documents", "Graphium");
}

export function appDataDir(root = resolveGraphiumRoot()): string {
  return join(root, "appdata");
}
