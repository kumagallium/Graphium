// 中核を画面の中で動かし始める。
// main.tsx が __GRAPHIUM_IN_PROCESS_CORE__ のビルドのときだけ読み込む。

import { createCoreApp } from "../../scripts/core-bundle/entry";
import { loadTauriHost } from "./host-tauri";

/** 設定と札を読み終えてから、中核を組み立てて返す */
export async function startInProcessCore(): Promise<{ fetch: (request: Request) => Response | Promise<Response> }> {
  const startedAt = performance.now();
  await loadTauriHost();
  const app = createCoreApp();
  console.log(`[in-process] core ready in ${Math.round(performance.now() - startedAt)} ms`);
  return { fetch: (request) => app.fetch(request) };
}
