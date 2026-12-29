// 保存の直前に呼ぶ口。控えの失敗や遅れで保存を止めない・遅らせないことが、ここの決まり。

import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { registerExitFlush } from "../../lib/flush-on-exit";
import { decideCheckpoint, type CheckpointClock, type CheckpointReason } from "./checkpoint-rules";
import {
  deleteAllCheckpoints,
  loadCheckpoint,
  saveCheckpoint,
  sweepCheckpoints,
  toCheckpointDocument,
} from "./checkpoint-store";
import { restoreNoteToSnapshot } from "./restore-note";

// メインのエディタとサイドピークで共有する
const clocks = new Map<string, CheckpointClock>();
let swept = false;

/** 書けなかった控えの写し。次の保存で先に書く（ノートごとに 1 件だけ） */
type Pending = { provider: StorageProvider; doc: GraphiumDocument; reason?: CheckpointReason; seq: number };
const pending = new Map<string, Pending>();
/** 完全に削除したノート。写しを持ち直さない */
const forgotten = new Set<string>();
let seq = 0;

// 終了時に、書いている途中の控えを待つ（待つ上限は flush-on-exit のまま）
const inFlight = new Set<Promise<void>>();
registerExitFlush(() => Promise.all(inFlight));

/** テスト用 */
export function resetCheckpointStateForTest(): void {
  clocks.clear();
  pending.clear();
  forgotten.clear();
  inFlight.clear();
  swept = false;
}

function store(noteId: string, item: Pending, now: number): Promise<void> {
  const written: Promise<void> = saveCheckpoint(item.provider, noteId, item.doc, { reason: item.reason, now })
    .catch((err) => {
      // 次の保存でもう一度取る
      clocks.delete(noteId);
      const held = pending.get(noteId);
      // 新しいものを持つ。ただし「消す前」は、後の普通の控えで押し出さない
      const newer =
        !held || (!!item.reason === !!held.reason ? item.seq > held.seq : !!item.reason);
      if (newer && !forgotten.has(noteId)) pending.set(noteId, item);
      console.error("控えを残せませんでした:", err);
    })
    .finally(() => void inFlight.delete(written));
  inFlight.add(written);
  return written;
}

/**
 * next を書く直前に呼ぶ。prev は、いま保存先にある内容。
 * 呼び出し側は戻り値を待たない（テストだけが待つ）。reject しない
 */
export function captureCheckpoint(args: {
  provider: StorageProvider;
  noteId: string;
  prev: GraphiumDocument | null | undefined;
  next: GraphiumDocument;
  now?: number;
}): Promise<void> {
  const { provider, noteId, prev, next } = args;
  const writes: Promise<void>[] = [];
  try {
    if (!provider.writeAppData || !provider.readAppData) return Promise.resolve();
    const now = args.now ?? Date.now();
    // 前に書けなかった分を先に書く
    const held = pending.get(noteId);
    if (held && held.provider === provider) {
      pending.delete(noteId);
      writes.push(store(noteId, held, now));
    }
    // 知識ページ・スキルは対象外
    if (prev && prev.source !== "ai" && prev.source !== "skill") {
      const decision = decideCheckpoint(prev, next, now, clocks.get(noteId));
      if (decision) clocks.set(noteId, decision.clock);
      if (decision?.take) {
        // 後から書き換わらないように、ここで写しを取る
        const doc = structuredClone(toCheckpointDocument(prev));
        writes.push(store(noteId, { provider, doc, reason: decision.reason, seq: ++seq }, now));
      }
    }
  } catch (err) {
    clocks.delete(noteId);
    console.error("控えを残せませんでした:", err);
  }
  return Promise.all(writes).then(() => undefined);
}

/** ノートの完全削除。控えも、持っている写しも捨てる */
export function forgetCheckpoints(provider: StorageProvider, noteId: string): Promise<void> {
  forgotten.add(noteId);
  pending.delete(noteId);
  clocks.delete(noteId);
  return deleteAllCheckpoints(provider, noteId);
}

/**
 * 保存の書き込みに控えを添える。控えは待たないので、失敗しても固まっても、write の結果は変わらない
 */
export function writeWithCheckpoint<T>(
  args: Parameters<typeof captureCheckpoint>[0],
  write: () => Promise<T>,
): Promise<T> {
  void captureCheckpoint(args);
  return write();
}

/** 控えの中身で今のノートを戻す（版から戻すのと同じ順序）。戻す直前の状態は控えに残す */
export function restoreNoteToCheckpoint(
  args: Omit<Parameters<typeof restoreNoteToSnapshot>[0], "snapshotId" | "loadVersion" | "keepBefore" | "beforeLabel"> & {
    checkpointId: string;
  },
) {
  const { checkpointId, ...rest } = args;
  return restoreNoteToSnapshot({
    ...rest,
    snapshotId: checkpointId,
    beforeLabel: "",
    loadVersion: loadCheckpoint,
    // 「消す前」扱いにして、間引きで消えないようにする
    keepBefore: (current) =>
      saveCheckpoint(args.provider, args.noteId, current, { reason: "before_removal", verify: true }),
  });
}

/** 起動後に 1 回だけ、起動の邪魔をしない時機に古い控えを掃除する。戻り値は予定の取り消し */
export function scheduleCheckpointSweep(provider: StorageProvider, delayMs = 15_000): () => void {
  if (swept) return () => {};
  const timer = setTimeout(() => {
    swept = true;
    void sweepCheckpoints(provider).catch((err) => console.error("控えの掃除に失敗:", err));
  }, delayMs);
  return () => clearTimeout(timer);
}
