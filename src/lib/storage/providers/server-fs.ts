// サーバーファイルシステムプロバイダー（Docker / セルフホスト Web 用）
//
// バックエンドサーバーの /api/storage/* に対して fetch を行い、
// ノート・Wiki・Skill・メディアをサーバー側のファイルシステムに保存する。
// 同じサーバーに複数ブラウザ・端末からアクセスしても同じデータが見える。

import type { StorageProvider, AuthState, MediaUploadResult } from "../types";
import { safeMediaType } from "../../safe-media-type";
import type { GraphiumDocument, GraphiumFile } from "../../document-types";
import { migrateToLatest } from "../../document-migration";
import { assertNotePages } from "../../document-shape";
import { assertWritableDocumentVersion } from "../../document-version-gate";
import { stampDocumentVersion } from "../../document-version";
import { assertValidAppDataKey } from "../app-data-key";
import { isPlainObject, str } from "../../shape";
import { storedRecords } from "../../stored-shape";

const TOKEN_KEY = "graphium_server_token";
// 機能検出キャッシュ（同一セッション内で再問い合わせしない）
let cachedCapabilities: { serverStorage: boolean; requiresAuth: boolean } | null = null;

type ServerFileInfo = {
  id: string;
  name: string;
  modifiedTime: string;
  createdTime: string;
};

type ServerMediaInfo = {
  id: string;
  name: string;
  mimeType: string;
  createdTime: string;
};

/** トークンを取得（localStorage） */
function getToken(): string | null {
  if (typeof localStorage === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

/** トークンを保存 */
export function setServerStorageToken(token: string | null): void {
  if (typeof localStorage === "undefined") return;
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
  cachedCapabilities = null;
}

/** セルフホストの合言葉ヘッダー（GRAPHIUM_AUTH_TOKEN）。storage 以外の API（Web クリップ）も使う */
export function serverAuthHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { "X-Graphium-Token": token } : {};
}

/** サーバー機能を問い合わせ */
export async function fetchCapabilities(): Promise<
  { serverStorage: boolean; requiresAuth: boolean } | null
> {
  if (cachedCapabilities) return cachedCapabilities;
  try {
    const res = await fetch("/api/storage/capabilities", {
      headers: serverAuthHeaders(),
    });
    if (res.status === 401) {
      // トークンが必要だが未設定 / 不一致
      cachedCapabilities = { serverStorage: true, requiresAuth: true };
      return cachedCapabilities;
    }
    if (!res.ok) return null;
    const data = (await res.json()) as { serverStorage: boolean; requiresAuth: boolean };
    if (!isPlainObject(data)) return null;
    cachedCapabilities = data;
    return data;
  } catch {
    return null;
  }
}

/**
 * 一覧の応答を整える。並びでない応答は「読めない」として投げる（空の一覧として扱うと、
 * 索引の組み直しがノートを無いものとして扱う）。id の無い要素は落とす
 */
function fileList<T>(body: unknown): T[] {
  if (!Array.isArray(body)) throw new Error("一覧の応答を読めませんでした");
  return storedRecords<T>(body, {
    required: ["id"],
    fixes: { name: str, mimeType: str, modifiedTime: str, createdTime: str },
    defaults: { name: () => "" },
  });
}

async function authedFetchInternal(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers ?? {});
  for (const [k, v] of Object.entries(serverAuthHeaders())) headers.set(k, v);
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let detail = "";
    try {
      const body = await res.clone().text();
      detail = body.slice(0, 500);
    } catch {
      // ignore
    }
    throw new Error(`Storage API エラー (${res.status}): ${detail}`);
  }
  return res;
}

let authListeners: Array<(state: AuthState) => void> = [];
let signedIn = false;
const mediaBlobCache = new Map<string, string>();

export class ServerFilesystemProvider implements StorageProvider {
  readonly id = "server-fs";
  readonly displayName = "Server (Self-host)";

