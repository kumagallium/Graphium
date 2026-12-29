// 「読む → 変える → 全部書き戻す」一覧の書き込みを、名前ごとに 1 本の列へ並べる。
// ブラウザの Web Locks（navigator.locks）があれば、同じ端末の別のタブとも列を共有する
// （Web 版で 2 つのタブが同じ一覧を同時に書くと、後から書いた側が先の変更を消すため）。
// 無い環境（テストの Node など）では、同じタブの中だけで並べる。

const queues = new Map<string, Promise<unknown>>();

type LockManagerLike = { request: <T>(name: string, cb: () => Promise<T>) => Promise<T> };

function webLocks(): LockManagerLike | null {
  const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
  return locks && typeof locks.request === "function" ? locks : null;
}

export function withNamedLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  if (locks) return locks.request(name, () => fn());
  const prev = queues.get(name) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  queues.set(name, tail);
  void tail.then(() => {
    if (queues.get(name) === tail) queues.delete(name);
  });
  return run;
}
