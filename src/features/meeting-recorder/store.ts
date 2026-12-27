// 会議録音: モジュールレベルのストア（useSyncExternalStore 用）
//
// サイドバーのボタンと画面下のバーが props なしで同じ状態を見るため、React の外に持つ。
// 状態機械: idle → confirming → starting → recording → stopping → idle（+ error）

import * as api from "./api";
import { canCaptureSystem } from "./capture-system";
import { t as tStatic } from "../../i18n";
import { getMeetingSettings } from "../settings/store";
import { ensureTranscribeModel, getModelDownloadState } from "./model-auto-download";
import type { MeetingModelSize, PendingBlockWrite, MeetingRecorderState, MeetingRecStopResult, MeetingTranscribeSegment, MeetingTranscribeState } from "./types";
import { sortSegments, type TranscriptSegment } from "./transcript-format";
import { holdBackgroundWork } from "../../lib/background-work";
import { ownGet, ownSet } from "../../lib/own-table";

function resultFileIds(r: MeetingRecStopResult): string[] {
  return r.fileId ? [r.fileId] : [];
}

const INITIAL: MeetingRecorderState = {
  phase: "idle",
  id: null,
  elapsedMs: 0,
  level: { system: 0, mic: 0 },
  storage: "ok",
  result: null,
  stopReason: null,
  error: null,
  transcribes: {},
  liveJobId: null,
  permission: null,
  startInfo: null,
  captureSystem: true,
  pendingBlockWrites: {},
  blockStart: null,
  liveSegments: {},
  lastJobByFile: {},
};

let state: MeetingRecorderState = INITIAL;
/** starting 中（id 確定前）に届いた error イベント。start が id を得た時点で振り分ける */
/** 直前の録音 id（stop 失敗・競合後に遅れて届く stopped を拾うため残す） */
let lastId: string | null = null;
let stopWaitTimer: ReturnType<typeof setTimeout> | null = null;
/** 手動 stop が "not recording" で失敗したあと、上限側の stopped を待つ上限 */
const STOP_WAIT_MS = 5000;
function clearStopWait(): void {
  if (stopWaitTimer) clearTimeout(stopWaitTimer);
  stopWaitTimer = null;
}
let pendingErrors: Array<{ id?: string; message: string }> = [];
const listeners = new Set<() => void>();

function set(patch: Partial<MeetingRecorderState>): void {
  state = { ...state, ...patch };
  syncBackgroundHold();
  listeners.forEach((l) => l());
}

/**
 * 録音中・文字起こし中か。この間はウィンドウが隠れても WebView と App Nap で止めさせない
 * （録音と文字起こしは Rust 側で進むが、ブロックへの反映・停止時の素材登録は WebView が担う）
 */
export function isBackgroundBusy(s: MeetingRecorderState): boolean {
  if (s.phase === "starting" || s.phase === "recording" || s.phase === "stopping") return true;
  return Object.values(s.transcribes).some((j) => j.status === "running");
}

let releaseBackground: (() => void) | null = null;
function syncBackgroundHold(): void {
  const busy = isBackgroundBusy(state);
  if (busy && !releaseBackground) releaseBackground = holdBackgroundWork();
  else if (!busy && releaseBackground) {
    releaseBackground();
    releaseBackground = null;
  }
}

export const getState = (): MeetingRecorderState => state;
export function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

// ── 経過時間（Rust のレベルイベントで補正しつつ、イベント間は手元で進める） ──
let tick: ReturnType<typeof setInterval> | null = null;
let baseElapsed = 0;
let baseAt = 0;

function startTick(): void {
  stopTick();
  baseElapsed = state.elapsedMs;
  baseAt = Date.now();
  tick = setInterval(() => {
    if (state.phase === "recording") set({ elapsedMs: baseElapsed + (Date.now() - baseAt) });
  }, 1000);
}
function stopTick(): void {
  if (tick) clearInterval(tick);
  tick = null;
}

// ── Rust イベントの購読（初回だけ張る） ──
let unlisten: Array<() => void> = [];
let attaching: Promise<void> | null = null;

