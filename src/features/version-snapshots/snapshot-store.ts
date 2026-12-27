// 版スナップショットの永続化。
//
// StorageProvider.readAppData / writeAppData（3 プロバイダ全実装済みの内部チャネル）を使い、
//   snapshot-index:<noteId>  → SnapshotMeta[]        （リスト表示用・軽量）
//   snapshot:<snapshotId>    → GraphiumDocument      （全文・開くとき遅延ロード）
// の 2 層で持つ。listFiles を通らないのでノート一覧・検索・グラフに出ない（§設計メモ §4）。

import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { migrateToLatest } from "../../lib/document-migration";
import { hasUnknownParts, overlayUnknownFields } from "../../lib/document-unknown-fields";
import { computePageHash } from "../document-provenance/diff";
import type { SnapshotMeta } from "./types";
import { object, objects, repairDocumentShape } from "../../lib/document-shape";
import { isPlainObject, num, str } from "../../lib/shape";
import { storedRecords, type RecordShape } from "../../lib/stored-shape";

const indexKey = (noteId: string) => `snapshot-index:${noteId}`;
const docKey = (snapshotId: string) => `snapshot:${snapshotId}`;

/** 封印した版を削除・改名しようとしたときのエラー */
export class SealedSnapshotError extends Error {
  constructor() {
    super("封印した版は削除・名前の変更ができません");
    this.name = "SealedSnapshotError";
  }
}

// snapshot-index:<noteId> は「読む → 変える → 全部書き戻す」方式なので、版を残す操作と
// AI の自動版・封印の更新が並ぶと、後から書いた側が先の変更を消してしまう。
// ノートごとに書き込みを 1 本の列に並べて直列化する。
// ブラウザの Web Locks（navigator.locks）があれば、同じ端末の別のタブとも列を共有する
// （Web 版で 2 つのタブが同じノートの版を同時に書くと、後から書いた側が封印の記録を消しうるため）。
// 無い環境（テストの Node など）では、同じタブの中だけで並べる。
const indexLocks = new Map<string, Promise<unknown>>();

type LockManagerLike = { request: <T>(name: string, cb: () => Promise<T>) => Promise<T> };

function webLocks(): LockManagerLike | null {
  const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
  return locks && typeof locks.request === "function" ? locks : null;
}

function withIndexLock<T>(noteId: string, fn: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  if (locks) return locks.request(`graphium-snapshot-index-${noteId}`, () => fn());
  const prev = indexLocks.get(noteId) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  indexLocks.set(noteId, tail);
  void tail.then(() => {
    if (indexLocks.get(noteId) === tail) indexLocks.delete(noteId);
  });
  return run;
}

/** 版の全文ハッシュ。既存 recordRevision と同じく pages[0] を対象にする */
async function snapshotHash(doc: GraphiumDocument): Promise<string> {
  const page = doc.pages[0];
  if (!page) return "";
  return computePageHash(page);
}

// 版メタ 1 件の形。画面は version・label・seal.receipts をそのまま使う
const META_SHAPE: RecordShape = {
  required: ["id"],
  fixes: {
    noteId: str,
    version: num,
    label: str,
    savedAt: str,
    contentHash: str,
    origin: str,
    // 値が壊れていても封印の印は残す（削除・改名できないままにする）
    seal: (v) =>
      object({
        sealedAt: str,
        sealHash: str,
        sealIndex: num,
        receipts: objects({ kind: str, endpoint: str, status: str, receiptKey: str, updatedAt: str, failures: num }),
      })(isPlainObject(v) ? v : v ? {} : v),
  },
  defaults: { version: () => 0, savedAt: () => "", contentHash: () => "" },
};

/** 整えた版メタの一覧（version 昇順）。raw の中身は書き換えない */
function readableMetas(raw: unknown[]): SnapshotMeta[] {
  const metas = storedRecords<SnapshotMeta>(structuredClone(raw), META_SHAPE);
  for (const meta of metas) if (meta.seal) meta.seal.receipts ??= [];
  return metas.slice().sort((a, b) => a.version - b.version);
}

/**
 * 書き戻しの土台にする生の並び。読めない要素や型違いの欄を、版の操作で消さないために使う。
 * 並びでない形は、上書きせずに断る
 */
async function readRawIndex(provider: StorageProvider, noteId: string): Promise<unknown[]> {
  const raw = await provider.readAppData?.(indexKey(noteId));
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error("版の一覧を読めない形なので、書き換えません");
  return raw;
}

const isMetaOf = (item: unknown, snapshotId: string): item is Record<string, unknown> =>
  isPlainObject(item) && item.id === snapshotId;

/** ノートの版メタ一覧を version 昇順で返す（未保存なら空配列） */
export async function listSnapshots(
  provider: StorageProvider,
  noteId: string,
): Promise<SnapshotMeta[]> {
  const raw = await provider.readAppData?.(indexKey(noteId));
  return Array.isArray(raw) ? readableMetas(raw) : [];
}

