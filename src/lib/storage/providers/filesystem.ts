// ローカルファイルシステムプロバイダー（Tauri IPC 経由）
// ~/Documents/Graphium/notes/ に .json ファイルとして保存する
// デスクトップアプリ専用 — Web 版では使用不可

import { invoke } from "@tauri-apps/api/core";
import type { StorageProvider, AuthState, MediaUploadResult } from "../types";
import type { GraphiumDocument, GraphiumFile } from "../../document-types";
import { migrateToLatest } from "../../document-migration";
import { assertNotePages } from "../../document-shape";
import { assertWritableDocumentVersion } from "../../document-version-gate";
import { stampDocumentVersion } from "../../document-version";
import { bytesToBase64 } from "@/lib/base64";
import { assertValidAppDataKey } from "../app-data-key";
import { isSafeStorageId } from "../safe-id";
import { isPrototypeKey } from "../../own-table";

/** Rust 側 FileInfo の型 */
type RustFileInfo = {
  id: string;
  name: string;
  modified_time: string;
  created_time: string;
};

/** Rust 側 MediaFileInfo の型 */
type RustMediaFileInfo = {
  id: string;
  name: string;
  mime_type: string;
  created_time: string;
};

/** Rust の RAW_BODY_UNSUPPORTED と揃える（生バイトの本文を受け取れない環境） */
const RAW_BODY_UNSUPPORTED = "RAW_BODY_UNSUPPORTED";
// 生バイトを受け取れるかの確認結果（プロセス内で 1 回）。同時に来た保存は同じ確認を待つ。
// Tauri は custom protocol に 1 度失敗すると以後 postMessage を使い続けるので、
// 「受け取れない」は覚えたままでよい
let rawBodySupport: Promise<boolean> | null = null;

/** 本体を送る前に 1 バイトで確かめる（大きい配列を JSON にする無駄を避ける） */
function canSendRawBody(): Promise<boolean> {
  rawBodySupport ??= invoke("probe_raw_body", new Uint8Array(1)).then(
    () => true,
    (err) => {
      // 一時的な失敗は覚えない（今回は base64、次の保存で確かめ直す）
      if (!String(err).includes(RAW_BODY_UNSUPPORTED)) rawBodySupport = null;
      return false;
    },
  );
  return rawBodySupport;
}

/** ヘッダーに載せられる形にする（日本語名のため）。壊れたサロゲートは置き換える */
function encodeHeaderValue(value: string): string {
  return encodeURIComponent(value.replace(/\p{Surrogate}/gu, "\uFFFD"));
}

/** 素材の本体を保存する。生バイトで渡し、受け取れない環境だけ base64 に落とす */
async function saveMediaBytes(fileId: string, file: File): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (await canSendRawBody()) {
    try {
      await invoke("save_media_file_raw", bytes, {
        headers: {
          "x-file-id": encodeHeaderValue(fileId),
          "x-file-name": encodeHeaderValue(file.name),
          "x-file-mime": encodeHeaderValue(file.type),
        },
      });
      return;
    } catch (err) {
      // 書き込み先のエラー（容量不足など）は落とし直さずそのまま投げる
      if (!String(err).includes(RAW_BODY_UNSUPPORTED)) throw err;
      rawBodySupport = Promise.resolve(false);
    }
  }
  // 1 バイトずつ += で組み立てると数十 MB で数分止まる（src/lib/base64.ts 参照）
  await invoke("save_media_file", {
    fileId,
    name: file.name,
    mimeType: file.type,
    data: bytesToBase64(bytes),
  });
}

/** これより大きい素材は分けて読む */
const LARGE_MEDIA_BYTES = 64 * 1024 * 1024;
const MEDIA_CHUNK_BYTES = 16 * 1024 * 1024;
/** 分けて読む上限。これを超える素材は、全部を画面のメモリへ載せない（まとめて読む側が断る） */
const MAX_CHUNKED_MEDIA_BYTES = 1_500_000_000;

