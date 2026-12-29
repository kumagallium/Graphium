// 控え（checkpoint）の永続化。版（snapshot-store.ts）とは別物で、番号も名前も持たない。
//
//   checkpoint-index_<noteId> → CheckpointMeta[]
//   checkpoint_<id>           → GraphiumDocument（来歴と会話を除いた全文）
// 区切りに ":" を使わないのは、一覧（listAppDataKeys）と削除（deleteAppData）が
// 英数字・_・- のキーしか受け付けないため。

import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { repairDocumentShape } from "../../lib/document-shape";
import { isValidAppDataKey } from "../../lib/storage/app-data-key";
import { isPlainObject } from "../../lib/shape";
import { withNamedLock } from "./index-lock";
import {
  checkpointContentKey,
  checkpointsToDrop,
  type CheckpointMeta,
  type CheckpointReason,
} from "./checkpoint-rules";

const INDEX_PREFIX = "checkpoint-index_";
const indexKey = (noteId: string) => `${INDEX_PREFIX}${noteId}`;
const docKey = (id: string) => `checkpoint_${id}`;
const lock = <T>(noteId: string, fn: () => Promise<T>) => withNamedLock(`graphium-checkpoint-index-${noteId}`, fn);

// 取った・間引いたことを、開いている履歴に知らせる
const listeners = new Set<(noteId: string) => void>();
export function subscribeCheckpoints(listener: (noteId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
const notify = (noteId: string) => listeners.forEach((listener) => listener(noteId));

/** 一覧を書き換えるための読み込み。読めない・並びでないときは例外にして、上書きさせない */
async function readRawIndex(provider: StorageProvider, noteId: string): Promise<unknown[]> {
  const raw = provider.readAppDataStrict
    ? await provider.readAppDataStrict(indexKey(noteId))
    : await provider.readAppData?.(indexKey(noteId));
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error("控えの一覧を読めない形なので、書き換えません");
  return raw;
}

const isMeta = (item: unknown): item is CheckpointMeta =>
  isPlainObject(item) &&
  typeof item.id === "string" &&
  typeof item.takenAt === "string" &&
  typeof item.contentAt === "string";

async function removeKey(provider: StorageProvider, key: string): Promise<void> {
  if (provider.deleteAppData && isValidAppDataKey(key)) await provider.deleteAppData(key);
  else await provider.writeAppData!(key, null);
}

/**
 * 期限と日ごとの間引きをかけて一覧を書く。一覧を先に書き、全文を後で消す
 * （途中で失敗しても、一覧が無い全文を指さない）。ロックの中で呼ぶ
 */
async function writeThinned(
  provider: StorageProvider,
  noteId: string,
  raw: unknown[],
  now: number,
  changed: boolean,
): Promise<unknown[]> {
  const drop = checkpointsToDrop(raw.filter(isMeta), now);
  if (drop.size === 0 && !changed) return raw;
  const next = raw.filter((item) => !(isMeta(item) && drop.has(item.id)));
  await provider.writeAppData!(indexKey(noteId), next);
  for (const id of drop) {
    await removeKey(provider, docKey(id)).catch((err) => console.error("控えの削除に失敗:", err));
  }
  notify(noteId);
  return next;
}

/** 控えの全文（無ければ null） */
export async function loadCheckpoint(provider: StorageProvider, id: string): Promise<GraphiumDocument | null> {
  const raw = await provider.readAppData?.(docKey(id));
  return isPlainObject(raw) && Array.isArray(raw.pages)
    ? (repairDocumentShape(raw as unknown as GraphiumDocument) as unknown as GraphiumDocument)
    : null;
}

async function hashOf(doc: GraphiumDocument): Promise<string> {
  const bytes = new TextEncoder().encode(checkpointContentKey(doc));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 控えに書く形（来歴と会話は持たない。戻すときは今のノートのものを引き継ぐ） */
export function toCheckpointDocument(doc: GraphiumDocument): GraphiumDocument {
  const { documentProvenance: _provenance, chats: _chats, ...rest } = doc;
  return rest as GraphiumDocument;
}

export async function saveCheckpoint(
  provider: StorageProvider,
  noteId: string,
  doc: GraphiumDocument,
  opts: { reason?: CheckpointReason; now?: number; /** 全文が読めることまで確かめる */ verify?: boolean } = {},
): Promise<void> {
  if (!provider.writeAppData || !provider.readAppData) throw new Error("この保存先は控えに対応していません");
  const now = opts.now ?? Date.now();
  const takenAt = new Date(now).toISOString();
  const content = toCheckpointDocument(doc);
  await lock(noteId, async () => {
    const raw = await readRawIndex(provider, noteId);
    const contentHash = await hashOf(content);
    const latest = raw.filter(isMeta).sort((a, b) => b.takenAt.localeCompare(a.takenAt))[0];
    if (
      latest &&
      latest.contentHash === contentHash &&
      (!opts.verify || (await loadCheckpoint(provider, latest.id)))
    ) {
      // 同じ中身は増やさない。取った時刻は進める（直後に期限切れにしない）。「消す前」の印は足すだけ
      const reason = opts.reason ?? latest.reason;
      const next = raw.map((item) => (item === latest ? { ...latest, takenAt, ...(reason ? { reason } : {}) } : item));
      await writeThinned(provider, noteId, next, now, true);
      return;
    }
    const meta: CheckpointMeta = {
      id: crypto.randomUUID(),
      noteId,
      contentAt: content.modifiedAt || takenAt,
      takenAt,
      contentHash,
      ...(opts.reason ? { reason: opts.reason } : {}),
    };
    // 全文を先に書く（一覧が指す全文が必ずあるように）
    await provider.writeAppData!(docKey(meta.id), content);
    try {
      await writeThinned(provider, noteId, [...raw, meta], now, true);
    } catch (err) {
      // 一覧に載らない全文は残さない（消せなくても、元の失敗を伝える）
      await removeKey(provider, docKey(meta.id)).catch(() => {});
      throw err;
    }
  });
}

/** 新しい順の一覧。開くついでに間引く（間引けなくても一覧は返す） */
export async function listCheckpoints(
  provider: StorageProvider,
  noteId: string,
  now = Date.now(),
): Promise<CheckpointMeta[]> {
  if (!provider.readAppData) return [];
  const raw = await lock(noteId, async () => {
    const current = await readRawIndex(provider, noteId);
    if (!provider.writeAppData) return current;
    return writeThinned(provider, noteId, current, now, false).catch((err) => {
      console.error("控えの間引きに失敗:", err);
      return current;
    });
  });
  return raw.filter(isMeta).sort((a, b) => b.contentAt.localeCompare(a.contentAt));
}

/** ノートを完全に削除したときに、控えも全部消す */
export async function deleteAllCheckpoints(provider: StorageProvider, noteId: string): Promise<void> {
  if (!provider.writeAppData || !provider.readAppData) return;
  await lock(noteId, async () => {
    const metas = (await readRawIndex(provider, noteId)).filter(isMeta);
    if (metas.length === 0) return;
    await removeKey(provider, indexKey(noteId));
    for (const meta of metas) {
      await removeKey(provider, docKey(meta.id)).catch((err) => console.error("控えの削除に失敗:", err));
    }
    notify(noteId);
  });
}

/** 起動後 1 回の掃除。ノートの有無は見ない（ゴミ箱や読み込み失敗と区別できないため） */
export async function sweepCheckpoints(provider: StorageProvider, now = Date.now()): Promise<void> {
  if (!provider.listAppDataKeys || !provider.writeAppData) return;
  for (const key of await provider.listAppDataKeys(INDEX_PREFIX)) {
    await listCheckpoints(provider, key.slice(INDEX_PREFIX.length), now).catch((err) =>
      console.error("控えの掃除に失敗:", err),
    );
  }
}