/**
 * 版のファイルを整えずに読む（ノートの形でなければ null）。封印と照合に使う。
 * 画面に出す・戻すときは loadSnapshot を使う
 */
export async function loadSnapshotFile(
  provider: StorageProvider,
  snapshotId: string,
): Promise<GraphiumDocument | null> {
  const raw = await provider.readAppData?.(docKey(snapshotId));
  return isPlainObject(raw) && Array.isArray(raw.pages) ? (raw as unknown as GraphiumDocument) : null;
}

/** 版の全文ドキュメントを取得（存在しなければ null） */
export async function loadSnapshot(
  provider: StorageProvider,
  snapshotId: string,
): Promise<GraphiumDocument | null> {
  // ノートの形（pages の並び）でないものは「無い」と扱い、欄の型違いはノートの読み込みと同じ整えに通す
  const file = await loadSnapshotFile(provider, snapshotId);
  return file && (repairDocumentShape(file) as unknown as GraphiumDocument);
}

export type TakeSnapshotResult =
  | { status: "created"; meta: SnapshotMeta }
  | { status: "unchanged"; meta: SnapshotMeta };

/**
 * 現在の doc を新しい版として残す。
 * 直近の版と内容ハッシュが同一なら版を作らず "unchanged"（＝「変更がありません」）を返す。
 * force は本文以外のメタデータも含め、その時点の全文を必ず残す操作で使う。
 *
 * 全文を先に書き、成功後にメタ index を更新する。こうすると index が指す全文が必ず存在する
 * （途中失敗で index だけ進んで実体が無い、という不整合を避ける）。逆に全文だけ残る孤児は
 * 実害がなく、将来 GC できる。
 */
export async function takeSnapshot(
  provider: StorageProvider,
  noteId: string,
  doc: GraphiumDocument,
  label?: string,
  origin?: SnapshotMeta["origin"],
  force = false,
): Promise<TakeSnapshotResult> {
  if (!provider.writeAppData || !provider.readAppData) {
    throw new Error("この保存先は版の記録に対応していません");
  }
  return withIndexLock(noteId, () =>
    takeSnapshotLocked(provider, noteId, doc, label, origin, force),
  );
}

async function takeSnapshotLocked(
  provider: StorageProvider,
  noteId: string,
  doc: GraphiumDocument,
  label: string | undefined,
  origin: SnapshotMeta["origin"],
  force: boolean,
): Promise<TakeSnapshotResult> {
  const writeAppData = provider.writeAppData!;
  const raw = await readRawIndex(provider, noteId);
  const metas = readableMetas(raw);
  const contentHash = await snapshotHash(doc);
  const last = metas[metas.length - 1];
  if (!force && last && last.contentHash === contentHash) {
    return { status: "unchanged", meta: last };
  }
  const meta: SnapshotMeta = {
    id: crypto.randomUUID(),
    noteId,
    version: (last?.version ?? 0) + 1,
    label: label?.trim() || undefined,
    savedAt: new Date().toISOString(),
    contentHash,
    origin,
  };
  await writeAppData(docKey(meta.id), doc);
  await writeAppData(indexKey(noteId), [...raw, meta]);
  return { status: "created", meta };
}

/**
 * 版の全文で「現在のドキュメント」を上書きするための復元ドキュメントを組む。
 * 内容（title / pages / 内容系メタ）は版から取り、管理系メタ（作成日時・
 * 編集履歴チェーン・共有参照・スキルの版同期情報）は現在の文書から引き継ぐ。
 * 復元後の recordRevision（snapshot_restore）は呼び出し側で行う。
 *
 * 今のファイルにだけある「このアプリが知らない欄」と 2 ページ目以降（版を取ったあとに、新しい版の
 * アプリやほかの道具が足したもの）は、組んだ文書へ上から重ねて残す（overlayUnknownFields）。
 * 同じ名前の知らない欄は今のファイルの値が勝つ。今のファイルが知らないものを持たないときは、
 * 重ねずに従来の組み立てのまま返す。
 *
 * 関所（isNewerDocumentVersion）はここでは見ない。今のファイル・版のどちらかが、このアプリより
 * 新しい版の番号のときは、呼び出し側が先に止める（note-app の「この版に戻す」・保守の取り消し）。
 * 呼び出しを足すときは、同じように両方を見てから呼ぶ。
 */
export function buildRestoredDocument(
  current: GraphiumDocument,
  snapshot: GraphiumDocument,
): GraphiumDocument {
  if (!hasUnknownParts(current)) return assembleRestored(current, snapshot);
  if ((snapshot.version ?? 1) === (current.version ?? 1)) {
    return overlayUnknownFields(assembleRestored(current, snapshot), current);
  }
  // 版の番号が違うときは、両方を最新の形に移してから組む。移行は番号を見て走るので、古い番号の版の
  // 本文に今のファイルのページを混ぜて古い番号で書くと、今のファイルのページに移行がもう一度かかる。
  // 逆に新しい番号で書くと、版の本文に移行がかからない。migrateToLatest は引数を書き換えるので、
  // 必ず深い写しにかける（元の current・snapshot は書き換えない）。
  const migratedCurrent = migrateToLatest(structuredClone(current));
  const migratedSnapshot = migrateToLatest(structuredClone(snapshot));
  return overlayUnknownFields(assembleRestored(migratedCurrent, migratedSnapshot), migratedCurrent);
}