  async init(): Promise<void> {
    const caps = await fetchCapabilities();
    if (!caps?.serverStorage) {
      throw new Error("サーバーストレージが利用できません");
    }
    if (caps.requiresAuth && !getToken()) {
      throw new Error("認証トークンが必要です");
    }
    // 接続テスト
    await authedFetchInternal("/api/storage/notes");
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

  // --- ノート CRUD ---

  async listFiles(): Promise<GraphiumFile[]> {
    const res = await authedFetchInternal("/api/storage/notes");
    return fileList<ServerFileInfo>(await res.json());
  }

  async loadFile(fileId: string): Promise<GraphiumDocument> {
    const res = await authedFetchInternal(`/api/storage/notes/${encodeURIComponent(fileId)}`);
    const json = (await res.json()) as GraphiumDocument;
    return assertNotePages(migrateToLatest(json, fileId));
  }

  async loadFileRaw(fileId: string): Promise<GraphiumDocument> {
    const res = await authedFetchInternal(`/api/storage/notes/${encodeURIComponent(fileId)}`);
    return (await res.json()) as GraphiumDocument;
  }

  async createFile(_title: string, content: GraphiumDocument): Promise<string> {
    // 新しく作る文書にも、書く番号を本文から付ける（外から渡る文書が 版 7 の形を含むことがある）
    content = stampDocumentVersion(content);
    const id = crypto.randomUUID();
    await authedFetchInternal(`/api/storage/notes/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(content),
    });
    return id;
  }

  async saveFile(fileId: string, content: GraphiumDocument): Promise<void> {
    assertWritableDocumentVersion(content);
    // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7。ふつうの文書は同じ参照のまま）
    content = stampDocumentVersion(content);
    await authedFetchInternal(`/api/storage/notes/${encodeURIComponent(fileId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(content),
    });
  }

  async deleteFile(fileId: string): Promise<void> {
    await authedFetchInternal(`/api/storage/notes/${encodeURIComponent(fileId)}`, {
      method: "DELETE",
    });
  }

  // --- メディア ---

  async uploadMedia(file: File): Promise<MediaUploadResult> {
    const id = crypto.randomUUID();
    const form = new FormData();
    form.append("file", file);
    const res = await authedFetchInternal(`/api/storage/media?id=${encodeURIComponent(id)}`, {
      method: "POST",
      body: form,
    });
    const data = (await res.json()) as { id: string; name: string; mimeType: string };
    return {
      fileId: data.id,
      url: `media-server://${data.id}`,
      name: data.name,
      mimeType: data.mimeType,
    };
  }

  async getMediaBlobUrl(fileId: string): Promise<string> {
    const cached = mediaBlobCache.get(fileId);
    if (cached) return cached;
    const res = await authedFetchInternal(`/api/storage/media/${encodeURIComponent(fileId)}`);
    const raw = await res.blob();
    // blob: の URL を単体で開いても文書として動かないよう、種類を整えてから URL にする
    // （応答の種類は、古いサーバーだと取り込んだ側の申告のまま来る）
    const type = safeMediaType(raw.type);
    const blob = raw.type === type ? raw : new Blob([raw], { type });
    const url = URL.createObjectURL(blob);
    mediaBlobCache.set(fileId, url);
    return url;
  }

  async readMediaBytes(fileId: string, maxBytes?: number): Promise<Uint8Array | undefined> {
    const res = await authedFetchInternal(`/api/storage/media/${encodeURIComponent(fileId)}`);
    if (!res.ok) return undefined;
    // 本文を読む前に Content-Length で足切りする（大きい素材を掴まないため）。
    // 足切りしたら本文を必ず捨てる。読まずに放っておくと、その接続は本文を流し切るまで
    // 開いたまま残る。ブラウザが同じ宛先に張る接続は 6 本までなので、起動時の後追い付与が
    // 大きい素材を 5 件飛ばすと残りは 1 本になる。チャットの応答がそれを使い続けると、
    // 道具の結果を返す要求が出られず、30 秒の上限で時間切れになっていた
    const declared = Number(res.headers.get("content-length"));
    if (maxBytes != null && Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      return undefined;
    }
    const buf = await res.arrayBuffer();
    if (maxBytes != null && buf.byteLength > maxBytes) return undefined;
    return new Uint8Array(buf);
  }

  extractFileId(url: string): string | null {
    // url は他人の JSON のブロックからも来る（文字列とは限らない）。文字列でなければ、手元の素材を指していない
    if (typeof url !== "string") return null;
    const match = url.match(/^media-server:\/\/(.+)$/);
    if (match) return match[1];
    // Legacy 互換: Google Drive プロバイダ時代に登録されたエントリは
    // `https://lh3.googleusercontent.com/d/<uuid>=s0` 形式で url が残っている。
    // server-fs は fileId をそのままファイル名（UUID）として disk に置くため、
    // CDN URL から抽出した id を fileId として扱える。
    const legacyMatch = url.match(/^https:\/\/lh3\.googleusercontent\.com\/d\/([^=/?]+)/);
    return legacyMatch ? legacyMatch[1] : null;
  }

  async getUserEmail(): Promise<string | null> {
    return null;
  }

  async authedFetch(url: string, options?: RequestInit): Promise<Response> {
    return authedFetchInternal(url, options);
  }

  // --- アプリデータ ---

  async readAppData(key: string): Promise<unknown | null> {
    try {
      const res = await fetch(`/api/storage/appdata/${encodeURIComponent(key)}`, {
        headers: serverAuthHeaders(),
      });
      if (res.status === 404) return null;
      if (!res.ok) return null;
      const text = await res.text();
      if (!text || text === "null") return null;
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  async readAppDataStrict(key: string): Promise<unknown | null> {
    // 404 だけが「無い」。それ以外の失敗（認証・サーバーの不調・壊れた JSON）は例外にする
    const res = await fetch(`/api/storage/appdata/${encodeURIComponent(key)}`, {
      headers: serverAuthHeaders(),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`appdata read failed: ${res.status}`);
    const text = await res.text();
    if (!text || text === "null") return null;
    return JSON.parse(text);
  }

  async writeAppData(key: string, data: unknown): Promise<void> {
    await authedFetchInternal(`/api/storage/appdata/${encodeURIComponent(key)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  }

  async listAppDataKeys(prefix: string): Promise<string[]> {
    assertValidAppDataKey(prefix, "prefix");
    const res = await authedFetchInternal(
      `/api/storage/appdata?prefix=${encodeURIComponent(prefix)}`,
    );
    const body = (await res.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) throw new Error("Storage API の応答が不正です（keys なし）");
    return body.keys.filter((k): k is string => typeof k === "string");
  }

  async deleteAppData(key: string): Promise<void> {
    assertValidAppDataKey(key);
    await authedFetchInternal(`/api/storage/appdata/${encodeURIComponent(key)}`, {
      method: "DELETE",
    });
  }

  // --- メディア管理 ---

  async renameMedia(fileId: string, newName: string): Promise<void> {
    await authedFetchInternal(`/api/storage/media/${encodeURIComponent(fileId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName }),
    });
  }

  async deleteMedia(fileId: string): Promise<void> {
    await authedFetchInternal(`/api/storage/media/${encodeURIComponent(fileId)}`, {
      method: "DELETE",
    });
    const cached = mediaBlobCache.get(fileId);
    if (cached) {
      URL.revokeObjectURL(cached);
      mediaBlobCache.delete(fileId);
    }
  }

  async listMediaFiles(): Promise<
    { id: string; name: string; mimeType: string; createdTime: string }[]
  > {
    const res = await authedFetchInternal("/api/storage/media");
    return fileList<ServerMediaInfo>(await res.json());
  }

  // --- メディア原文テキスト（B-persist: URL Reader 原文などの永続保存） ---

  async saveMediaText(fileId: string, text: string): Promise<void> {
    await authedFetchInternal(`/api/storage/media-text/${encodeURIComponent(fileId)}`, {
      method: "PUT",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: text,
    });
  }

  async loadMediaText(fileId: string): Promise<string | undefined> {
    try {
      const res = await fetch(`/api/storage/media-text/${encodeURIComponent(fileId)}`, {
        headers: serverAuthHeaders(),
      });
      if (!res.ok) return undefined;
      const text = await res.text();
      return text || undefined;
    } catch {
      return undefined;
    }
  }

  async deleteMediaText(fileId: string): Promise<void> {
    try {
      await authedFetchInternal(`/api/storage/media-text/${encodeURIComponent(fileId)}`, {
        method: "DELETE",
      });
    } catch {
      // 消せなくても呼び出し側の処理は続ける（残るのは孤児の .txt だけ）
    }
  }

  clearCache(): void {
    for (const url of mediaBlobCache.values()) {
      URL.revokeObjectURL(url);
    }
    mediaBlobCache.clear();
  }

  // --- Wiki ドキュメント CRUD ---

  async listWikiFiles(): Promise<GraphiumFile[]> {
    const res = await authedFetchInternal("/api/storage/wiki");
    return fileList<ServerFileInfo>(await res.json());
  }

  async loadWikiFile(fileId: string): Promise<GraphiumDocument> {
    const res = await authedFetchInternal(`/api/storage/wiki/${encodeURIComponent(fileId)}`);
    return assertNotePages(migrateToLatest((await res.json()) as GraphiumDocument, fileId));
  }

  async createWikiFile(_title: string, content: GraphiumDocument): Promise<string> {
    // 新しく作る文書にも、書く番号を本文から付ける（外から渡る文書が 版 7 の形を含むことがある）
    content = stampDocumentVersion(content);
    const id = crypto.randomUUID();
    await authedFetchInternal(`/api/storage/wiki/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(content),
    });
    return id;
  }

  async saveWikiFile(fileId: string, content: GraphiumDocument): Promise<void> {
    assertWritableDocumentVersion(content);
    // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7。ふつうの文書は同じ参照のまま）
    content = stampDocumentVersion(content);
    await authedFetchInternal(`/api/storage/wiki/${encodeURIComponent(fileId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(content),
    });
  }

  async deleteWikiFile(fileId: string): Promise<void> {
    await authedFetchInternal(`/api/storage/wiki/${encodeURIComponent(fileId)}`, {
      method: "DELETE",
    });
  }

  // --- Skill ドキュメント CRUD ---

  async listSkillFiles(): Promise<GraphiumFile[]> {
    const res = await authedFetchInternal("/api/storage/skills");
    return fileList<ServerFileInfo>(await res.json());
  }

  async loadSkillFile(fileId: string): Promise<GraphiumDocument> {
    const res = await authedFetchInternal(`/api/storage/skills/${encodeURIComponent(fileId)}`);
    return (await res.json()) as GraphiumDocument;
  }

  async createSkillFile(_title: string, content: GraphiumDocument): Promise<string> {
    // 新しく作る文書にも、書く番号を本文から付ける（外から渡る文書が 版 7 の形を含むことがある）
    content = stampDocumentVersion(content);
    const id = crypto.randomUUID();
    await authedFetchInternal(`/api/storage/skills/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(content),
    });
    return id;
  }

  async saveSkillFile(fileId: string, content: GraphiumDocument): Promise<void> {
    assertWritableDocumentVersion(content);
    // 書く番号を本文から付け直す（版 7 の形を含むときだけ 7。ふつうの文書は同じ参照のまま）
    content = stampDocumentVersion(content);
    await authedFetchInternal(`/api/storage/skills/${encodeURIComponent(fileId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(content),
    });
  }

  async deleteSkillFile(fileId: string): Promise<void> {
    await authedFetchInternal(`/api/storage/skills/${encodeURIComponent(fileId)}`, {
      method: "DELETE",
    });
  }
}