export function attachListeners(): Promise<void> {
  if (attaching) return attaching;
  attaching = (async () => {
    try {
      unlisten = await Promise.all([
        api.onLevel((e) => {
          if (state.phase !== "recording" || e.id !== state.id) return;
          baseElapsed = e.elapsedMs;
          baseAt = Date.now();
          set({
            elapsedMs: e.elapsedMs,
            level: { system: e.system, mic: e.mic },
            storage: e.storageFailing ? "failing" : e.storageLow ? "low" : "ok",
          });
        }),
        api.onError((e) => {
          if (state.id === null && state.phase === "starting") {
            pendingErrors.push({ id: e.id, message: e.message });
            return;
          }
          if (e.id !== state.id) return;
          set({ error: { kind: "failed", context: "recording", message: e.message } });
        }),
        api.onTranscribeSegment((e) => {
          appendLiveSegments(e.fileId, e.track, e.segments);
          onJobEvent(e.jobId, { kind: "segment", fileId: e.fileId, count: e.segments.length });
        }),
        api.onTranscribeProgress((e) => onJobEvent(e.jobId, { kind: "progress", ratio: e.ratio })),
        api.onTranscribeDone((e) => onJobEvent(e.jobId, { kind: "done", fileIds: e.fileIds })),
        api.onTranscribeError((e) => onJobEvent(e.jobId, { kind: "error", message: e.message })),
        api.onTranscribeCancelled((e) => onJobEvent(e.jobId, { kind: "cancelled" })),
        api.onStopped((e) => {
          if (e.result) {
            // Rust 側が停止まで済ませている。手動の止めると競合しても結果を捨てない
            const phaseOk =
              state.phase === "recording" || state.phase === "stopping" || state.phase === "error";
            if (!phaseOk || (e.id !== state.id && e.id !== lastId)) return;
            stopTick();
            clearStopWait();
            const adopted = adoptTranscribeJob(e.result.transcribeJobId, resultFileIds(e.result));
            set({
              ...adopted,
              ...(e.result.transcribeJobId ? { liveJobId: e.result.transcribeJobId } : {}),
              phase: "idle",
              id: null,
              result: e.result,
              ...stopBlockWrite(e.result),
              stopReason: e.reason,
              level: { system: 0, mic: 0 },
              storage: "ok",
              error: null,
            });
            return;
          }
          if (e.id !== state.id || state.phase !== "recording") return;
          // 結果が無いときは録れた分を受け取るため停止を呼ぶ
          void stop(e.reason);
        }),
      ]);
    } catch (err) {
      attaching = null;
      console.warn("会議録音イベントの購読に失敗:", err);
    }
  })();
  return attaching;
}

const PENDING_WRITE_LIMIT = 20;
/** recordingId 単位で上書きして残す（直近 20 件まで。古いものから捨てる） */
function withBlockWrite(
  recordingId: string,
  patch: Partial<PendingBlockWrite>,
): Record<string, PendingBlockWrite> {
  const next = { ...state.pendingBlockWrites };
  const merged: PendingBlockWrite = { ...ownGet(next, recordingId)!, ...patch, recordingId };
  delete next[recordingId]; // 末尾に入れ直して新しい順を保つ
  ownSet(next, recordingId, merged);
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - PENDING_WRITE_LIMIT))) delete next[k];
  return next;
}

/** 停止結果のうち、ブロックへ書くもの（何も録れなければ ready に戻す。録れていれば長さ） */
function stopBlockWrite(result: MeetingRecStopResult): Pick<MeetingRecorderState, "pendingBlockWrites"> {
  if (!result.fileId) return { pendingBlockWrites: withBlockWrite(result.id, { reset: true, durationMs: undefined }) };
  return result.durationMs > 0
    ? { pendingBlockWrites: withBlockWrite(result.id, { durationMs: result.durationMs }) }
    : { pendingBlockWrites: state.pendingBlockWrites };
}