/**
 * 大きい素材を生バイトで分けて読む。Base64 の 1 本の文字列だと、元の何倍ものメモリを使い、
 * Windows では 380 MB を超えると受け取れないため。
 * 小さい素材・大きすぎる素材・大きさが分からないときは null（呼び出し側がまとめて読むか、断られる）
 */
async function readLargeMedia(fileId: string): Promise<BlobPart[] | null> {
  const sizeOf = () => invoke<number | null>("meeting_media_file_size", { fileId }).catch(() => null);
  const size = await sizeOf();
  if (typeof size !== "number" || size <= LARGE_MEDIA_BYTES || size > MAX_CHUNKED_MEDIA_BYTES) return null;
  const parts: BlobPart[] = [];
  for (let offset = 0; offset < size; offset += MEDIA_CHUNK_BYTES) {
    const length = Math.min(MEDIA_CHUNK_BYTES, size - offset);
    // 生バイトの通り道が使えない環境では、Tauri は数の配列で返す
    const raw = await invoke<ArrayBuffer | number[]>("read_media_chunk", { fileId, offset, length });
    const chunk = Array.isArray(raw) ? new Uint8Array(raw) : raw;
    if (chunk.byteLength !== length) throw new Error("メディア読み取り失敗: 途中で大きさが変わりました");
    // 読んだそばから Blob に移し、JavaScript 側に全体を溜めない
    parts.push(new Blob([chunk]));
  }
  if ((await sizeOf()) !== size) throw new Error("メディア読み取り失敗: 途中で大きさが変わりました");
  return parts;
}

// 認証状態リスナー
let authListeners: Array<(state: AuthState) => void> = [];
let signedIn = false;
// Blob URL キャッシュ（file-media:// → blob: の変換結果を再利用）
const mediaBlobCache = new Map<string, string>();
/** 読んでいる途中の素材。同じ素材を同時に開いても、読むのは 1 回にする */
const mediaBlobLoading = new Map<string, Promise<string>>();
// サムネイル（fileId@edge → blob URL）。原寸とは別に持つ
const thumbBlobCache = new Map<string, string>();
// list_media_files_cmd は .meta.json を全件読むので、MIME を引くためだけに毎回呼ばない。
// 短時間だけ結果を使い回す（登録直後に古い一覧を掴まないよう寿命は数秒）
let mediaListingCache: { at: number; promise: Promise<RustMediaFileInfo[]> } | null = null;
const MEDIA_LISTING_TTL_MS = 5000;
function listMediaFilesCached(): Promise<RustMediaFileInfo[]> {
  const now = Date.now();
  if (mediaListingCache && now - mediaListingCache.at < MEDIA_LISTING_TTL_MS) return mediaListingCache.promise;
  const promise = invoke<RustMediaFileInfo[]>("list_media_files_cmd");
  mediaListingCache = { at: now, promise };
  promise.catch(() => {
    if (mediaListingCache?.promise === promise) mediaListingCache = null;
  });
  return promise;
}

/**
 * 素材 1 件分の読み出しキャッシュ（原寸・サムネイルの blob URL、一覧）を捨てる。
 * 素材を消したときと、実体を同じ id のまま置き換えたとき（外のアプリで編集した
 * コピーの取り込み）に呼ぶ。捨てないと置き換え前の中身を表示し続ける。
 */
export function forgetFilesystemMediaCache(fileId: string): void {
  const cached = mediaBlobCache.get(fileId);
  if (cached) {
    URL.revokeObjectURL(cached);
    mediaBlobCache.delete(fileId);
  }
  for (const [key, url] of [...thumbBlobCache]) {
    if (key.startsWith(`${fileId}@`)) {
      URL.revokeObjectURL(url);
      thumbBlobCache.delete(key);
    }
  }
  mediaListingCache = null;
}

export class LocalFilesystemProvider implements StorageProvider {
  readonly id = "filesystem";
  readonly displayName = "Local Files";

  async init(): Promise<void> {
    // Tauri IPC が使えることを確認（list で空ディレクトリを作成）
    await invoke("list_note_files");
    signedIn = true;
    authListeners.forEach((fn) => fn(this.getAuthState()));
  }

  signIn(): void {
    signedIn = true;
    authListeners.forEach((fn) => fn(this.getAuthState()));
  }

