// メインの窓の側。メモの窓から届いたメモを、既存の保存経路で保存して成否を返す。
//
// - メモの索引を読み込み終えるまで待つ。読み込む前に保存すると、空の索引から書き始めて
//   これまでのメモを上書きしてしまう
// - 同じ id・同じ文は 2 回保存しない（返事が届かず送り直された・イベントが重なった）。
//   失敗に見えたあと書き足して送り直されたら別の文なので、必ず保存する

import { isTauri } from "../../lib/platform";

/** 索引の読み込みを待つ上限。Rust が返事を待つ上限（20 秒）より短くする */
export const READY_TIMEOUT_MS = 12000;
const READY_POLL_MS = 100;

export type QuickMemoRequest = { id: string; text: string };

export type QuickMemoBridgeDeps = {
  /** メモの索引を読み込み終えて、保存してよいか */
  isReady: () => boolean;
  /** 保存して成否を返す */
  save: (text: string) => Promise<boolean>;
  /** 成否をメモの窓へ返す */
  reply: (id: string, ok: boolean) => Promise<void> | void;
};

/** 1 件ずつ処理する受け口を作る。dispose 後に届いたものは保存しない */
export function createQuickMemoHandler(deps: QuickMemoBridgeDeps) {
  // 保存中・保存済み（id と文）。失敗したものは外して、送り直せるようにする
  const jobs = new Map<string, Promise<boolean>>();

  const waitReady = async (): Promise<boolean> => {
    const until = Date.now() + READY_TIMEOUT_MS;
    while (!deps.isReady()) {
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, READY_POLL_MS));
    }
    return true;
  };

  const run = async (text: string): Promise<boolean> => {
    try {
      return (await waitReady()) && (await deps.save(text));
    } catch (e) {
      console.error("[quick-memo] save failed", e);
      return false;
    }
  };

  return async (req: QuickMemoRequest): Promise<void> => {
    const key = `${req.id}\n${req.text}`;
    let job = jobs.get(key);
    if (!job) {
      job = run(req.text);
      jobs.set(key, job);
    }
    const ok = await job;
    if (!ok) jobs.delete(key);
    await deps.reply(req.id, ok);
  };
}

/** メインの窓で購読を始める。デスクトップ以外では何もしない */
export function installQuickMemoBridge(deps: Pick<QuickMemoBridgeDeps, "isReady" | "save">): () => void {
  if (!isTauri()) return () => {};
  let disposed = false;
  let unlisten: (() => void) | null = null;
  const handle = createQuickMemoHandler({
    ...deps,
    reply: async (id, ok) => {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("quick_memo_result", { id, ok });
    },
  });
  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<QuickMemoRequest>("quick-memo-submit", (event) => {
        void handle(event.payload).catch((e) => console.error("[quick-memo] reply failed", e));
      }),
    )
    .then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    })
    .catch((e) => console.error("[quick-memo] listen failed", e));
  return () => {
    disposed = true;
    unlisten?.();
  };
}
