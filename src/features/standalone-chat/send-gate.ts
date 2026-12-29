// ノートに紐づかないチャットの送信の前に通る順番。順番そのものが守りなので、ここにまとめる。
//   1. 添えたノートの保存待ちを済ませる（打った直後の送信で古い本文を読まないため）
//   2. 「このノート」が成り立つかを決める
//   3. 再生成・編集して再実行は、添えたものが読めると分かってから会話を巻き戻す

import type { GraphiumDocument } from "../../lib/document-types";
import { flushPeekSaves, pendingLocalSaves } from "../../lib/peek-save-queue";
import { noteHasBody } from "../ai-assistant/cited-document-context";

/** 保存が長引くとき、送信を待たせる上限 */
const SETTLE_TIMEOUT_MS = 5000;

/**
 * 添えたノートの保存待ち（自動保存の待ち分・書き込み中）を済ませる。
 * 失敗・時間切れでは止めず、保存先にある本文で進む。
 */
export async function settleAttachedSaves(noteIds: readonly string[], timeoutMs = SETTLE_TIMEOUT_MS): Promise<void> {
  // 保存の列の鍵は、ナレッジのページだけ wiki: が付く
  const waits = noteIds
    .flatMap((id) => [id, `wiki:${id}`])
    .map((key) => Promise.allSettled([flushPeekSaves(key), pendingLocalSaves(key)]));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(waits),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  clearTimeout(timer);
}

/** 添えたノートのうち、読めて本文が空だったもの。読めないノートは空にしない（範囲を広げないため） */
export async function findEmptyAttachedNotes(
  noteIds: readonly string[],
  load: (noteId: string) => Promise<GraphiumDocument>,
): Promise<Set<string>> {
  const empty = new Set<string>();
  for (const id of noteIds) {
    try {
      if (!noteHasBody(await load(id))) empty.add(id);
    } catch {
      // 読めないノートは、送信の門（読めたものが 0 件）で扱う
    }
  }
  return empty;
}

/** 「このノート」の中身になるものがあるか。表示と送信の両方がこれで決める */
export function hasAttachedMaterial(
  noteIds: readonly string[],
  emptyNoteIds: ReadonlySet<string>,
  assetCount: number,
): boolean {
  return assetCount > 0 || noteIds.some((id) => !emptyNoteIds.has(id));
}

/** 停止されたら、終わりを待たずに中止で抜ける */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/**
 * 送信の順番。ふだんは質問を会話に残してから読む。巻き戻す送信は、読めたと分かるまで
 * 会話を変えない（答えられないまま後ろの答えが消えないように。読み込みの失敗・停止も同じ）。
 * 停止は AbortError で抜ける。ふだんの送信は、準備の途中で止めても質問を残す。
 */
export async function runStandaloneSendGate<D, M>(steps: {
  signal: AbortSignal;
  rewinding: boolean;
  settle: () => Promise<void>;
  decide: () => Promise<D>;
  commit: (decision: D) => Promise<void>;
  read: (decision: D) => Promise<M>;
  lacks: (decision: D, material: M) => boolean;
}): Promise<{ decision: D; material: M; lacking: boolean }> {
  const { signal, rewinding } = steps;
  try {
    await untilAborted(steps.settle(), signal);
  } catch (err) {
    // ふだんの送信は、ここで止められても質問を残してから抜ける
    if (rewinding || !signal.aborted) throw err;
  }
  const decision = await steps.decide();
  if (!rewinding) await steps.commit(decision);
  signal.throwIfAborted();
  const material = await untilAborted(steps.read(decision), signal);
  const lacking = steps.lacks(decision, material);
  signal.throwIfAborted();
  if (rewinding && !lacking) await steps.commit(decision);
  return { decision, material, lacking };
}
