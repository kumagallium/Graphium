// Python の実行環境の導入の状態を読む・導入を始める（sidecar の /api/python-runtime）

import { useCallback, useEffect, useRef, useState } from "react";
import { getFrameTicketIssuer } from "../../lib/isolated-frame-tickets";
import { apiBase } from "../../lib/platform";
import { PYODIDE_VERSION } from "../../server/services/pyodide-version";
import { parseRuntimeState, type PythonRuntimeState } from "./python";

/** Python をアプリに同梱している端末か（準備の操作も、あとからの取得も無い） */
export function isPythonBundled(): boolean {
  return getFrameTicketIssuer()?.surfaces.has("python") ?? false;
}

async function getStatus(): Promise<PythonRuntimeState | null> {
  if (isPythonBundled()) return { installed: true, installing: false, progress: null, error: null, version: PYODIDE_VERSION };
  try {
    const res = await fetch(`${apiBase()}/python-runtime/status`);
    if (!res.ok) return null;
    return parseRuntimeState(await res.json());
  } catch {
    return null;
  }
}

/** 導入の状態。取得中は 1 秒ごとに読み直す。null は「状態が読めない」（隔離ページ・sidecar に届かない） */
export function usePythonRuntime(enabled: boolean) {
  const [state, setState] = useState<PythonRuntimeState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const aliveRef = useRef(true);

  const refresh = useCallback(async () => {
    const s = await getStatus();
    if (!aliveRef.current) return null;
    setState(s);
    setLoaded(true);
    return s;
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    if (enabled) void refresh();
    else setLoaded(true);
    return () => {
      aliveRef.current = false;
    };
  }, [enabled, refresh]);

  const installing = state?.installing ?? false;
  useEffect(() => {
    if (!installing) return;
    const timer = setInterval(() => void refresh(), 1000);
    return () => clearInterval(timer);
  }, [installing, refresh]);

  const install = useCallback(async () => {
    setStartError(null);
    try {
      const res = await fetch(`${apiBase()}/python-runtime/install`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const s = parseRuntimeState(await res.json());
      if (aliveRef.current && s) setState(s);
    } catch (e) {
      if (aliveRef.current) setStartError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  return { state, loaded, install, startError };
}
