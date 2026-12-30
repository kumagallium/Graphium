// ローカルストレージプロバイダー（IndexedDB ベース）
// Google アカウント不要でオフライン利用可能

import type { StorageProvider, AuthState, MediaUploadResult } from "../types";
import type { GraphiumDocument, GraphiumFile } from "../../document-types";
import { migrateToLatest } from "../../document-migration";
import { assertNotePages } from "../../document-shape";
import { assertWritableDocumentVersion } from "../../document-version-gate";
import { stampDocumentVersion } from "../../document-version";
import { newId } from "../../id";
import { assertValidAppDataKey, isValidAppDataKey } from "../app-data-key";
import { isPrototypeKey } from "../../own-table";

const DEFAULT_DB_NAME = "graphium-local";
const DB_VERSION = 1;

// 開く DB の名前。既定は本人用の `graphium-local`。見本モード（features/demo）だけ
// `graphium-demo-<id>` に差し替えて、本人のノートと混ざらないようにする。
// このプロバイダは 1 画面に 1 つしか作らないので、モジュール変数で持つ
// （helper の withStore / getAll が this を持たないため）。
let dbName = DEFAULT_DB_NAME;

// IndexedDB ストア名
const STORE_FILES = "files";        // ノートファイル
const STORE_MEDIA = "media";        // メディアファイル（Blob）

// ノートと同じストアに同居する、ノートでない記録の id の接頭辞（アプリのデータ・ナレッジ・スキル）。
// 種類を増やすときはここに足す。足し忘れると、通常ノートの一覧と「全ノートを書き出す」に混ざる
const NON_NOTE_ID_PREFIXES = ["__app__", "__wiki__", "__skill__"] as const;
const isNoteRecordId = (id: string) => !NON_NOTE_ID_PREFIXES.some((prefix) => id.startsWith(prefix));