/** ブロックが書き込みを適用したら呼ぶ。start は開始情報、stop は長さ / reset を消す */
export function consumeBlockWrite(recordingId: string, part: "start" | "stop"): void {
  const cur = ownGet(state.pendingBlockWrites, recordingId)!;
  if (!cur) return;
  const next: PendingBlockWrite = { ...cur };
  if (part === "start") delete next.start;
  else {
    delete next.durationMs;
    delete next.reset;
  }
  const rest = { ...state.pendingBlockWrites };
  if (!next.start && next.durationMs === undefined && !next.reset) delete rest[recordingId];
  else ownSet(rest, recordingId, next);
  set({ pendingBlockWrites: rest });
}

/** 録音中に届く発言を fileId ごとにためる（直近 5 録音まで。保存は素材側なのでここは表示用） */
const LIVE_FILE_LIMIT = 5;
function appendLiveSegments(fileId: string, track: "system" | "mic" | null, segs: MeetingTranscribeSegment[]): void {
  const added = segs.map((s) => ({ track, startMs: s.startMs, endMs: s.endMs, text: s.text }));
  const merged = sortSegments([...(ownGet(state.liveSegments, fileId) ?? []), ...added]);
  const next: Record<string, TranscriptSegment[]> = { ...state.liveSegments };
  delete next[fileId]; // 末尾に入れ直して「新しい順」を保つ
  next[fileId] = merged;
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - LIVE_FILE_LIMIT))) delete next[k];
  set({ liveSegments: next });
}

// ── 文字起こしジョブ（jobId ごと） ──
type JobEvent =
  | { kind: "segment"; fileId: string; count: number }
  | { kind: "progress"; ratio: number }
  | { kind: "done"; fileIds: string[] }
  | { kind: "error"; message: string }
  | { kind: "cancelled" };

/** adopt 前（start 応答より先）に届いたイベント。adopt 時に順に反映する */
const pendingByJob = new Map<string, JobEvent[]>();
/** 終端（done / error / cancelled）を迎えたジョブ。adopt しても running に戻さない */
const finishedJobs = new Set<string>();

const JOB_MEMORY_LIMIT = 50;
/** 終端済み jobId を記録する（直近 50 件。超えたら古い順に捨てる） */
function markFinished(jobId: string): void {
  finishedJobs.delete(jobId);
  finishedJobs.add(jobId);
  while (finishedJobs.size > JOB_MEMORY_LIMIT) finishedJobs.delete(finishedJobs.values().next().value as string);
}
function setPending(jobId: string, q: JobEvent[]): void {
  pendingByJob.delete(jobId);
  pendingByJob.set(jobId, q);
  while (pendingByJob.size > JOB_MEMORY_LIMIT) pendingByJob.delete(pendingByJob.keys().next().value as string);
}

function applyJobEvent(job: MeetingTranscribeState, ev: JobEvent): MeetingTranscribeState {
  if (job.status !== "running") return job; // 最初の終端だけを採用する
  switch (ev.kind) {
    case "segment":
      return {
        ...job,
        segmentCount: job.segmentCount + ev.count,
        fileIds: job.fileIds.includes(ev.fileId) ? job.fileIds : [...job.fileIds, ev.fileId],
      };
    case "progress":
      return { ...job, ratio: ev.ratio };
    case "done":
      return { ...job, status: "done", ratio: 1, fileIds: ev.fileIds };
    case "error":
      return { ...job, status: "failed", message: ev.message };
    case "cancelled":
      return { ...job, status: "cancelled" };
  }
}

/** そのファイルの新しいジョブが始まるとき: 前回の発言（live）と終わり方を手放す */
function resetFilesForNewJob(fileIds: string[]): Partial<MeetingRecorderState> {
  const liveSegments = { ...state.liveSegments };
  const lastJobByFile = { ...state.lastJobByFile };
  for (const f of fileIds) {
    delete liveSegments[f];
    delete lastJobByFile[f];
  }
  return { liveSegments, lastJobByFile };
}

/** 既存の録音のやり直しとして始めたジョブ（録音由来のジョブと区別する） */
const rerunJobs = new Set<string>();

