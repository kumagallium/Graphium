// sidecar の受け取り待ち（装置から届いた実行）を見張り、取り込む・見送るを出すフック。
//
// Web クリップと違い、届いたものを自動では振り分けない。ノートに入るのは、利用者が取り込みの画面で
// シリーズごとに「取り込む」を押したときだけ（設計メモ §3）。
// sidecar の無い環境（Pages 版など）では間隔を延ばして空振りを減らす。

import { useCallback, useEffect, useRef, useState } from "react";
import { getActiveProvider } from "../../lib/storage/registry";
import { fetchInstrumentInbox, fetchInstrumentRun, removeInstrumentRun } from "./api";
import { adoptRunGroup, SERIES_REGISTRY_KEY, dismissRunGroup, emptyRegistry, parseRegistry, type AdoptDeps, type AdoptResult } from "./adopt";
import { groupRuns, type RunGroup } from "./series-note";
import { isRunFinished, type InstrumentRun } from "./types";

export const INSTRUMENT_POLL_MS = 10_000;
export const INSTRUMENT_POLL_IDLE_MS = 60_000;

export type InstrumentRunsDeps = Omit<AdoptDeps, "readRegistry" | "writeRegistry" | "removeRun">;

async function readRegistry() {
  const p = getActiveProvider();
  if (!p.readAppData) return emptyRegistry();
  return parseRegistry(await p.readAppData(SERIES_REGISTRY_KEY));
}

async function writeRegistry(registry: ReturnType<typeof emptyRegistry>) {
  const p = getActiveProvider();
  if (!p.writeAppData) throw new Error("this storage cannot keep the series registry");
  await p.writeAppData(SERIES_REGISTRY_KEY, registry);
}

export function useInstrumentRuns(options: { enabled: boolean; deps: InstrumentRunsDeps }) {
  const depsRef = useRef(options.deps);
  depsRef.current = options.deps;
  const [runs, setRuns] = useState<InstrumentRun[]>([]);
  /** 処理中のシリーズの鍵 */
  const [busy, setBusy] = useState<string | null>(null);
  const refreshRef = useRef<() => Promise<boolean>>(async () => false);

  const refresh = useCallback(async (): Promise<boolean> => {
    const list = await fetchInstrumentInbox();
    if (list === null) {
      setRuns([]);
      return false;
    }
    setRuns(list);
    return true;
  }, []);
  refreshRef.current = refresh;

  const { enabled } = options;
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (stopped) return;
      let found = true;
      try {
        found = await refreshRef.current();
      } catch (e) {
        console.warn("[instrument] 受け取り待ちの確認に失敗:", e);
      }
      if (!stopped) timer = setTimeout(tick, found ? INSTRUMENT_POLL_MS : INSTRUMENT_POLL_IDLE_MS);
    };
    const onFocus = () => {
      if (timer) clearTimeout(timer);
      void tick();
    };
    window.addEventListener("focus", onFocus);
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [enabled]);

  const adopt = useCallback(
    async (group: RunGroup): Promise<AdoptResult> => {
      setBusy(group.key);
      try {
        // 一覧には結果の表が無いので、取り込む実行だけ表つきで読み直す
        // 待ち・実行中の実行は取り込まず、受け取り待ちに残す（終わったら同じ鍵で置き換わる）
        const ready = group.runs.filter(isRunFinished);
        if (ready.length === 0) throw new Error("no finished run");
        const fetched = await Promise.all(ready.map((r) => fetchInstrumentRun(r.id)));
        // 一覧を見たあとに装置が置き換えて、「実行中」へ戻った・別のシリーズへ移った・消えた実行は、
        // 今回は取り込まない（受け取り待ちに残り、次の一覧で正しい場所に出る）
        const full = fetched.filter(
          (r): r is InstrumentRun =>
            !!r && isRunFinished(r) && r.series === group.series && r.deviceId === group.deviceId,
        );
        if (full.length === 0) throw new Error("the runs changed; open the import screen again");
        return await adoptRunGroup({ ...group, runs: full }, {
          ...depsRef.current,
          readRegistry,
          writeRegistry,
          removeRun: removeInstrumentRun,
        });
      } finally {
        setBusy(null);
        void refresh();
      }
    },
    [refresh],
  );

  const dismiss = useCallback(
    async (group: RunGroup) => {
      setBusy(group.key);
      try {
        await dismissRunGroup(group, removeInstrumentRun);
      } finally {
        setBusy(null);
        void refresh();
      }
    },
    [refresh],
  );

  return { groups: enabled ? groupRuns(runs) : [], busy, adopt, dismiss };
}
