// 保存の直前に呼ぶ口。控えの失敗や遅れで保存を止めない・遅らせないことが、ここの決まり。

import type { GraphiumDocument } from "../../lib/document-types";
import type { StorageProvider } from "../../lib/storage/types";
import { decideCheckpoint, type CheckpointClock } from "./checkpoint-rules";
import { loadCheckpoint, saveCheckpoint, sweepCheckpoints, toCheckpointDocument } from "./checkpoint-store";
import { restoreNoteToSnapshot } from "./restore-note";

// メインのエディタとサイドピークで共有する
const clocks = new Map<string, CheckpointClock>();
let swept = false;

/** テスト用 */
export function resetCheckpointStateForTest(): void {
  clocks.clear();
  swept = false;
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
  const failed = (err: unknown) => {
    // 次の保存でもう一度取る
    clocks.delete(noteId);
    console.error("控えを残せませんでした:", err);
  };
  try {
    if (!prev || !provider.writeAppData || !provider.readAppData) return Promise.resolve();
    // 知識ページ・スキルは対象外
    if (prev.source === "ai" || prev.source === "skill") return Promise.resolve();
    const now = args.now ?? Date.now();
    const decision = decideCheckpoint(prev, next, now, clocks.get(noteId));
    if (!decision) return Promise.resolve();
    clocks.set(noteId, decision.clock);
    if (!decision.take) return Promise.resolve();
    // 後から書き換わらないように、ここで写しを取る
    const copy = structuredClone(toCheckpointDocument(prev));
    return saveCheckpoint(provider, noteId, copy, { reason: decision.reason, now }).catch(failed);
  } catch (err) {
    failed(err);
    return Promise.resolve();
  }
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