function omitKeys<T>(rec: Record<string, T>, keys: string[]): Record<string, T> {
  const next = { ...rec };
  for (const k of keys) delete next[k];
  return next;
}

function onJobEvent(jobId: string, ev: JobEvent): void {
  const job = ownGet(state.transcribes, jobId)!;
  if (job) {
    const next = applyJobEvent(job, ev);
    if (next !== job) {
      let lastJobByFile = state.lastJobByFile;
      if (next.status !== "running") {
        markFinished(jobId);
        // 録音由来のジョブは、segment が 1 件も無いまま失敗しても録音の fileId に結びつける
        const files = new Set(next.fileIds);
        if (jobId === state.liveJobId && state.startInfo) files.add(state.startInfo.fileId);
        lastJobByFile = { ...lastJobByFile };
        for (const f of files) ownSet(lastJobByFile, f, next.status);
      }
      // やり直しが途中で終わったら、途中までの発言は手放す（保存してある前の結果と重ねて二重に出さない）
      const liveSegments =
        rerunJobs.has(jobId) && (next.status === "failed" || next.status === "cancelled")
          ? omitKeys(state.liveSegments, next.fileIds)
          : state.liveSegments;
      set({ transcribes: { ...state.transcribes, [jobId]: next }, lastJobByFile, liveSegments });
    }
    return;
  }
  if (finishedJobs.has(jobId)) return;
  const q = pendingByJob.get(jobId) ?? [];
  // 終端は最初の 1 つだけためる
  const hasTerminal = q.some((x) => x.kind === "done" || x.kind === "error" || x.kind === "cancelled");
  if (hasTerminal && (ev.kind === "done" || ev.kind === "error" || ev.kind === "cancelled" || ev.kind === "segment")) return;
  setPending(jobId, [...q, ev]);
}

/** ジョブを状態に取り込む（状態の差分を返す。先に届いたイベントを反映し、終端済みなら running にしない） */
function adoptTranscribeJob(
  jobId: string | null | undefined,
  fileIds: string[] = [],
  /** 新しいジョブの開始時に手放した後の lastJobByFile（省略すると今の状態から） */
  baseLastJobByFile: Record<string, "done" | "failed" | "cancelled"> = state.lastJobByFile,
): Partial<MeetingRecorderState> {
  if (!jobId) return {};
  if (ownGet(state.transcribes, jobId)) return {};
  if (finishedJobs.has(jobId)) return {};
  let job: MeetingTranscribeState = { jobId, status: "running", ratio: 0, segmentCount: 0, fileIds };
  for (const ev of pendingByJob.get(jobId) ?? []) job = applyJobEvent(job, ev);
  pendingByJob.delete(jobId);
  if (job.status === "running") return { transcribes: { ...state.transcribes, [jobId]: job } };
  // start の応答より先に終端が届いていた: ここで終わりを反映する（lastJobByFile も更新し、
  // 終わりを待つ側・読み直す側が取り逃さないようにする。通常の終端と同じ形）
  markFinished(jobId);
  const lastJobByFile = { ...baseLastJobByFile };
  for (const f of job.fileIds) ownSet(lastJobByFile, f, job.status);
  return { transcribes: { ...state.transcribes, [jobId]: job }, lastJobByFile };
}

/**
 * 既存録音の文字起こしを始め、始めたジョブの id を返す（始められなければ null。失敗は状態に出る）。
 * 終わりを待ちたいときは waitTranscribeJob(jobId)
 */
export async function startTranscribeJob(fileIds: string[]): Promise<string | null> {
  void attachListeners();
  const ms = getMeetingSettings();
  try {
    const { jobId } = await api.startTranscribe({ fileIds, language: ms.language, modelSize: ms.modelSize, vocabulary: buildVocabulary(undefined, ms.vocabulary) });
    rerunJobs.add(jobId);
    const reset = resetFilesForNewJob(fileIds);
    set({ ...reset, ...adoptTranscribeJob(jobId, fileIds, reset.lastJobByFile as MeetingRecorderState["lastJobByFile"]) });
    return jobId;
  } catch (err) {
    const key = `failed-${Date.now()}`;
    markFinished(key);
    set({
      transcribes: {
        ...state.transcribes,
        [key]: { jobId: key, status: "failed", ratio: 0, segmentCount: 0, fileIds, message: String(err) },
      },
    });
    return null;
  }
}

