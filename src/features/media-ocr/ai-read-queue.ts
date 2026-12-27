// AI に読ませる画像の待ち行列（アプリに 1 本）。
//
// 1 枚ずつ順に読む（モデルへの同時の呼び出しと、素材の索引への書き戻しの競合を避ける）。
// 積む口は 2 つで、扱いが違う:
//   - user: 利用者が選んで押した分（素材の一覧の「AI で文字にする」・綴じた PDF のページ）。いつでも積める
//   - auto: 設定「入れた画像を AI でも文字にする」がオンのときの、端末の読み取りのあと（use-auto-ai-read）
//
// 画像を黙って送りすぎないための決まり:
//   - 失敗が AI_READ_MAX_CONSECUTIVE_FAILURES 回続いたら、残りを読まずに止める。そのあと
//     AI_READ_PAUSE_MS の間は auto の分を受け付けない（キーの失効・モデルの停止のまま、
//     取り込みのたびに 3 枚ずつ送り続けない）。利用者が押した分は受け付け、1 枚読めたら休みを解く
//   - auto の分は、読む直前にも設定を確かめる（待っている間にオフにしたら送らない）
//   - auto で一度送った画像は、このアプリを開いている間はもう auto では送らない
//     （文字の無い写真が、重ねて取り込むたびに送り直されないように）

import { holdBackgroundWork } from "../../lib/background-work";
import type { GenerationLanguage } from "../../lib/language";
import { readMaterialWithAi, type AiReadTarget } from "./ai-read";
import { AiReadExcludedError } from "./ai-read-errors";
import { releaseBookletPages } from "../booklet/page-source";

export const AI_READ_MAX_CONSECUTIVE_FAILURES = 3;
/** 失敗が続いて止めたあと、auto の分を受け付けない時間 */
export const AI_READ_PAUSE_MS = 10 * 60_000;

export type AiReadSource = "user" | "auto";

export type AiReadQueueState = {
  /** まだ読んでいない枚数（読んでいる最中の 1 枚を含む） */
  running: number;
  /** この一続きで読み終えた枚数（文字が無かったものを含む） */
  done: number;
  failed: number;
  /** 失敗が続いて、残りを読まずに止めたか */
  aborted: boolean;
};

const IDLE: AiReadQueueState = { running: 0, done: 0, failed: 0, aborted: false };

type Item = AiReadTarget & { source: AiReadSource };

/** 同じものを二重に積まないための目印（綴じた PDF はページごと） */
const keyOf = (t: AiReadTarget) => `${t.fileId}#${t.page ?? 0}`;

let queue: Item[] = [];
let state: AiReadQueueState = IDLE;
let active = false;
/** いま読んでいる 1 枚と、それを中断する口。止めた 1 枚は先に queue から外れる */
let current: { item: Item; abort: AbortController } | null = null;
/** 続いている失敗の数（待ち行列が空になっても持ち越す。1 枚読めたら 0） */
let consecutive = 0;
/** auto の分を受け付けない期限（ms。0 は休んでいない） */
let pausedUntil = 0;
/** auto で送った画像（このアプリを開いている間） */
const autoSent = new Set<string>();
/** 素材ごとの、最後の失敗（積み直すと消す） */
const lastErrors = new Map<string, unknown>();
const listeners = new Set<(s: AiReadQueueState) => void>();

function publish(next: AiReadQueueState): void {
  state = next;
  for (const fn of listeners) fn(state);
}

export function getAiReadQueueState(): AiReadQueueState {
  return state;
}

/** この素材で、まだ読んでいない枚数（綴じた PDF ではページ数） */
export function pendingAiReads(fileId: string): number {
  return queue.filter((q) => q.fileId === fileId).length;
}

/** この素材の最後の失敗。無ければ undefined */
export function lastAiReadError(fileId: string): unknown {
  return lastErrors.get(fileId);
}

/** この素材の残りを読まずに外す。いま読んでいる 1 枚も中断する（失敗には数えない） */
export function cancelAiReads(fileId: string): void {
  queue = queue.filter((q) => q.fileId !== fileId);
  if (current?.item.fileId === fileId) current.abort.abort();
  publish({ ...state, running: queue.length });
}

