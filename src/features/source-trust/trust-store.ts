// ──────────────────────────────────────────────
// 「AI の扱い」の印の保存と復元（アプリ側）。
//
// 保存先は appdata（folders と同じ仕組み）。ストレージプロバイダ経由で同期されるので、
// 別の端末でも同じ印が効く。ノート JSON にも索引にも書かない。
//
// フォルダ定義（folder-store）との違い:
//   - 書けなかったら呼び出し側に知らせる（例外）。印は「次に起動したら消えていた」では困る
//     —「参照しない」が黙って消えると、外したはずの資料が AI に渡る
//   - 古い版は読める欄を読む。知っている版より新しければ読めない扱い（送らない側）
//   - 変わったら購読者に知らせる（一覧の印・チャットの範囲がすぐ変わるように）
// ──────────────────────────────────────────────

import { useSyncExternalStore } from "react";
import { readAppDataFileStrict, writeAppDataFile } from "../../lib/storage/app-data-file";
import { getActiveProvider } from "../../lib/storage/registry";
import type { StorageProvider } from "../../lib/storage/types";
import { trustKey, type SourceTrust } from "./trust";
import {
  emptyTrustFile,
  parseTrustFile,
  TRUST_APP_DATA_KEY,
  TRUST_DRIVE_FILE_NAME,
  TRUST_FILE_VERSION,
  type TrustFile,
} from "./trust-file-format";

const EMPTY: TrustFile = emptyTrustFile();

let cache: TrustFile | null = null;
let loading: Promise<TrustFile> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** サインアウト・プロバイダ切り替え時に読み直させる */
export function clearTrustFileCache(): void {
  cache = null;
  loading = null;
  notify();
}

/** いま読めている印（まだ読めていなければ空）。同期で要る所（一覧の描画など）用 */
export function getTrustFileSnapshot(): TrustFile {
  return cache ?? EMPTY;
}

/** 印を読み終えているか（AI に渡す前に ensureTrustFile を待つかの判断用） */
export function isTrustFileLoaded(): boolean {
  return cache !== null;
}

