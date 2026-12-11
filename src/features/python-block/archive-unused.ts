// Python ブロックの再実行で使われなくなった図の素材を、一覧から隠す（アーカイブ）
//
// 結果を置き換えると前の結果の図は本文から外れるが、素材としては残り続ける。
// 実行のたびに素材が増えないよう、「ほかのどこからも使われていない」と素材の索引で確かめられたものだけを
// アーカイブする（一覧から隠すだけ。ファイル・URL の解決・使用先は残す。消さない）。
//
// 「使われていない」= 索引の使用先 usedIn が空。索引はノートの保存のあとに更新されるので、
// 空になるまで待ってから判定する。ほかのノートや本文で使っている図（内容の重複排除で同じ素材になる場合を含む）は
// usedIn が空にならないので、待っても時間切れで何もしない。

import { archiveMediaEntry, type MediaIndex } from "../asset-browser/media-index";

export type ArchiveUnusedDeps = {
  /** 最新の素材の索引を読む */
  readIndex: () => Promise<MediaIndex | null>;
  /** アーカイブした索引を書き戻す（ref・state・ディスクへ） */
  commit: (index: MediaIndex) => Promise<void> | void;
  /** 待つ（テストで差し替える） */
  sleep?: (ms: number) => Promise<void>;
  /** 索引を見に行く間隔 */
  intervalMs?: number;
  /** ここまで待って空にならなければ、そのままにする */
  timeoutMs?: number;
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * fileIds のうち、使用先が無くなったものだけをアーカイブする。アーカイブした fileId を返す。
 * 時間切れ・索引に無い・既にアーカイブ済みのものは触らない（例外は呼び出し側へ伝える）。
 */
export async function archiveUnusedFigures(fileIds: string[], deps: ArchiveUnusedDeps): Promise<string[]> {
  const sleep = deps.sleep ?? defaultSleep;
  const intervalMs = deps.intervalMs ?? 1000;
  const timeoutMs = deps.timeoutMs ?? 30_000;
  const pending = new Set(fileIds);
  const archived: string[] = [];
  let waited = 0;
  while (pending.size > 0) {
    const index = await deps.readIndex();
    if (index) {
      let next = index;
      const hit: string[] = [];
      for (const id of [...pending]) {
        const entry = index.media.find((m) => m.fileId === id);
        // 索引に無い・既にアーカイブ済みなら、することが無い
        if (!entry || entry.archivedAt) {
          pending.delete(id);
          continue;
        }
        if (entry.usedIn.length === 0) hit.push(id);
      }
      for (const id of hit) {
        next = archiveMediaEntry(next, id);
        pending.delete(id);
        archived.push(id);
      }
      if (hit.length > 0) await deps.commit(next);
    }
    if (pending.size === 0 || waited >= timeoutMs) break;
    await sleep(intervalMs);
    waited += intervalMs;
  }
  return archived;
}