/** 既存録音の文字起こしを始める（素材のプレビューから） */
export async function startTranscribeFor(fileIds: string[]): Promise<boolean> {
  return (await startTranscribeJob(fileIds)) !== null;
}

/** そのジョブが終わった（成功・失敗・取り消し）か。終わったあとに表示を手放されたジョブも終わりとみなす */
function isJobFinished(jobId: string): boolean {
  const job = ownGet(state.transcribes, jobId)!;
  return job ? job.status !== "running" : finishedJobs.has(jobId);
}

/**
 * startTranscribeJob が始めたジョブが終わるまで待つ（fileId ではなくジョブ単位）。
 * 終わったら "finished"、timeoutMs を過ぎても終わらなければ "timeout"（ジョブは止めない）
 */
export function waitTranscribeJob(jobId: string, timeoutMs: number): Promise<"finished" | "timeout"> {
  return new Promise((resolve) => {
    if (isJobFinished(jobId)) return resolve("finished");
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribe(() => {
      if (!isJobFinished(jobId)) return;
      unsub();
      if (timer) clearTimeout(timer);
      resolve("finished");
    });
    timer = setTimeout(() => {
      unsub();
      resolve("timeout");
    }, timeoutMs);
  });
}

/** 終わったジョブに出すトーストの文言キー。取り消し・保存対象なしは出さない（null） */
export function transcribeToastKey(job: MeetingTranscribeState): "meeting.transcribeSaved" | "meeting.transcribeFailed" | null {
  if (job.status === "done") return job.fileIds.length > 0 ? "meeting.transcribeSaved" : null;
  if (job.status === "failed") return "meeting.transcribeFailed";
  return null;
}

/** 終わったジョブ（done / failed / cancelled）の表示を手放す（トースト表示後） */
export function clearTranscribe(jobId: string): void {
  const job = ownGet(state.transcribes, jobId)!;
  if (!job || job.status === "running") return;
  const { [jobId]: _gone, ...rest } = state.transcribes;
  set({ transcribes: rest });
}

/** 起動直後・再読込後に Rust 側が録音中なら状態を合わせる */
export async function syncStatus(): Promise<void> {
  try {
    const s = await api.getStatus();
    if (s.recording && s.id && state.phase === "idle") {
      lastId = s.id;
      set({ phase: "recording", id: s.id, elapsedMs: s.elapsedMs ?? 0 });
      startTick();
    }
  } catch {
    // 状態が取れなくても UI は idle のまま続ける
  }
}

// 開いているノートのタイトル（note-app が更新する）。文字起こしのヒントに使う
let currentNoteTitle = "";
export function setCurrentNoteTitle(title: string): void {
  currentNoteTitle = title;
}
/** 自動で付く「音声ノート YYYY-MM-DD HH:MM」「会議 …」の形はヒントにならないので除く */
export function currentNoteTitleForHint(): string | undefined {
  const t = currentNoteTitle.trim();
  if (!t) return undefined;
  const prefixes = [tStatic("meeting.noteTitlePrefix"), "音声ノート", "Voice note", "会議"];
  if (/\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t) && prefixes.some((p) => t.startsWith(p))) return undefined;
  return t;
}

/** 文字起こしのヒント: ノートのタイトルと設定の用語をカンマで連ねる（空なら undefined） */
export function buildVocabulary(noteTitle: string | undefined, terms: string): string | undefined {
  const v = [noteTitle?.trim(), terms.trim()].filter((x): x is string => !!x).join(", ");
  return v || undefined;
}

