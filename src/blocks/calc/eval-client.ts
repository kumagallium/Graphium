// 計算ブロックの評価の呼び出し口
//
// 守り: 終わらない計算の入った式（ノートは共有・取り込みされる）で画面が固まらないよう、
// 評価は Web Worker で行い、時間を切って止める。Worker は 1 つを使い回し、順に処理する
// （ブロックの数だけ立てない）。時間切れでは Worker ごと捨てて、次の評価で作り直す。
// 自動のやり直しはしない（呼び出し側が、同じ式を覚えて繰り返さない）

import { t } from "../../i18n";
import { en } from "../../i18n/en";
import { buildCalcView, type CalcView } from "./table-view";
import { fromWireView, viewOptionsOf, type CalcEvalOptions, type CalcEvalRequest, type CalcEvalResponse } from "./eval-wire";
import type { TableColumnsIndex, TableRowNamesIndex } from "../../features/table-meta/types";

/** 1 ブロックの評価に使える時間 */
export const CALC_EVAL_TIMEOUT_MS = 5_000;
/** 「もう一度計算する」を押したときの時間（画面は塞がらないので長めに待つ） */
export const CALC_RETRY_TIMEOUT_MS = 30_000;
/** Worker の起動と mathjs の読み込みを待つ時間 */
const LOAD_TIMEOUT_MS = 30_000;
/** 要らなくなった実行中の評価を、終わるのを待たずに捨てるまでの時間 */
const ABORT_GRACE_MS = 500;
/** 大きな表を読む計算に足す時間の上限（50 セルで 1ms） */
const TABLE_ALLOWANCE_MAX_MS = 25_000;

/** 時間切れ（または、前回の評価中に画面が落ちたので自動では評価しない） */
export class CalcStoppedError extends Error {
  constructor() {
    super("calc evaluation stopped");
    this.name = "CalcStoppedError";
  }
}

export function calcEvalTimeout(tables: TableColumnsIndex | undefined, manual: boolean): number {
  let cells = 0;
  for (const columns of Object.values(tables ?? {})) {
    for (const column of Object.values(columns)) cells += column.values.length;
  }
  return (manual ? CALC_RETRY_TIMEOUT_MS : CALC_EVAL_TIMEOUT_MS) + Math.min(TABLE_ALLOWANCE_MAX_MS, Math.floor(cells / 50));
}

type Job = {
  request: CalcEvalRequest;
  timeoutMs: number;
  resolve: (view: CalcView) => void;
  reject: (error: Error) => void;
};

const queue: Job[] = [];
let worker: Worker | null = null;
let ready = false;
let running: Job | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let nextId = 0;

function dropWorker() {
  worker?.terminate();
  worker = null;
  ready = false;
}

function finish(result: CalcView | Error) {
  const job = running;
  if (!job) return;
  running = null;
  clearTimeout(timer);
  if (result instanceof Error) job.reject(result);
  else job.resolve(result);
  pump();
}

function fail(error: Error) {
  dropWorker();
  finish(error);
}

function dispatch() {
  if (!running || !worker) return;
  clearTimeout(timer);
  timer = setTimeout(() => fail(new CalcStoppedError()), running.timeoutMs);
  try {
    worker.postMessage(running.request);
  } catch (e) {
    fail(e instanceof Error ? e : new Error(String(e)));
  }
}

function startWorker(): Worker {
  const created = new Worker(new URL("./calc-eval.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = (ev: MessageEvent<CalcEvalResponse>) => {
    if (created !== worker) return;
    const data = ev.data;
    if (data.type === "ready") {
      ready = true;
      dispatch();
    } else if (data.type === "failed") {
      fail(new Error("calc worker failed to load"));
    } else if (running && data.id === running.request.id) {
      finish(data.view ? fromWireView(data.view) : new Error("calc evaluation failed"));
    }
  };
  created.onerror = () => {
    if (created === worker) fail(new Error("calc worker error"));
  };
  return created;
}

function pump() {
  if (running) return;
  running = queue.shift() ?? null;
  if (!running) return;
  if (worker && ready) return dispatch();
  timer = setTimeout(() => fail(new Error("calc worker did not start")), LOAD_TIMEOUT_MS);
  if (!worker) {
    try {
      worker = startWorker();
    } catch (e) {
      // Worker を作れない環境では「計算できない」にする（画面のスレッドへは落とさない）
      finish(e instanceof Error ? e : new Error(String(e)));
    }
  }
}

function abortJob(job: Job) {
  const at = queue.indexOf(job);
  const error = new Error("calc evaluation aborted");
  if (at >= 0) {
    queue.splice(at, 1);
    job.reject(error);
    return;
  }
  if (running !== job) return;
  job.reject(error);
  // まだ読み込み中なら式は送っていないので、Worker は捨てずに次の評価へ回す
  if (!ready) return finish(error);
  setTimeout(() => {
    if (running === job) fail(error);
  }, ABORT_GRACE_MS);
}

// ── Worker の無い環境（テストなど）──
// その場で評価する。途中で画面が落ちた・閉じられた印が残っていれば、自動では評価しない

const MARKER = "graphium.calc.evaluating";
let evaluatingHere = 0;
let interrupted = (() => {
  try {
    if (typeof Worker !== "undefined" || !sessionStorage.getItem(MARKER)) return false;
    sessionStorage.removeItem(MARKER);
    return true;
  } catch {
    return false;
  }
})();

function mark(on: boolean) {
  try {
    if (on) sessionStorage.setItem(MARKER, "1");
    else sessionStorage.removeItem(MARKER);
  } catch {
    /* 印が残せないだけ */
  }
}

async function evaluateHere(request: CalcEvalRequest, manual: boolean): Promise<CalcView> {
  if (interrupted && !manual) throw new CalcStoppedError();
  interrupted = false;
  evaluatingHere++;
  mark(true);
  try {
    return await buildCalcView(request.source, request.tables, request.rowNames, viewOptionsOf(request.options));
  } finally {
    if (--evaluatingHere === 0) mark(false);
  }
}

/** テスト用: 使い回している Worker と待ち行列を捨てる */
export function __resetCalcEvalForTest(): void {
  queue.length = 0;
  running = null;
  clearTimeout(timer);
  dropWorker();
}

/** 式を評価して、表の見せ方まで組み立てる。時間切れは CalcStoppedError */
export function evaluateCalcView(
  source: string,
  tables: TableColumnsIndex | undefined,
  rowNames: TableRowNamesIndex | undefined,
  options: CalcEvalOptions,
  { signal, manual = false }: { signal?: AbortSignal; manual?: boolean } = {},
): Promise<CalcView> {
  const messages = Object.fromEntries(Object.keys(en).filter((k) => k.startsWith("calc.")).map((k) => [k, t(k)]));
  const request: CalcEvalRequest = { id: ++nextId, source, tables, rowNames, options, messages };
  if (typeof Worker === "undefined") return evaluateHere(request, manual);
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("calc evaluation aborted"));
    const job: Job = { request, timeoutMs: calcEvalTimeout(tables, manual), resolve, reject };
    signal?.addEventListener("abort", () => abortJob(job), { once: true });
    queue.push(job);
    pump();
  });
}