  signOut(): void {
    signedIn = false;
    authListeners.forEach((fn) => fn(this.getAuthState()));
  }

  getAuthState(): AuthState {
    return { isSignedIn: signedIn, userEmail: null };
  }

  onAuthChange(fn: (state: AuthState) => void): () => void {
    authListeners.push(fn);
    return () => {
      authListeners = authListeners.filter((l) => l !== fn);
    };
  }

  async listFiles(): Promise<GraphiumFile[]> {
    const files = await invoke<RustFileInfo[]>("list_note_files");
    return files.filter((f) => !isPrototypeKey(f.id)).map((f) => ({
      id: f.id,
      name: f.name,
      modifiedTime: f.modified_time,
      createdTime: f.created_time,
    }));
  }

  async loadFile(fileId: string): Promise<GraphiumDocument> {
    const json = await invoke<string>("read_note_file", { fileId });
    return assertNotePages(migrateToLatest(JSON.parse(json) as GraphiumDocument, fileId));
  }

  async loadFileRaw(fileId: string): Promise<GraphiumDocument> {
    const json = await invoke<string>("read_note_file", { fileId });
    return JSON.parse(json) as GraphiumDocument;
  }

  async createFile(title: string, content: GraphiumDocument): Promise<string> {
    // 新しく作る文書にも、書く番号を本文から付ける（外から渡る文書が 版 7 の形を含むことがある）
    content = stampDocumentVersion(content);
    const id = crypto.randomUUID();
    const json = JSON.stringify(content);
    await invoke("write_note_file", { fileId: id, content: json });
    return id;
  }

  async saveFile(fileId: string, content: GraphiumDocument): Promise<void> {
    assertWritableDocumentVersion(content);
    // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7。ふつうの文書は同じ参照のまま）
    content = stampDocumentVersion(content);
    const json = JSON.stringify(content);
    await invoke("write_note_file", { fileId, content: json });
  }

  async deleteFile(fileId: string): Promise<void> {
    await invoke("delete_note_file", { fileId });
  }

  async uploadMedia(file: File): Promise<MediaUploadResult> {
    const id = crypto.randomUUID();
    await saveMediaBytes(id, file);

    // 永続的な URL 形式（セッションをまたいで有効）
    const url = `file-media://${id}`;
    return { fileId: id, url, name: file.name, mimeType: file.type };
  }

  async uploadMediaFromPath(path: string, name: string, mimeType: string): Promise<MediaUploadResult> {
    const id = crypto.randomUUID();
    await invoke<number>("copy_scanned_file_to_media", { path, fileId: id, name, mimeType });
    return { fileId: id, url: `file-media://${id}`, name, mimeType };
  }

  async getMediaBlobUrl(fileId: string, mimeTypeHint?: string): Promise<string> {
    // キャッシュ確認
    const cached = mediaBlobCache.get(fileId);
    if (cached) return cached;
    const loading = mediaBlobLoading.get(fileId);
    if (loading) return loading;
    const load = this.loadMediaBlobUrl(fileId, mimeTypeHint).finally(() => mediaBlobLoading.delete(fileId));
    mediaBlobLoading.set(fileId, load);
    return load;
  }