/** 「会議を録る」押下: 権限を確認して確認ダイアログを開く */
export async function openConfirm(): Promise<void> {
  if (state.phase !== "idle" && state.phase !== "error") return;
  void attachListeners();
  set({ phase: "confirming", error: null, stopReason: null, permission: null });
  try {
    const permission = await api.getPermission({ request: false, captureSystem: canCaptureSystem() && state.captureSystem });
    if (getState().phase === "confirming") set({ permission });
  } catch {
    // 権限が読めなくても開始は試せる（失敗は start 側で拾う）
  }
}

/** 「相手の声も録る」の切り替え（確認ダイアログ）。権限の表示を新しい条件で読み直す */
export function setCaptureSystem(value: boolean): void {
  if (state.captureSystem === value) return;
  set({ captureSystem: value });
  if (state.phase !== "confirming") return;
  api
    .getPermission({ request: false, captureSystem: value })
    .then((permission) => {
      if (getState().phase === "confirming" && state.captureSystem === value) set({ permission });
    })
    .catch(() => {});
}

export function cancelConfirm(): void {
  if (state.phase === "confirming") set({ phase: "idle", permission: null, blockStart: null });
}

/** 録音の始まりを呼び出し側（ブロック）に返す形 */
export type StartedRecording = { id: string; fileId: string; startedAt: string };

/**
 * 文字起こしブロックの「録音を始める」: 権限を確認して録音を始め、始まったらその情報を返す。
 * 権限が拒否されたときは従来のダイアログ（error 状態）が案内を出し、null を返す。
 * 始まった録音は startInfo.attachToBlockId に印が付き、MeetingRecorderMount は差し込みをしない
 * （ブロック自身が props を埋める）。
 */
export async function startFromBlock(blockId: string, noteTitle?: string): Promise<StartedRecording | null> {
  if (state.phase === "error") dismissError();
  if (state.phase !== "idle" && state.phase !== "confirming") return null;
  await start(blockId, noteTitle);
  const info = getState().startInfo;
  if (getState().phase !== "recording" || !info || info.attachToBlockId !== blockId) return null;
  return { id: info.id, fileId: info.fileId, startedAt: info.startedAt };
}

export async function start(attachToBlockId?: string, noteTitle?: string): Promise<void> {
  if (state.phase !== "confirming" && state.phase !== "idle") return;
  pendingErrors = [];
  set({ phase: "starting", error: null, blockStart: attachToBlockId ?? null });
  void attachListeners();
  try {
    const captureSystem = canCaptureSystem() && state.captureSystem;
    const permission = await api.getPermission({ request: true, captureSystem });
    // 相手の声を録らないときは画面収録の権限を見ない
    if (captureSystem && permission.screen === "denied") {
      set({ phase: "error", permission, error: { kind: "permissionDenied", context: "start" } });
      return;
    }
    // iPad で録れるのはマイクだけ。断られていたら、無音を録らずに案内する
    if (!canCaptureSystem() && permission.mic === "denied") {
      set({ phase: "error", permission, error: { kind: "micDenied", context: "start" } });
      return;
    }
    const ms = getMeetingSettings();
    const r = await api.startRecording({
      captureSystem,
      liveTranscribe: ms.liveTranscribe,
      language: ms.language,
      modelSize: ms.modelSize,
      vocabulary: buildVocabulary(noteTitle, ms.vocabulary),
    });
    // start 応答より先に届いたエラーのうち、この録音のもの（または id 無し）だけ反映する
    const early = pendingErrors.filter((p) => p.id === undefined || p.id === r.id);
    pendingErrors = [];
    lastId = r.id;
    set({
      error: early.length
        ? { kind: "failed", context: "recording", message: early[early.length - 1].message }
        : null,
      phase: "recording",
      id: r.id,
      elapsedMs: 0,
      level: { system: 0, mic: 0 },
      storage: "ok",
      result: null,
      stopReason: null,
      ...resetFilesForNewJob([r.fileId]),
      ...adoptTranscribeJob(r.transcribeJobId),
      liveJobId: r.transcribeJobId ?? null,
      permission,
      startInfo: { id: r.id, fileId: r.fileId, startedAt: r.startedAt, captureSystem, ...(attachToBlockId ? { attachToBlockId } : {}) },
      blockStart: null,
      ...(attachToBlockId
        ? {
            pendingBlockWrites: withBlockWrite(r.id, {
              blockId: attachToBlockId,
              start: { fileId: r.fileId, startedAt: r.startedAt },
            }),
          }
        : {}),
    });
    startTick();
    // 録音が実際に始まったあとで、未取得のモデルを自動で取得する（ダイアログからでも文字起こしブロックからでも
    // ここを通る。権限の拒否・開始の失敗では取得しない）。録音は止めない
    if (ms.liveTranscribe) void autoFetchModelAfterStart(ms.modelSize);
  } catch (err) {
    pendingErrors = [];
    set({ phase: "error", error: { kind: "failed", context: "start", message: String(err) } });
  }
}

