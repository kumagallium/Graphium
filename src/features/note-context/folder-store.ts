// ──────────────────────────────────────────────
// 空フォルダ定義の保存と復元。
//
// フォルダの実体は noteContexts のタグなので、「タグ付きノートが 1 件もない
// フォルダ」はどこにも実体がなく、定義を持たないとリロードで消えてしまう。
// ユーザーが「＋ 新しいフォルダ」で作った名前をここに保存し、サイドバーの
// ツリーは「タグ由来のフォルダ ∪ この定義」の和集合（小文字名寄せ）で組む。
//
// 保存先は appdata（graph-layouts と同じ仕組み）。ストレージプロバイダ経由で
// 同期されるので別端末でも同じフォルダが見える。ノート JSON には一切書かない —
// フォルダ運用をやめてもノートデータに影響しない可逆性を保つ。
//
// タグが付いて実体化したフォルダの定義は消さずに残す（和集合なので表示は
// 重複しないし、全ノートからタグが外れたときフォルダだけ残る方が自然）。
// 定義から除くのはフォルダ削除のときだけ（タグ剥がしは呼び出し側の責務）。
// ──────────────────────────────────────────────

import { useEffect, useSyncExternalStore } from "react";
import { readAppDataFile, writeAppDataFile } from "../../lib/storage/app-data-file";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import { FOLDER_DEFS_VERSION, type FolderDefinitionsFile } from "./folder-defs-format";

export { FOLDER_DEFS_VERSION, type FolderDefinitionsFile };

const APP_DATA_KEY = "folders";
const DRIVE_FILE_NAME = ".graphium-folders.json";

let cache: FolderDefinitionsFile | null = null;
let loading: Promise<FolderDefinitionsFile> | null = null;

// 定義が変わったことを画面（「＋ フォルダ」の候補）へ知らせる
const listeners = new Set<() => void>();
const NO_FOLDERS: string[] = [];

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 空フォルダを含むフォルダ定義。作った直後の追加・改名・削除にも追従する */
export function useFolderDefinitions(): string[] {
  const folders = useSyncExternalStore(subscribe, () => cache?.folders ?? NO_FOLDERS);
  useEffect(() => {
    // 読めなければ空のまま（次に読めたときに通知される）
    void ensureFolderDefinitions().catch(() => {});
  }, []);
  return folders;
}

function emptyFile(): FolderDefinitionsFile {
  return { version: FOLDER_DEFS_VERSION, folders: [] };
}

/** サインアウト・プロバイダ切り替え時に読み直させる */
export function clearFolderDefinitionsCache(): void {
  cache = null;
  loading = null;
  notify();
}

/**
 * appdata から読み込む（成功したら以降はキャッシュ）。
 * ファイルが無い・壊れている・版違いは空として確定する — 空フォルダが消えるだけで実データは無傷。
 * 読み込み自体の失敗（ストレージプロバイダ初期化前など）はキャッシュを確定せず、
 * 次の呼び出しで再試行する（起動直後の一度の失敗で定義が消えたように見えるのを防ぐ）。
 */
export async function ensureFolderDefinitions(
  provider: StorageProvider = getActiveProvider(),
): Promise<string[]> {
  if (cache) return cache.folders;
  if (!loading) {
    loading = (async () => {
      try {
        const read = await readAppDataFile<FolderDefinitionsFile>(
          APP_DATA_KEY,
          DRIVE_FILE_NAME,
          provider,
        );
        const file =
          read && read.version === FOLDER_DEFS_VERSION && Array.isArray(read.folders)
            ? {
                version: FOLDER_DEFS_VERSION,
                folders: read.folders.filter((f): f is string => typeof f === "string"),
              }
            : emptyFile();
        cache = file;
        notify();
        return file;
      } catch {
        // 読めなかった — キャッシュ未確定のまま空を返す（次回再試行）
        return emptyFile();
      } finally {
        loading = null;
      }
    })();
  }
  return (await loading).folders;
}

/**
 * フォルダ定義を追加して保存する（小文字比較で既存なら何もしない）。
 * 返り値は反映後の一覧。書き込みに失敗してもメモリ上は追加済みにする
 * （セッション中は見え続け、次回起動で消えるだけ）。
 */
export async function addFolderDefinition(
  path: string,
  provider: StorageProvider = getActiveProvider(),
): Promise<string[]> {
  await ensureFolderDefinitions(provider);
  const file = cache ?? emptyFile();
  const value = path.trim();
  const key = value.toLowerCase();
  if (!key) return file.folders;
  if (!file.folders.some((f) => f.trim().toLowerCase() === key)) {
    file.folders = [...file.folders, value];
    cache = file;
    notify();
    try {
      await writeAppDataFile(APP_DATA_KEY, DRIVE_FILE_NAME, file, provider);
    } catch {
      // 書けなくてもメモリ上は有効
    }
  }
  return file.folders;
}

/** そのフォルダ自身か、その子（"親/子"）にあたるか */
function isSelfOrChild(candidate: string, path: string): boolean {
  const key = candidate.trim().toLowerCase();
  const target = path.trim().toLowerCase();
  return key === target || key.startsWith(`${target}/`);
}

/**
 * フォルダ定義から除いて保存する（フォルダ削除用）。**子の定義も一緒に除く** —
 * 親を消したのに "親/子" が残ると、その定義だけで親がツリーに生き返ってしまう。
 * 返り値は反映後の一覧。
 */
export async function removeFolderDefinition(
  path: string,
  provider: StorageProvider = getActiveProvider(),
): Promise<string[]> {
  await ensureFolderDefinitions(provider);
  const file = cache ?? emptyFile();
  const next = file.folders.filter((f) => !isSelfOrChild(f, path));
  if (next.length !== file.folders.length) {
    file.folders = next;
    cache = file;
    notify();
    try {
      await writeAppDataFile(APP_DATA_KEY, DRIVE_FILE_NAME, file, provider);
    } catch {
      // 書けなくてもメモリ上は有効
    }
  }
  return file.folders;
}

/**
 * フォルダ定義の名前を変える。**子の定義も追従させる** — 親だけ変えると
 * "旧親/子" が取り残され、ツリー上で旧名のフォルダが生き残ってしまう。
 * 返り値は反映後の一覧。
 */
export async function renameFolderDefinition(
  from: string,
  to: string,
  provider: StorageProvider = getActiveProvider(),
): Promise<string[]> {
  await ensureFolderDefinitions(provider);
  const file = cache ?? emptyFile();
  const fromTrimmed = from.trim();
  const toTrimmed = to.trim();
  if (!fromTrimmed || !toTrimmed) return file.folders;

  let changed = false;
  const renamed = file.folders.map((f) => {
    if (!isSelfOrChild(f, fromTrimmed)) return f;
    changed = true;
    // 子は親部分だけ差し替え、子側の表記はそのまま残す
    return `${toTrimmed}${f.trim().slice(fromTrimmed.length)}`;
  });
  if (!changed) return file.folders;

  // 変更後に既存と重複しうる（"A" → "B" で "B" が既にある）ので小文字比較で畳む
  const seen = new Set<string>();
  const next: string[] = [];
  for (const f of renamed) {
    const key = f.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    next.push(f);
  }

  file.folders = next;
  cache = file;
  notify();
  try {
    await writeAppDataFile(APP_DATA_KEY, DRIVE_FILE_NAME, file, provider);
  } catch {
    // 書けなくてもメモリ上は有効
  }
  return file.folders;
}
