// 署名の永続化。
//
// appData のキー（`:` を使わない）:
//   signature-index-<noteId>    → SignatureRecord[]       （一覧用・軽量）
//   signature-<id>              → 署名の封筒の文字列（正本。パースし直して書き戻さない）
//   signature-receipt-<id>      → RFC 3161 の受領書（base64）

import type { StorageProvider } from "../../lib/storage/types";
import type { SignatureRecord } from "./types";

export const signatureIndexKey = (noteId: string) => `signature-index-${noteId}`;
export const signatureKey = (id: string) => `signature-${id}`;
export const signatureReceiptKey = (id: string) => `signature-receipt-${id}`;

/** この保存先は署名を置けない（appData が無い） */
export function supportsSignatures(provider: StorageProvider): boolean {
  return !!provider.readAppData && !!provider.writeAppData;
}

// 索引は「読む → 変える → 全部書き戻す」方式なので、書き込みをノートごとに直列にする。
// Web Locks があれば同じ端末の別タブとも列を共有する。無い環境では同じタブの中だけで並べる。
const indexLocks = new Map<string, Promise<unknown>>();

type LockManagerLike = { request: <T>(name: string, cb: () => Promise<T>) => Promise<T> };

function webLocks(): LockManagerLike | null {
  const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
  return locks && typeof locks.request === "function" ? locks : null;
}

function withIndexLock<T>(noteId: string, fn: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  if (locks) return locks.request(`graphium-signature-index-${noteId}`, () => fn());
  const prev = indexLocks.get(noteId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  indexLocks.set(noteId, tail);
  void tail.then(() => {
    if (indexLocks.get(noteId) === tail) indexLocks.delete(noteId);
  });
  return run;
}

/** ノートの署名の記録を署名した順に返す（無ければ空配列） */
export async function listSignatures(
  provider: StorageProvider,
  noteId: string,
): Promise<SignatureRecord[]> {
  const raw = await provider.readAppData?.(signatureIndexKey(noteId));
  if (!Array.isArray(raw)) return [];
  return (raw as SignatureRecord[]).slice().sort((a, b) => a.signedAt.localeCompare(b.signedAt));
}

/** 署名の封筒の文字列を読む（無ければ null） */
export async function loadSignatureText(
  provider: StorageProvider,
  id: string,
): Promise<string | null> {
  const raw = await provider.readAppData?.(signatureKey(id));
  return typeof raw === "string" && raw ? raw : null;
}

/**
 * 封筒と記録を保存する。封筒を先に書き、成功してから索引に足す
 * （索引が指す封筒が必ず存在する。途中で失敗しても孤児が残るだけで実害はない）。
 */
export async function addSignature(
  provider: StorageProvider,
  record: SignatureRecord,
  envelopeText: string,
): Promise<void> {
  const { readAppData, writeAppData } = provider;
  if (!readAppData || !writeAppData) throw new Error("この保存先は署名に対応していません");
  await writeAppData(signatureKey(record.id), envelopeText);
  await withIndexLock(record.noteId, async () => {
    const records = await listSignatures(provider, record.noteId);
    await writeAppData(signatureIndexKey(record.noteId), [...records, record]);
  });
}

/** 記録を 1 件だけ書き換える。fn が null を返したら何も書かない。対象が無ければ null */
export async function updateSignatureRecord(
  provider: StorageProvider,
  noteId: string,
  id: string,
  fn: (record: SignatureRecord) => SignatureRecord | null,
): Promise<SignatureRecord | null> {
  const writeAppData = provider.writeAppData;
  if (!writeAppData) throw new Error("この保存先は署名に対応していません");
  return withIndexLock(noteId, async () => {
    const records = await listSignatures(provider, noteId);
    const current = records.find((r) => r.id === id);
    if (!current) return null;
    const next = fn(current);
    if (!next) return current;
    await writeAppData(
      signatureIndexKey(noteId),
      records.map((r) => (r.id === id ? next : r)),
    );
    return next;
  });
}

/** 署名を取り下げる。記録に withdrawnAt を入れるだけで、封筒と受領書は消さない */
export async function withdrawSignature(
  provider: StorageProvider,
  noteId: string,
  id: string,
  now: () => Date = () => new Date(),
): Promise<SignatureRecord | null> {
  return updateSignatureRecord(provider, noteId, id, (r) =>
    r.withdrawnAt ? null : { ...r, withdrawnAt: now().toISOString() },
  );
}