export function subscribeAiReadQueue(fn: (s: AiReadQueueState) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export type AiReadQueueDeps = {
  /** 読む関数 */
  read: typeof readMaterialWithAi;
  /** auto の分を読んでよいか（設定がオンか）。読む直前に毎回聞く */
  autoAllowed: () => boolean;
  now: () => number;
};

async function drain(language: () => GenerationLanguage, deps: AiReadQueueDeps): Promise<void> {
  if (active) return;
  active = true;
  const release = holdBackgroundWork();
  try {
    while (queue.length > 0) {
      const target = queue[0];
      // 待っている間に設定をオフにした auto の分は、送らずに外す
      if (target.source === "auto" && !deps.autoAllowed()) {
        queue.shift();
        publish({ ...state, running: queue.length });
        continue;
      }
      if (target.source === "auto") autoSent.add(target.fileId);
      let ok = true;
      const abort = new AbortController();
      current = { item: target, abort };
      try {
        await deps.read(target, language(), { signal: abort.signal });
      } catch (err) {
        // 利用者が止めた 1 枚。queue からは cancelAiReads が外してある
        if (abort.signal.aborted) continue;
        // 「参照しない」の素材は送っていない。読めた数にも失敗にも数えずに次へ進む
        if (err instanceof AiReadExcludedError) {
          autoSent.delete(target.fileId);
          queue.shift();
          publish({ ...state, running: queue.length });
          continue;
        }
        ok = false;
        lastErrors.set(target.fileId, err);
        console.warn("[ai-read] AI で読めませんでした:", target.fileId, err);
      } finally {
        current = null;
      }
      // 読み終える間際に止めたときは、もう外れている（次の 1 枚を外さない）
      if (queue[0] === target) queue.shift();
      consecutive = ok ? 0 : consecutive + 1;
      if (ok) pausedUntil = 0;
      const done = state.done + (ok ? 1 : 0);
      const failed = state.failed + (ok ? 0 : 1);
      if (consecutive >= AI_READ_MAX_CONSECUTIVE_FAILURES) {
        // 残りは読まずに止める（失敗には数えない。読んでいないので）。auto はしばらく受け付けない
        queue = [];
        pausedUntil = deps.now() + AI_READ_PAUSE_MS;
        publish({ running: 0, done, failed, aborted: true });
        return;
      }
      publish({ running: queue.length, done, failed, aborted: false });
    }
  } finally {
    active = false;
    releaseBookletPages();
    release();
  }
}

/**
 * 画像を待ち行列に積む。もう積んである画像は足さない。
 * language は読む直前に引く（待っている間に表示言語が変わっても、その時の言語で読む）。
 * auto の分は、失敗が続いて休んでいる間と、もう auto で送った画像では積まない
 */
export function enqueueAiRead(
  targets: AiReadTarget[],
  language: () => GenerationLanguage,
  source: AiReadSource,
  deps: AiReadQueueDeps,
): void {
  if (source === "auto" && deps.now() < pausedUntil) return;
  // 利用者が押したら、続いた失敗の数え直しから始める（直したあとに 1 枚目で止まらないように）
  if (source === "user") consecutive = 0;
  // 利用者が押した画像が auto で待っていたら、利用者の依頼に替える
  // （auto のままだと、あとで設定をオフにしたときに押した分まで外れる）
  if (source === "user") {
    const asked = new Set(targets.map((t) => t.fileId));
    // 読んでいる最中の 1 枚と見比べるので、作り直さずに書き換える
    for (const q of queue) if (q.source === "auto" && asked.has(q.fileId)) q.source = "user";
  }
  const pending = new Set(queue.map(keyOf));
  const fresh: Item[] = [];
  for (const t of targets) {
    if (!t.fileId || pending.has(keyOf(t))) continue;
    if (source === "auto" && autoSent.has(t.fileId)) continue;
    pending.add(keyOf(t));
    lastErrors.delete(t.fileId);
    fresh.push({ fileId: t.fileId, mimeType: t.mimeType, ...(t.page ? { page: t.page } : {}), source });
  }
  if (fresh.length === 0) return;
  queue.push(...fresh);
  // 止まっていたところからの積み直しは、数え直す
  publish(active ? { ...state, running: queue.length, aborted: false } : { ...IDLE, running: queue.length });
  void drain(language, deps);
}

/** テスト用: 待ち行列と状態を空に戻す */
export function resetAiReadQueueForTest(): void {
  queue = [];
  active = false;
  current = null;
  state = IDLE;
  consecutive = 0;
  pausedUntil = 0;
  autoSent.clear();
  lastErrors.clear();
  listeners.clear();
}