/** IndexedDB から DB を取得 */
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** IndexedDB トランザクションヘルパー */
async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** 全件取得ヘルパー */
async function getAll<T>(storeName: string): Promise<T[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// 認証状態リスナー
let authListeners: Array<(state: AuthState) => void> = [];
let signedIn = false;
// Blob URL キャッシュ（local-media:// → blob: の変換結果を再利用）
const mediaBlobCache = new Map<string, string>();

export class LocalStorageProvider implements StorageProvider {
  readonly id = "local";
  readonly displayName = "Local (Offline)";

  /**
   * `dbName` を渡すと、その名前の IndexedDB を使う（見本モード用）。省略時は本人用の DB。
   * `seed` は init の中で、サインイン状態になる前に 1 度だけ呼ぶ（見本の束の読み込み）。
   * サインイン後に呼ぶと、ノート一覧の取得が先に走って空の一覧を掴む
   */
  constructor(opts?: { dbName?: string; seed?: (provider: StorageProvider) => Promise<void> }) {
    if (opts?.dbName) dbName = opts.dbName;
    this.seed = opts?.seed;
  }

  private seed?: (provider: StorageProvider) => Promise<void>;
  private seedPromise: Promise<void> | null = null;

  /** いま使っている IndexedDB の名前（見本の「最初から」が消す対象） */
  get dbName(): string {
    return dbName;
  }

  async init(): Promise<void> {
    // IndexedDB が使えるか確認
    await openDB();
    // 初期データの流し込み（見本モードだけ）。並行して init が呼ばれても 1 度だけ走らせる
    if (this.seed) {
      if (!this.seedPromise) this.seedPromise = this.seed(this);
      await this.seedPromise;
    }
    // ローカルは即座にサインイン状態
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
    const records = await getAll<{ id: string; name: string; content: GraphiumDocument; modifiedTime: string; createdTime: string }>(STORE_FILES);
    return records
      .filter((r) => isNoteRecordId(r.id) && !isPrototypeKey(r.id))
      .map((r) => ({
        id: r.id,
        name: r.name,
        modifiedTime: r.modifiedTime,
        createdTime: r.createdTime,
      }))
      .sort((a, b) => new Date(b.modifiedTime).getTime() - new Date(a.modifiedTime).getTime());
  }

  async loadFile(fileId: string): Promise<GraphiumDocument> {
    const record = await withStore<any>(STORE_FILES, "readonly", (store) =>
      store.get(fileId)
    );
    if (!record) throw new Error(`ファイルが見つかりません: ${fileId}`);
    return assertNotePages(migrateToLatest(record.content, fileId));
  }

  async loadFileRaw(fileId: string): Promise<GraphiumDocument> {
    const record = await withStore<any>(STORE_FILES, "readonly", (store) =>
      store.get(fileId)
    );
    if (!record) throw new Error(`ファイルが見つかりません: ${fileId}`);
    return record.content as GraphiumDocument;
  }

  async createFile(title: string, content: GraphiumDocument): Promise<string> {
    // 新しく作る文書にも、書く番号を本文から付ける（外から渡る文書が 版 7 の形を含むことがある）
    content = stampDocumentVersion(content);
    const id = newId();
    const now = new Date().toISOString();
    const name = `${title}.graphium.json`;
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.put({ id, name, content, modifiedTime: now, createdTime: now })
    );
    return id;
  }

  async saveFile(fileId: string, content: GraphiumDocument): Promise<void> {
    assertWritableDocumentVersion(content);
    // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7。ふつうの文書は同じ参照のまま）
    content = stampDocumentVersion(content);
    const existing = await withStore<any>(STORE_FILES, "readonly", (store) =>
      store.get(fileId)
    );
    const now = new Date().toISOString();
    const name = `${content.title}.graphium.json`;
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.put({
        id: fileId,
        name,
        content,
        modifiedTime: now,
        createdTime: existing?.createdTime ?? now,
      })
    );
  }

  async deleteFile(fileId: string): Promise<void> {
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.delete(fileId)
    );
  }

  async uploadMedia(file: File): Promise<MediaUploadResult> {
    const id = newId();
    const blob = new Blob([await file.arrayBuffer()], { type: file.type });

    // IndexedDB にメタデータと Blob を保存
    await withStore(STORE_MEDIA, "readwrite", (store) =>
      store.put({ id, name: file.name, mimeType: file.type, blob, createdTime: new Date().toISOString() })
    );

    // 永続的な URL 形式（セッションをまたいで有効）
    const url = `local-media://${id}`;
    return { fileId: id, url, name: file.name, mimeType: file.type };
  }

  async getMediaBlobUrl(fileId: string): Promise<string> {
    // Blob URL キャッシュ（同一セッション内で再利用）
    const cached = mediaBlobCache.get(fileId);
    if (cached) return cached;

    const record = await withStore<any>(STORE_MEDIA, "readonly", (store) =>
      store.get(fileId)
    );
    if (!record?.blob) throw new Error(`メディアが見つかりません: ${fileId}`);
    const blobUrl = URL.createObjectURL(record.blob);
    mediaBlobCache.set(fileId, blobUrl);
    return blobUrl;
  }

  async readMediaBytes(fileId: string, maxBytes?: number): Promise<Uint8Array | undefined> {
    const record = await withStore<any>(STORE_MEDIA, "readonly", (store) =>
      store.get(fileId)
    );
    const blob: Blob | undefined = record?.blob;
    if (!blob) return undefined;
    if (maxBytes != null && blob.size > maxBytes) return undefined;
    return new Uint8Array(await blob.arrayBuffer());
  }

  extractFileId(url: string): string | null {
    // url は他人の JSON のブロックからも来る（文字列とは限らない）。文字列でなければ、手元の素材を指していない
    if (typeof url !== "string") return null;
    // local-media://{fileId} 形式から ID を抽出
    const match = url.match(/^local-media:\/\/(.+)$/);
    return match ? match[1] : null;
  }

  async getUserEmail(): Promise<string | null> {
    return null;
  }

  // ローカルはリビジョン管理なし
  // getRevisionId は定義しない（オプショナル）

  async authedFetch(_url: string, _options?: RequestInit): Promise<Response> {
    throw new Error("ローカルストレージでは authedFetch は使用できません");
  }

  // --- アプリデータ（インデックスファイル等を IndexedDB に保存） ---

  async readAppData(key: string): Promise<unknown | null> {
    try {
      const record = await withStore<any>(STORE_FILES, "readonly", (store) =>
        store.get(`__app__${key}`)
      );
      return record?.content ?? null;
    } catch {
      return null;
    }
  }

  async readAppDataStrict(key: string): Promise<unknown | null> {
    // IndexedDB の失敗は握りつぶさない
    const record = await withStore<any>(STORE_FILES, "readonly", (store) => store.get(`__app__${key}`));
    return record?.content ?? null;
  }

  async writeAppData(key: string, data: unknown): Promise<void> {
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.put({ id: `__app__${key}`, name: key, content: data, modifiedTime: new Date().toISOString(), createdTime: new Date().toISOString() })
    );
  }

  async listAppDataKeys(prefix: string): Promise<string[]> {
    assertValidAppDataKey(prefix, "prefix");
    const start = `__app__${prefix}`;
    const db = await openDB();
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, "readonly");
      const req = tx
        .objectStore(STORE_FILES)
        .getAllKeys(IDBKeyRange.bound(start, `${start}\uffff`));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return keys
      // `:` 入りの既存キーは新 API の対象外（Rust・サーバーと結果をそろえる）
      .filter(
        (k): k is string =>
          typeof k === "string" &&
          k.startsWith(start) &&
          isValidAppDataKey(k.slice("__app__".length)),
      )
      .map((k) => k.slice("__app__".length));
  }

  async deleteAppData(key: string): Promise<void> {
    assertValidAppDataKey(key);
    await withStore(STORE_FILES, "readwrite", (store) => store.delete(`__app__${key}`));
  }

  // --- メディア管理 ---

  async renameMedia(fileId: string, newName: string): Promise<void> {
    const record = await withStore<any>(STORE_MEDIA, "readonly", (store) =>
      store.get(fileId)
    );
    if (record) {
      record.name = newName;
      await withStore(STORE_MEDIA, "readwrite", (store) => store.put(record));
    }
  }

  async deleteMedia(fileId: string): Promise<void> {
    await withStore(STORE_MEDIA, "readwrite", (store) =>
      store.delete(fileId)
    );
  }

  async listMediaFiles(): Promise<{ id: string; name: string; mimeType: string; createdTime: string }[]> {
    // saveMediaText で入れた原文テキストレコードは blob を持たないので、メディア一覧からは除外する
    const records = await getAll<{ id: string; name: string; mimeType: string; createdTime: string; blob?: Blob }>(STORE_MEDIA);
    return records
      .filter((r) => r.blob != null && !isPrototypeKey(r.id))
      .map((r) => ({ id: r.id, name: r.name, mimeType: r.mimeType, createdTime: r.createdTime }));
  }

  // --- メディア原文テキスト（B-persist: URL Reader 原文などの永続保存） ---

  async saveMediaText(fileId: string, text: string): Promise<void> {
    // STORE_MEDIA に textContent レコードとして保存する。バイナリ blob レコードと id 空間は
    // 共有するが、saveMediaText の fileId は呼び出し側が別途発行するため別レコードになる。
    await withStore(STORE_MEDIA, "readwrite", (store) =>
      store.put({ id: fileId, textContent: text, mimeType: "text/plain", createdTime: new Date().toISOString() })
    );
  }

  async loadMediaText(fileId: string): Promise<string | undefined> {
    const record = await withStore<{ textContent?: string } | undefined>(STORE_MEDIA, "readonly", (store) =>
      store.get(fileId)
    );
    return typeof record?.textContent === "string" ? record.textContent : undefined;
  }

  async deleteMediaText(fileId: string): Promise<void> {
    // textContent レコードもバイナリと同じ STORE_MEDIA に居るので delete は共通。
    // 呼び出し側は saveMediaText で発行したキーだけを渡すこと（バイナリの id とは
    // 名前空間が分かれている前提）。
    await withStore(STORE_MEDIA, "readwrite", (store) => store.delete(fileId));
  }

  clearCache(): void {
    // ローカルにキャッシュ管理は不要
  }

  // --- Wiki ドキュメント CRUD ---

  async listWikiFiles(): Promise<GraphiumFile[]> {
    const records = await getAll<{ id: string; name: string; modifiedTime: string; createdTime: string }>(STORE_FILES);
    const wikiRecords = records.filter((r) => r.id.startsWith("__wiki__") && !isPrototypeKey(r.id.replace("__wiki__", "")));
    console.log(`[wiki-debug] LocalProvider.listWikiFiles: total records=${records.length}, wiki records=${wikiRecords.length}`, wikiRecords.map(r => r.id));
    return wikiRecords
      .map((r) => ({
        id: r.id.replace("__wiki__", ""),
        name: r.name,
        modifiedTime: r.modifiedTime,
        createdTime: r.createdTime,
      }))
      .sort((a, b) => new Date(b.modifiedTime).getTime() - new Date(a.modifiedTime).getTime());
  }

  async loadWikiFile(fileId: string): Promise<GraphiumDocument> {
    const record = await withStore<any>(STORE_FILES, "readonly", (store) =>
      store.get(`__wiki__${fileId}`)
    );
    if (!record) throw new Error(`Wiki が見つかりません: ${fileId}`);
    return assertNotePages(migrateToLatest(record.content, fileId));
  }

  async createWikiFile(title: string, content: GraphiumDocument): Promise<string> {
    // 新しく作る文書にも、書く番号を本文から付ける（外から渡る文書が 版 7 の形を含むことがある）
    content = stampDocumentVersion(content);
    const id = newId();
    const now = new Date().toISOString();
    const name = `${title}.graphium.json`;
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.put({ id: `__wiki__${id}`, name, content, modifiedTime: now, createdTime: now })
    );
    return id;
  }

  async saveWikiFile(fileId: string, content: GraphiumDocument): Promise<void> {
    assertWritableDocumentVersion(content);
    // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7。ふつうの文書は同じ参照のまま）
    content = stampDocumentVersion(content);
    const key = `__wiki__${fileId}`;
    const existing = await withStore<any>(STORE_FILES, "readonly", (store) =>
      store.get(key)
    );
    const now = new Date().toISOString();
    const name = `${content.title}.graphium.json`;
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.put({
        id: key,
        name,
        content,
        modifiedTime: now,
        createdTime: existing?.createdTime ?? now,
      })
    );
  }

  async deleteWikiFile(fileId: string): Promise<void> {
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.delete(`__wiki__${fileId}`)
    );
  }

  // --- Skill ドキュメント CRUD ---

  async listSkillFiles(): Promise<GraphiumFile[]> {
    const records = await getAll<{ id: string; name: string; modifiedTime: string; createdTime: string }>(STORE_FILES);
    const skillRecords = records.filter((r) => r.id.startsWith("__skill__") && !isPrototypeKey(r.id.replace("__skill__", "")));
    return skillRecords
      .map((r) => ({
        id: r.id.replace("__skill__", ""),
        name: r.name,
        modifiedTime: r.modifiedTime,
        createdTime: r.createdTime,
      }))
      .sort((a, b) => new Date(b.modifiedTime).getTime() - new Date(a.modifiedTime).getTime());
  }

  async loadSkillFile(fileId: string): Promise<GraphiumDocument> {
    const record = await withStore<any>(STORE_FILES, "readonly", (store) =>
      store.get(`__skill__${fileId}`)
    );
    if (!record) throw new Error(`Skill が見つかりません: ${fileId}`);
    return record.content;
  }

  async createSkillFile(title: string, content: GraphiumDocument): Promise<string> {
    // 新しく作る文書にも、書く番号を本文から付ける（外から渡る文書が 版 7 の形を含むことがある）
    content = stampDocumentVersion(content);
    const id = newId();
    const now = new Date().toISOString();
    const name = `${title}.skill.graphium.json`;
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.put({ id: `__skill__${id}`, name, content, modifiedTime: now, createdTime: now })
    );
    return id;
  }

  async saveSkillFile(fileId: string, content: GraphiumDocument): Promise<void> {
    assertWritableDocumentVersion(content);
    // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7。ふつうの文書は同じ参照のまま）
    content = stampDocumentVersion(content);
    const key = `__skill__${fileId}`;
    const existing = await withStore<any>(STORE_FILES, "readonly", (store) =>
      store.get(key)
    );
    const now = new Date().toISOString();
    const name = `${content.title}.skill.graphium.json`;
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.put({
        id: key,
        name,
        content,
        modifiedTime: now,
        createdTime: existing?.createdTime ?? now,
      })
    );
  }

  async deleteSkillFile(fileId: string): Promise<void> {
    await withStore(STORE_FILES, "readwrite", (store) =>
      store.delete(`__skill__${fileId}`)
    );
  }
}