// ── 録音の開始後のモデル自動取得 ──
const modelFailureListeners = new Set<() => void>();
/** 録音の開始後の自動取得が失敗したときに知らせてもらう（画面が録音まわりのトーストで 1 文出す） */
export function onAutoModelDownloadFailed(cb: () => void): () => void {
  modelFailureListeners.add(cb);
  return () => modelFailureListeners.delete(cb);
}

/**
 * 未取得で自動取得してよいときだけ取得する（取得済み・取り消し/削除済み・この起動で試し済みなら何もしない）。
 * 失敗したときだけ知らせる（取り消し・自動では取らない場合は黙る）
 */
async function autoFetchModelAfterStart(size: MeetingModelSize): Promise<void> {
  try {
    const ok = await ensureTranscribeModel(size, { auto: true });
    if (!ok && getModelDownloadState(size).status === "failed") modelFailureListeners.forEach((l) => l());
  } catch {
    modelFailureListeners.forEach((l) => l());
  }
}

export async function stop(reason: "limit" | "error" | null = null): Promise<void> {
  if (state.phase !== "recording") return;
  stopTick();
  set({ phase: "stopping" });
  try {
    const result = await api.stopRecording();
    // 待っている間に上限側の stopped で採用済みなら何もしない
    if (getState().phase !== "stopping") return;
    clearStopWait();
    const adopted = adoptTranscribeJob(result.transcribeJobId, resultFileIds(result));
    set({
      ...adopted,
      ...(result.transcribeJobId ? { liveJobId: result.transcribeJobId } : {}),
      phase: "idle",
      id: null,
      result,
      ...stopBlockWrite(result),
      stopReason: reason,
      level: { system: 0, mic: 0 },
      storage: "ok",
      error: null,
    });
  } catch (err) {
    if (getState().phase !== "stopping") return;
    if (String(err).includes("not recording")) {
      // 上限側が先に止めた。stopped{result} が届くのを待つ（来なければ失敗として扱う）
      clearStopWait();
      stopWaitTimer = setTimeout(() => {
        stopWaitTimer = null;
        if (getState().phase !== "stopping") return;
        set({ phase: "error", id: null, error: { kind: "failed", context: "stop", message: String(err) } });
      }, STOP_WAIT_MS);
      return;
    }
    set({ phase: "error", id: null, error: { kind: "failed", context: "stop", message: String(err) } });
  }
}

/** エラー表示を閉じて idle に戻す */
export function dismissError(): void {
  if (state.phase === "error") set({ phase: "idle", error: null, blockStart: null });
}

/** 素材登録を終えた結果を手放す（二重登録防止） */
export function clearResult(): void {
  if (state.result) set({ result: null });
}

/** テスト用: 初期状態へ戻す */
export function __resetForTest(): void {
  stopTick();
  unlisten.forEach((u) => u());
  unlisten = [];
  attaching = null;
  pendingErrors = [];
  lastId = null;
  pendingByJob.clear();
  rerunJobs.clear();
  finishedJobs.clear();
  clearStopWait();
  state = INITIAL;
  syncBackgroundHold();
  listeners.forEach((l) => l());
}