function assembleRestored(
  current: GraphiumDocument,
  snapshot: GraphiumDocument,
): GraphiumDocument {
  return {
    ...snapshot,
    createdAt: current.createdAt,
    documentProvenance: current.documentProvenance,
    sharedRef: current.sharedRef,
    // 資料の日付は「資料がいつのものか」で、本文の版とは別。版を戻しても今の値を保つ
    sourceDate: current.sourceDate,
    sourceDateKind: current.sourceDateKind,
    modifiedAt: new Date().toISOString(),
    skillMeta: current.skillMeta && snapshot.skillMeta
      ? current.skillMeta.systemSkillId === "knowledge-schema" &&
        snapshot.skillMeta.systemSkillId === "knowledge-schema"
        ? {
          ...snapshot.skillMeta,
          createdAt: current.skillMeta.createdAt,
        }
        : {
          ...snapshot.skillMeta,
          createdAt: current.skillMeta.createdAt,
          // 版同期の管理情報は現在を維持する。復元した内容が同梱デフォルトと
          // 違えば、通常の編集と同じく起動時のハッシュ比較で「編集済み」になる。
          systemSkillVersion: current.skillMeta.systemSkillVersion,
          defaultPromptHash: current.skillMeta.defaultPromptHash,
        }
      : (snapshot.skillMeta ?? current.skillMeta),
  };
}

/** 版のラベルを変更（未指定・空文字なら未命名に戻す）。封印した版は SealedSnapshotError */
export async function renameSnapshot(
  provider: StorageProvider,
  noteId: string,
  snapshotId: string,
  label: string,
): Promise<void> {
  const writeAppData = provider.writeAppData;
  if (!writeAppData) return;
  await withIndexLock(noteId, async () => {
    const raw = await readRawIndex(provider, noteId);
    if (readableMetas(raw).find((m) => m.id === snapshotId)?.seal) throw new SealedSnapshotError();
    const next = raw.map((m) =>
      isMetaOf(m, snapshotId) ? { ...m, label: label.trim() || undefined } : m,
    );
    await writeAppData(indexKey(noteId), next);
  });
}

/**
 * 版のメタを 1 件だけ書き換える（封印の要約の更新用）。
 * updater が null を返したら何も書かない。対象が無ければ null を返す。
 */
export async function updateSnapshotMeta(
  provider: StorageProvider,
  noteId: string,
  snapshotId: string,
  updater: (meta: SnapshotMeta, all: SnapshotMeta[]) => SnapshotMeta | null,
  /** メタを書き戻す直前に、同じロックの中で行う書き込み（更新が採用されるときだけ呼ぶ） */
  beforeWrite?: (next: SnapshotMeta) => Promise<void>,
): Promise<SnapshotMeta | null> {
  const writeAppData = provider.writeAppData;
  if (!writeAppData) throw new Error("この保存先は版の記録に対応していません");
  return withIndexLock(noteId, async () => {
    const raw = await readRawIndex(provider, noteId);
    const metas = readableMetas(raw);
    const current = metas.find((m) => m.id === snapshotId);
    if (!current) return null;
    const before = structuredClone(current) as unknown as Record<string, unknown>;
    const next = updater(current, metas);
    if (!next) return current;
    if (beforeWrite) await beforeWrite(next);
    // 変えた欄だけを生の要素に重ねる
    const after = next as unknown as Record<string, unknown>;
    const changed = Object.keys({ ...before, ...after }).filter(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
    );
    await writeAppData(
      indexKey(noteId),
      raw.map((m) =>
        isMetaOf(m, snapshotId) ? { ...m, ...Object.fromEntries(changed.map((key) => [key, after[key]])) } : m,
      ),
    );
    return next;
  });
}

/**
 * 版を削除する（メタ index から外し、全文を論理削除）。
 * 全文は writeAppData(key, null) で null 上書きする（loadSnapshot は null を「無い」として扱う）。
 * 封印した版は SealedSnapshotError（画面には削除の手段を出さないが、経路でも止める）。
 */
export async function deleteSnapshot(
  provider: StorageProvider,
  noteId: string,
  snapshotId: string,
): Promise<void> {
  const writeAppData = provider.writeAppData;
  if (!writeAppData) return;
  await withIndexLock(noteId, async () => {
    const raw = await readRawIndex(provider, noteId);
    if (readableMetas(raw).find((m) => m.id === snapshotId)?.seal) throw new SealedSnapshotError();
    await writeAppData(indexKey(noteId), raw.filter((m) => !isMetaOf(m, snapshotId)));
    await writeAppData(docKey(snapshotId), null);
  });
}
