// 棚の行の説明（書き置きの description）を、見えている行の分だけ・同時に数件まで読む部品
//
// 一覧を開いたときに全部の HTML を読まない。行が画面に見えたときだけ request し、
// 同時に読むのは limit 件まで（残りは待たせる）。読んだ結果は fileId で覚える（失敗・説明なしは null）。

import { parseBlockManifest } from "./html-block";

export type DescriptionLoader = {
  /** 覚えている結果（まだ読んでいなければ undefined。説明なし・失敗は null） */
  peek: (fileId: string) => string | null | undefined;
  /** 読む（同じ fileId を続けて頼んでも 1 回だけ読む） */
  request: (fileId: string) => Promise<string | null>;
};

export function createDescriptionLoader(
  loadHtml: (fileId: string) => Promise<string>,
  limit = 4,
): DescriptionLoader {
  const cache = new Map<string, string | null>();
  const inflight = new Map<string, Promise<string | null>>();
  const queue: { fileId: string; resolve: (v: string | null) => void }[] = [];
  let running = 0;

  const pump = () => {
    while (running < limit && queue.length > 0) {
      const job = queue.shift()!;
      running++;
      loadHtml(job.fileId)
        .then((html) => parseBlockManifest(html)?.description ?? null)
        .catch(() => null)
        .then((description) => {
          cache.set(job.fileId, description);
          inflight.delete(job.fileId);
          running--;
          job.resolve(description);
          pump();
        });
    }
  };

  return {
    peek: (fileId) => cache.get(fileId),
    request: (fileId) => {
      if (cache.has(fileId)) return Promise.resolve(cache.get(fileId) ?? null);
      const existing = inflight.get(fileId);
      if (existing) return existing;
      const p = new Promise<string | null>((resolve) => {
        queue.push({ fileId, resolve });
      });
      inflight.set(fileId, p);
      pump();
      return p;
    },
  };
}