export function subscribeTrustFile(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * appdata から読み込む（成功したら以降はキャッシュ）。ファイルが無ければ空で確定する。
 * 読み込み自体の失敗（プロバイダの初期化前・通信の失敗）はキャッシュを確定せず例外にする
 * — 空として進めると、「参照しない」の資料が AI に渡る。呼び出し側が止めるか決める。
 */
export async function ensureTrustFile(provider: StorageProvider = getActiveProvider()): Promise<TrustFile> {
  if (cache) return cache;
  if (!loading) {
    loading = (async () => {
      try {
        // 「無い」（null）だけを空として読む。読み取りの失敗・壊れた中身はここで例外になる
        const file = await readTrustFile(provider);
        cache = file;
        notify();
        return file;
      } finally {
        loading = null;
      }
    })();
  }
  return loading;
}

/**
 * 印を読む。読めなかったときは空を返す（一覧の印の表示など、止めるほどでない所用）。
 * AI に資料を渡す経路では使わない — そちらは ensureTrustFile の失敗で止めること。
 */
export async function loadTrustFileForDisplay(provider: StorageProvider = getActiveProvider()): Promise<TrustFile> {
  try {
    return await ensureTrustFile(provider);
  } catch {
    return EMPTY;
  }
}

/** 保存先の印を読む。「無い」は空、読み取りの失敗・壊れた中身・知らない版は例外 */
async function readTrustFile(provider: StorageProvider): Promise<TrustFile> {
  const read = await readAppDataFileStrict<unknown>(TRUST_APP_DATA_KEY, TRUST_DRIVE_FILE_NAME, provider);
  if (read !== null && (typeof read !== "object" || Array.isArray(read))) {
    throw new Error("AI handling marks file is not an object");
  }
  return parseTrustFile(read);
}

// 書き込みは 1 本ずつ（同時に読み直すと、後の書き込みが先の変更を消す）
let updateChain: Promise<unknown> = Promise.resolve();

function update(
  mutate: (file: TrustFile) => TrustFile | null,
  provider: StorageProvider,
): Promise<TrustFile> {
  const run = updateChain.then(() => applyUpdate(mutate, provider));
  updateChain = run.catch(() => {});
  return run;
}

async function applyUpdate(
  mutate: (file: TrustFile) => TrustFile | null,
  provider: StorageProvider,
): Promise<TrustFile> {
  // 手元の写しでなく、保存先の最新に今回の変更を当てる（別の端末で付いた印を消さない）。
  // 読み直せなければ書かずに例外
  const latest = await readTrustFile(provider);
  const next = mutate(latest);
  if (!next) {
    cache = latest;
    notify();
    return latest;
  }
  const file: TrustFile = { ...next, version: TRUST_FILE_VERSION, updatedAt: new Date().toISOString() };
  // 先に書く。書けなかったら印は変えない（画面だけ変わって、次の起動で戻るのを防ぐ）
  await writeAppDataFile(TRUST_APP_DATA_KEY, TRUST_DRIVE_FILE_NAME, file, provider);
  cache = file;
  notify();
  return file;
}

function withMark(
  marks: Record<string, SourceTrust>,
  keys: readonly string[],
  next: SourceTrust | null,
): Record<string, SourceTrust> | null {
  let changed = false;
  const copy = { ...marks };
  for (const key of keys) {
    if (!key) continue;
    if (next) {
      if (copy[key] !== next) {
        copy[key] = next;
        changed = true;
      }
    } else if (key in copy) {
      delete copy[key];
      changed = true;
    }
  }
  return changed ? copy : null;
}

/** フォルダに印を付ける（null で印なしに戻す）。書けなければ例外 */
export async function setFolderTrust(
  path: string,
  next: SourceTrust | null,
  provider: StorageProvider = getActiveProvider(),
): Promise<TrustFile> {
  return update((file) => {
    const folders = withMark(file.folders, [trustKey(path)], next);
    return folders ? { ...file, folders } : null;
  }, provider);
}

/** ノート（ナレッジのページを含む）にまとめて印を付ける。書けなければ例外 */
export async function setNotesTrust(
  noteIds: readonly string[],
  next: SourceTrust | null,
  provider: StorageProvider = getActiveProvider(),
): Promise<TrustFile> {
  return update((file) => {
    const notes = withMark(file.notes, noteIds, next);
    return notes ? { ...file, notes } : null;
  }, provider);
}

/** 素材にまとめて印を付ける。書けなければ例外 */
export async function setMediaTrust(
  fileIds: readonly string[],
  next: SourceTrust | null,
  provider: StorageProvider = getActiveProvider(),
): Promise<TrustFile> {
  return update((file) => {
    const media = withMark(file.media, fileIds, next);
    return media ? { ...file, media } : null;
  }, provider);
}

function isSelfOrChild(key: string, target: string): boolean {
  return key === target || key.startsWith(`${target}/`);
}

/**
 * フォルダの名前を変えたとき、印も新しい名前へ移す（子フォルダの印も追従）。
 * 移さないと、改名しただけで「参照しない」が外れる。
 * 移した先に既に印があり食い違うときは「参照しない」を残す。
 */
export async function renameFolderTrust(
  from: string,
  to: string,
  provider: StorageProvider = getActiveProvider(),
): Promise<TrustFile> {
  const fromKey = trustKey(from);
  const toKey = trustKey(to);
  return update((file) => {
    if (!fromKey || !toKey || fromKey === toKey) return null;
    let changed = false;
    const folders: Record<string, SourceTrust> = {};
    const moved: [string, SourceTrust][] = [];
    for (const [key, trust] of Object.entries(file.folders)) {
      if (isSelfOrChild(key, fromKey)) {
        moved.push([`${toKey}${key.slice(fromKey.length)}`, trust]);
        changed = true;
      } else {
        folders[key] = trust;
      }
    }
    if (!changed) return null;
    for (const [key, trust] of moved) {
      folders[key] = folders[key] === "excluded" || trust === "excluded" ? "excluded" : trust;
    }
    return { ...file, folders };
  }, provider);
}

/** フォルダを削除したとき、そのフォルダ（と子）の印を除く */
export async function removeFolderTrust(
  path: string,
  provider: StorageProvider = getActiveProvider(),
): Promise<TrustFile> {
  const target = trustKey(path);
  return update((file) => {
    if (!target) return null;
    const entries = Object.entries(file.folders);
    const kept = entries.filter(([key]) => !isSelfOrChild(key, target));
    return kept.length === entries.length ? null : { ...file, folders: Object.fromEntries(kept) };
  }, provider);
}

/** 印を購読する React フック（変わると再描画する） */
export function useTrustFile(): TrustFile {
  return useSyncExternalStore(subscribeTrustFile, getTrustFileSnapshot, getTrustFileSnapshot);
}

/** テスト用: キャッシュを直接置く */
export function __setTrustFileForTest(file: TrustFile | null): void {
  cache = file;
  loading = null;
  notify();
}