  private async loadMediaBlobUrl(fileId: string, mimeTypeHint?: string): Promise<string> {
    // 大きい素材（スマホの 4K の動画など）は分けて読む。それ以外は Base64 でまとめて受け取る
    let parts: BlobPart[] | null = await readLargeMedia(fileId);
    if (!parts) {
      const base64Data = await invoke<string>("read_media_file", { fileId });
      const binary = atob(base64Data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      parts = [bytes];
    }

    // MIME は索引のヒントがあればそれを、無ければ一覧（短時間キャッシュ）から引く
    let mimeType = mimeTypeHint ?? "";
    if (!mimeType) {
      const allMedia = await listMediaFilesCached();
      mimeType = allMedia.find((m) => m.id === fileId)?.mime_type ?? "application/octet-stream";
    }

    const blob = new Blob(parts, { type: mimeType });
    const blobUrl = URL.createObjectURL(blob);
    mediaBlobCache.set(fileId, blobUrl);
    return blobUrl;
  }

  async getMediaThumbnailUrl(fileId: string, maxEdge: number): Promise<string> {
    const key = `${fileId}@${maxEdge}`;
    const cached = thumbBlobCache.get(key);
    if (cached) return cached;
    // Rust 側で縮小した画像（数十 KB）。透過のある画像は PNG、それ以外は JPEG で来る。
    // 画像として読めない素材は原寸に落とす
    const base64Data = await invoke<string>("read_media_thumbnail", { fileId, maxEdge });
    const binary = atob(base64Data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: isPng ? "image/png" : "image/jpeg" }));
    thumbBlobCache.set(key, blobUrl);
    return blobUrl;
  }

  async readMediaBytes(fileId: string, maxBytes?: number): Promise<Uint8Array | undefined> {
    let base64Data: string;
    try {
      base64Data = await invoke<string>("read_media_file", { fileId });
    } catch {
      return undefined;
    }
    // Base64 は元の約 4/3 の長さ。デコード前に概算で足切りする
    //（Rust 側が既に全体を返しているので完全な予防にはならないが、
    //  デコードで更に実体分を抱えるのは避けられる）。
    if (maxBytes != null && (base64Data.length * 3) / 4 > maxBytes) return undefined;
    const binary = atob(base64Data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  extractFileId(url: string): string | null {
    // url は他人の JSON のブロックからも来る（文字列とは限らない）。文字列でなければ、手元の素材を指していない
    if (typeof url !== "string") return null;
    // file-media://{fileId} 形式から ID を抽出
    const match = url.match(/^file-media:\/\/(.+)$/);
    if (!match) return null;
    // 他人のノートに仕込まれた `file-media://../../x` や UNC パス（\\host\share）は id として扱わない。
    // 読みに行くと、データフォルダの外のファイルを読む・Windows が SMB 認証を送る
    return isSafeStorageId(match[1]) ? match[1] : null;
  }

  async getUserEmail(): Promise<string | null> {
    return null;
  }

  // リビジョン管理なし（オプショナル、定義しない）

  async authedFetch(_url: string, _options?: RequestInit): Promise<Response> {
    throw new Error(
      "ローカルファイルシステムでは authedFetch は使用できません",
    );
  }

  // --- アプリデータ ---

  async readAppData(key: string): Promise<unknown | null> {
    try {
      const json = await invoke<string | null>("read_app_data", { key });
      if (json === null) return null;
      return JSON.parse(json);
    } catch {
      return null;
    }
  }

  async readAppDataStrict(key: string): Promise<unknown | null> {
    // 失敗（権限・一時的な読み取りの失敗・壊れた JSON）は握りつぶさない
    const json = await invoke<string | null>("read_app_data", { key });
    if (json === null) return null;
    return JSON.parse(json);
  }

  async writeAppData(key: string, data: unknown): Promise<void> {
    const json = JSON.stringify(data);
    await invoke("write_app_data", { key, data: json });
  }

  async listAppDataKeys(prefix: string): Promise<string[]> {
    assertValidAppDataKey(prefix, "prefix");
    // 例外は握りつぶさない（登録漏れが「0 件」に化けないように）
    return await invoke<string[]>("list_app_data_keys", { prefix });
  }

  async deleteAppData(key: string): Promise<void> {
    assertValidAppDataKey(key);
    await invoke("delete_app_data", { key });
  }

  // --- メディア管理 ---

  async renameMedia(fileId: string, newName: string): Promise<void> {
    await invoke("rename_media_file", { fileId, newName });
  }

  async deleteMedia(fileId: string): Promise<void> {
    await invoke("delete_media_file", { fileId });
    forgetFilesystemMediaCache(fileId);
  }

  async listMediaFiles(): Promise<
    { id: string; name: string; mimeType: string; createdTime: string }[]
  > {
    const files = await invoke<RustMediaFileInfo[]>("list_media_files_cmd");
    return files.filter((f) => !isPrototypeKey(f.id)).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mime_type,
      createdTime: f.created_time,
    }));
  }

  // --- メディア原文テキスト（B-persist: URL Reader 原文などの永続保存） ---

  async saveMediaText(fileId: string, text: string): Promise<void> {
    await invoke("save_media_text", { fileId, text });
  }

  async loadMediaText(fileId: string): Promise<string | undefined> {
    try {
      const text = await invoke<string | null>("read_media_text", { fileId });
      return text ?? undefined;
    } catch {
      return undefined;
    }
  }

  async deleteMediaText(fileId: string): Promise<void> {
    try {
      await invoke("delete_media_text", { fileId });
    } catch {
      // 消せなくても呼び出し側の処理は続ける（残るのは孤児の .txt だけ）
    }
  }

  clearCache(): void {
    // Blob URL キャッシュをクリア
    for (const url of mediaBlobCache.values()) {
      URL.revokeObjectURL(url);
    }
    mediaBlobCache.clear();
    for (const url of thumbBlobCache.values()) {
      URL.revokeObjectURL(url);
    }
    thumbBlobCache.clear();
    mediaListingCache = null;
  }

  // --- Wiki ドキュメント CRUD ---

  async listWikiFiles(): Promise<GraphiumFile[]> {
    const files = await invoke<RustFileInfo[]>("list_wiki_files");
    return files.filter((f) => !isPrototypeKey(f.id)).map((f) => ({
      id: f.id,
      name: f.name,
      modifiedTime: f.modified_time,
      createdTime: f.created_time,
    }));
  }

  async loadWikiFile(fileId: string): Promise<GraphiumDocument> {
    const json = await invoke<string>("read_wiki_file", { fileId });
    return assertNotePages(migrateToLatest(JSON.parse(json) as GraphiumDocument, fileId));
  }

  async createWikiFile(title: string, content: GraphiumDocument): Promise<string> {
    // 新しく作る文書にも、書く番号を本文から付ける（外から渡る文書が 版 7 の形を含むことがある）
    content = stampDocumentVersion(content);
    const id = crypto.randomUUID();
    const json = JSON.stringify(content);
    await invoke("write_wiki_file", { fileId: id, content: json });
    return id;
  }

  async saveWikiFile(fileId: string, content: GraphiumDocument): Promise<void> {
    assertWritableDocumentVersion(content);
    // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7。ふつうの文書は同じ参照のまま）
    content = stampDocumentVersion(content);
    const json = JSON.stringify(content);
    await invoke("write_wiki_file", { fileId, content: json });
  }

  async deleteWikiFile(fileId: string): Promise<void> {
    await invoke("delete_wiki_file", { fileId });
  }

  // --- Skill ドキュメント CRUD ---

  async listSkillFiles(): Promise<GraphiumFile[]> {
    const files = await invoke<RustFileInfo[]>("list_skill_files");
    return files.filter((f) => !isPrototypeKey(f.id)).map((f) => ({
      id: f.id,
      name: f.name,
      modifiedTime: f.modified_time,
      createdTime: f.created_time,
    }));
  }

  async loadSkillFile(fileId: string): Promise<GraphiumDocument> {
    const json = await invoke<string>("read_skill_file", { fileId });
    return JSON.parse(json) as GraphiumDocument;
  }

  async createSkillFile(title: string, content: GraphiumDocument): Promise<string> {
    // 新しく作る文書にも、書く番号を本文から付ける（外から渡る文書が 版 7 の形を含むことがある）
    content = stampDocumentVersion(content);
    const id = crypto.randomUUID();
    const json = JSON.stringify(content);
    await invoke("write_skill_file", { fileId: id, content: json });
    return id;
  }

  async saveSkillFile(fileId: string, content: GraphiumDocument): Promise<void> {
    assertWritableDocumentVersion(content);
    // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7。ふつうの文書は同じ参照のまま）
    content = stampDocumentVersion(content);
    const json = JSON.stringify(content);
    await invoke("write_skill_file", { fileId, content: json });
  }

  async deleteSkillFile(fileId: string): Promise<void> {
    await invoke("delete_skill_file", { fileId });
  }
}
