// ──────────────────────────────────────────────
// アプリ付随データ（インデックス類）の読み書き。
//
// 保存先はプロバイダで二分される:
//   - readAppData/writeAppData を持つプロバイダ（local / filesystem / server-fs）
//     → キー指定でそのまま委譲する
//   - Google Drive → Graphium フォルダ直下の隠しファイルを直接読み書きする
//
// note-index / media-index は同等の処理をそれぞれ内側に持っている（歴史的経緯）。
// 新しいインデックスはここを使い、重複をこれ以上増やさない。
// ──────────────────────────────────────────────

import { getActiveProvider } from "./registry";
import type { StorageProvider } from "./types";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

type ProviderCache = {
  folderId: string | null;
  fileIds: Map<string, string>;
};

let providerCaches = new WeakMap<StorageProvider, ProviderCache>();

function cacheFor(provider: StorageProvider): ProviderCache {
  const cached = providerCaches.get(provider);
  if (cached) return cached;
  const created: ProviderCache = { folderId: null, fileIds: new Map() };
  providerCaches.set(provider, created);
  return created;
}

/** サインアウト時にキャッシュを捨てる */
export function clearAppDataFileCache(): void {
  providerCaches = new WeakMap();
}

async function getFolderId(provider: StorageProvider): Promise<string> {
  const cache = cacheFor(provider);
  if (cache.folderId) return cache.folderId;
  const query = `name='Graphium' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const res = await provider.authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`,
  );
  const data = await res.json();
  const id = data.files?.[0]?.id;
  if (!id) throw new Error("Graphium フォルダが見つかりません");
  cache.folderId = id;
  return id;
}

async function findFileId(provider: StorageProvider, driveFileName: string): Promise<string | null> {
  const cache = cacheFor(provider);
  const cached = cache.fileIds.get(driveFileName);
  if (cached) return cached;
  const folderId = await getFolderId(provider);
  const query = `name='${driveFileName}' and '${folderId}' in parents and trashed=false`;
  const res = await provider.authedFetch(
    `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`,
  );
  const data = await res.json();
  const id = data.files?.[0]?.id;
  if (!id) return null;
  cache.fileIds.set(driveFileName, id);
  return id;
}

/**
 * アプリ付随データを読む。存在しなければ null。
 * @param key readAppData 用のキー（プロバイダ側のファイル名になる）
 * @param driveFileName Google Drive でのファイル名（隠しファイル）
 */
export async function readAppDataFile<T>(
  key: string,
  driveFileName: string,
  provider: StorageProvider = getActiveProvider(),
): Promise<T | null> {
  if (provider.readAppData) {
    return ((await provider.readAppData(key)) as T | null) ?? null;
  }
  const fileId = await findFileId(provider, driveFileName);
  if (!fileId) return null;
  const res = await provider.authedFetch(`${DRIVE_API}/files/${fileId}?alt=media`);
  return (await res.json()) as T;
}

/**
 * readAppDataFile と同じだが、「無い」と「読めない」を分ける: 無ければ null、
 * 読み取りの失敗・壊れた中身は例外にする。
 *
 * readAppDataFile は、保存先によっては失敗も null で返す（デスクトップの filesystem・
 * セルフホストの server-fs）。読めないときに空として進めてはいけないデータ
 *（AI の扱いの印 — 空にすると「参照しない」の資料が AI に渡る）は、こちらで読む。
 */
export async function readAppDataFileStrict<T>(
  key: string,
  driveFileName: string,
  provider: StorageProvider = getActiveProvider(),
): Promise<T | null> {
  if (provider.readAppDataStrict) {
    return ((await provider.readAppDataStrict(key)) as T | null) ?? null;
  }
  if (provider.readAppData) {
    return ((await provider.readAppData(key)) as T | null) ?? null;
  }
  const cache = cacheFor(provider);
  let fileId = cache.fileIds.get(driveFileName) ?? null;
  if (!fileId) {
    const folderId = await getFolderId(provider);
    const query = `name='${driveFileName}' and '${folderId}' in parents and trashed=false`;
    const list = await provider.authedFetch(
      `${DRIVE_API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`,
    );
    // 一覧の取得に失敗したときの応答（エラーの JSON）を「ファイルが無い」と読まない
    if (!list.ok) throw new Error(`appdata lookup failed: ${list.status}`);
    fileId = (await list.json()).files?.[0]?.id ?? null;
    if (!fileId) return null;
    cache.fileIds.set(driveFileName, fileId);
  }
  const res = await provider.authedFetch(`${DRIVE_API}/files/${fileId}?alt=media`);
  if (!res.ok) throw new Error(`appdata read failed: ${res.status}`);
  return (await res.json()) as T;
}

/** アプリ付随データを書く（無ければ作る） */
export async function writeAppDataFile(
  key: string,
  driveFileName: string,
  data: unknown,
  provider: StorageProvider = getActiveProvider(),
): Promise<void> {
  if (provider.writeAppData) {
    await provider.writeAppData(key, data);
    return;
  }
  const body = JSON.stringify(data);
  const fileId = await findFileId(provider, driveFileName);
  if (fileId) {
    await provider.authedFetch(`${UPLOAD_API}/files/${fileId}?uploadType=media`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    });
    return;
  }
  const folderId = await getFolderId(provider);
  const boundary = "graphium_appdata_boundary";
  const metadata = JSON.stringify({ name: driveFileName, parents: [folderId] });
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n` +
    `--${boundary}--`;
  const res = await provider.authedFetch(`${UPLOAD_API}/files?uploadType=multipart&fields=id`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: multipart,
  });
  const created = await res.json();
  if (created?.id) cacheFor(provider).fileIds.set(driveFileName, created.id);
}
