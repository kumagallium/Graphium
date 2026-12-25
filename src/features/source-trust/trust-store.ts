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
import { ownGet, ownHas, ownSet } from "../../lib/own-table";

const EMPTY: TrustFile = emptyTrustFile();

let cache: TrustFile | null = null;
let loading: Promise<TrustFile> | null = null;
// 読み込みの世代。読み込みの開始より後にキャッシュを書き換えたら、遅れて届いた古い中身は捨てる
let generation = 0;
// 保存先の切り替え・サインアウトの回数（前の保存先の中身を持ち越さない）
let epoch = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** サインアウト・プロバイダ切り替え時に読み直させる */
export function clearTrustFileCache(): void {
  generation += 1;
  epoch += 1;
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
    const started = generation;
    const run: Promise<TrustFile> = (async () => {
      // 「無い」（null）だけを空として読む。読み取りの失敗・壊れた中身はここで例外になる
      const file = await readTrustFile(provider);
      if (generation !== started) {
        // 読んでいる間に書き込みがあった → そちらが新しい。捨てられた → 使えない
        if (cache) return cache;
        throw new Error("AI handling marks changed while loading");
      }
      cache = file;
      notify();
      return file;
    })().finally(() => {
      if (loading === run) loading = null;
    });
    loading = run;
  }
  return loading;
}

/**
 * キャッシュを使わず保存先から読み直し、キャッシュも更新する（別の端末で付いた印を拾う）。
 * 消すと戻せない操作の前に使う。読めなければ例外。
 */
export async function reloadTrustFile(provider: StorageProvider = getActiveProvider()): Promise<TrustFile> {
  return update(() => null, provider);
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
  const startedEpoch = epoch;
  const latest = await readTrustFile(provider);
  const next = mutate(latest);
  if (!next) {
    keep(latest, startedEpoch);
    return latest;
  }
  const file: TrustFile = { ...next, version: TRUST_FILE_VERSION, updatedAt: new Date().toISOString() };
  // 先に書く。書けなかったら印は変えない（画面だけ変わって、次の起動で戻るのを防ぐ）
  await writeAppDataFile(TRUST_APP_DATA_KEY, TRUST_DRIVE_FILE_NAME, file, provider);
  keep(file, startedEpoch);
  return file;
}

/** 保存先と合わせた中身をキャッシュに置く。途中で保存先が切り替わっていたら置かない */
function keep(file: TrustFile, startedEpoch: number): void {
  if (epoch !== startedEpoch) return;
  generation += 1;
  cache = file;
  notify();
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
      if (ownGet(copy, key) !== next) {
        ownSet(copy, key, next);
        changed = true;
      }
    } else if (ownHas(copy, key)) {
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
 * フォルダの名前を変える前に、新しい名前にも印を付ける（旧名の印は残す。子フォルダの印も追従）。
 * ノート・メモ・素材を移している間や、途中で失敗したときも、どちらの名前でも「参照しない」が効く。
 * 移した先に既に印があり食い違うときは「参照しない」を残す。
 * 返すのは、移し終えたら消してよい旧名の鍵（dropFolderTrustKeys に渡す）。
 */
export async function copyFolderTrust(
  from: string,
  to: string,
  provider: StorageProvider = getActiveProvider(),
): Promise<string[]> {
  const fromKey = trustKey(from);
  const toKey = trustKey(to);
  let obsolete: string[] = [];
  await update((file) => {
    obsolete = [];
    if (!fromKey || !toKey || fromKey === toKey) return null;
    const moved = Object.entries(file.folders)
      .filter(([key]) => isSelfOrChild(key, fromKey))
      .map(([key, trust]) => [key, `${toKey}${key.slice(fromKey.length)}`, trust] as const);
    if (moved.length === 0) return null;
    const folders = { ...file.folders };
    const targets = new Set<string>();
    for (const [, target, trust] of moved) {
      ownSet(folders, target, ownGet(folders, target) === "excluded" || trust === "excluded" ? "excluded" : trust);
      targets.add(target);
    }
    obsolete = moved.map(([key]) => key).filter((key) => !targets.has(key));
    return { ...file, folders };
  }, provider);
  return obsolete;
}

/** 名前を移し終えたあと、旧名の印を消す */
export async function dropFolderTrustKeys(
  keys: readonly string[],
  provider: StorageProvider = getActiveProvider(),
): Promise<void> {
  if (keys.length === 0) return;
  await update((file) => {
    const folders = withMark(file.folders, keys, null);
    return folders ? { ...file, folders } : null;
  }, provider);
}

/** 中身の移動を挟まずに印だけを移す（コピーして旧名を消す） */
export async function renameFolderTrust(
  from: string,
  to: string,
  provider: StorageProvider = getActiveProvider(),
): Promise<void> {
  await dropFolderTrustKeys(await copyFolderTrust(from, to, provider), provider);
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
  generation += 1;
  cache = file;
  loading = null;
  notify();
}
