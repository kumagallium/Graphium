// 会議録音の UI をまとめて描く: 開始確認・完了 / 注意トースト。
// 録音中の表示は左ナビ（MeetingRecorderSidebar）。左ナビの出ない狭い幅でだけここで描く。
// 停止後の素材登録もここで行う。デスクトップ（Tauri）以外では何も描かない。

import { useEffect, useRef, useState } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { isTauri } from "../../lib/platform";
import { relaunchApp } from "../../lib/relaunch";
import { useT } from "../../i18n";
import { useIsDesktop } from "../../hooks/use-media-query";
import { MeetingRecorderSidebar } from "./MeetingRecorderSidebar";
import { MeetingStartDialog } from "./MeetingStartDialog";
import { formatElapsed } from "./format-elapsed";
import { registerRecording, storageResultKey } from "./register-recording";
import * as api from "./api";
import { canCaptureSystem } from "./capture-system";
import { bytesToMb, canAutoDownload, useModelDownloadState } from "./model-auto-download";
import { clearResult, clearTranscribe, dismissError, onAutoModelDownloadFailed, transcribeToastKey } from "./store";
import { getMeetingSettings } from "../settings/store";
import { useMeetingRecorder, useMeetingRecorderBoot } from "./use-meeting-recorder";

/** 空き不足・保存の失敗の知らせを出しておく時間 */
const STORAGE_TOAST_MS = 15_000;

/** 録音の開始時に差し込む文字起こしブロックの props */
export type MeetingBlockInsertProps = { recordingId: string; fileId: string; startedAt: string };

export function MeetingRecorderMount({
  insertBlock,
  createNote,
}: {
  /** 開いているノートのカーソル位置にブロックを差し込む。挿入できたら true */
  insertBlock?: (props: MeetingBlockInsertProps) => boolean;
  /** 開いているノートが無いとき、新規ノートを作って先頭にブロックを置く */
  createNote?: (props: MeetingBlockInsertProps) => Promise<void>;
} = {}) {
  const enabled = isTauri();
  const isDesktop = useIsDesktop();
  const t = useT();
  const rec = useMeetingRecorder();
  useMeetingRecorderBoot(enabled);
  const [toast, setToast] = useState<string | null>(null);
  const [transcribeToast, setTranscribeToast] = useState<string | null>(null);
  // 空き不足・書き込みの失敗は、録音を失う前に気づけるよう長めに出す
  const [storageToast, setStorageToast] = useState<string | null>(null);
  const handledRef = useRef<string | null>(null);
  const [modelMissing, setModelMissing] = useState(false);
  // 未取得のモデルの大きさの目安（MB）
  const [modelMb, setModelMb] = useState<number | null>(null);
  // 取得の状態は共有（受信箱・設定からの取得も含む）。完了・取り消し・失敗で下の再読み込みと文が切り替わる
  const modelDl = useModelDownloadState(getMeetingSettings().modelSize);

  // 録音が始まったら、文字起こしブロックを 1 回だけ差し込む（同じ録音で二度入れない）
  const insertedRef = useRef<string | null>(null);
  const insertBlockRef = useRef(insertBlock);
  insertBlockRef.current = insertBlock;
  const createNoteRef = useRef(createNote);
  createNoteRef.current = createNote;
  const startInfo = rec.startInfo;
  const startInfoRef = useRef(startInfo);
  startInfoRef.current = startInfo;
  useEffect(() => {
    if (!enabled || !startInfo || insertedRef.current === startInfo.id) return;
    insertedRef.current = startInfo.id;
    // ブロックの「録音を始める」から始めた録音は、ブロック自身が props を埋める（ここでは差し込まない）
    if (startInfo.attachToBlockId) return;
    const props = { recordingId: startInfo.id, fileId: startInfo.fileId, startedAt: startInfo.startedAt };
    let inserted = false;
    try {
      inserted = insertBlockRef.current?.(props) ?? false;
    } catch (err) {
      console.warn("文字起こしブロックの挿入に失敗:", err);
    }
    if (!inserted) {
      void createNoteRef.current?.(props)?.catch((err) => console.warn("議事録ノートの作成に失敗:", err));
    }
  }, [enabled, startInfo]);

  // 停止結果が来たら素材に登録し、数秒だけ完了トーストを出す
  useEffect(() => {
    const result = rec.result;
    if (!enabled || !result || handledRef.current === result.id) return;
    handledRef.current = result.id;
    const reason = rec.stopReason;
    void (async () => {
      let count = 0;
      try {
        count = await registerRecording(result);
      } catch (err) {
        console.warn("会議録音の素材登録に失敗:", err);
        setToast(t("meeting.registerFailed"));
        clearResult();
        return;
      }
      clearResult();
      if (count === 0) {
        // 両方のトラックが録れていない（fileId なし）
        setToast(t("meeting.failed"));
        return;
      }
      // 保存しきれていない音・失った音があれば、完了の知らせとは別に出す
      const storageKey = storageResultKey(result);
      if (storageKey) {
        setStorageToast(t(storageKey, { time: formatElapsed(result.lostMs ?? 0) }));
      }
      // 相手の声を録らない設定で始めた録音は、相手側が無いのが当たり前なので「一部」扱いにしない
      const selfOnly = startInfoRef.current?.id === result.id && startInfoRef.current.captureSystem === false;
      const partial = selfOnly ? !result.tracks.mic : !result.tracks.system || !result.tracks.mic;
      if (reason === "limit") setToast(t(partial ? "meeting.limitReachedPartial" : "meeting.limitReached"));
      else if (partial) setToast(t(result.tracks.system ? "meeting.savedOnlyOther" : "meeting.savedOnlySelf"));
      else setToast(t("meeting.saved"));
    })();
  }, [enabled, rec.result, rec.stopReason, t]);

  const storage = rec.phase === "recording" ? rec.storage : "ok";
  useEffect(() => {
    if (!enabled || storage === "ok") return;
    setStorageToast(t(storage === "failing" ? "meeting.storageFailing" : "meeting.storageLow"));
  }, [enabled, storage, t]);
  useEffect(() => {
    if (!storageToast) return;
    const timer = setTimeout(() => setStorageToast(null), STORAGE_TOAST_MS);
    return () => clearTimeout(timer);
  }, [storageToast]);

  // 録音を始めたあとのモデルの自動取得が失敗したら、録音まわりのトーストで 1 文知らせる（録音は続いている）
  useEffect(() => {
    if (!enabled) return;
    return onAutoModelDownloadFailed(() => setToast(t("meeting.modelDownloadFailed")));
  }, [enabled, t]);

  // 停止の失敗は同意ダイアログではなくトーストで知らせる
  useEffect(() => {
    if (rec.phase === "error" && rec.error?.context === "stop") {
      setToast(t("meeting.stopFailed"));
      dismissError();
    }
  }, [rec.phase, rec.error, t]);

  // 文字起こしの完了 / 失敗は別のトーストで知らせる（録音の保存トーストとは別）
  const transcribes = rec.transcribes;
  useEffect(() => {
    if (!enabled) return;
    for (const job of Object.values(transcribes)) {
      if (job.status === "running") continue;
      const key = transcribeToastKey(job);
      if (key) setTranscribeToast(t(key));
      clearTranscribe(job.jobId);
    }
  }, [enabled, transcribes, t]);
  const runningJobs = Object.values(transcribes).filter((j) => j.status === "running");
  useEffect(() => {
    if (!transcribeToast) return;
    const timer = setTimeout(() => setTranscribeToast(null), 4000);
    return () => clearTimeout(timer);
  }, [transcribeToast]);

  // 開始ダイアログを開いたとき、録音中の文字起こしが ON でモデル未取得なら知らせる（取得はここでは始めない。
  // 「始める」を押して録音を始めたときに取得する。今回の録音は取得が終わってから文字起こしできる）。
  // 取得の完了・取り消し・失敗（modelDl.status の変化）でモデルの有無を読み直し、古い文を残さない
  const confirming = rec.phase === "confirming";
  useEffect(() => {
    if (!enabled || !confirming) return;
    const ms = getMeetingSettings();
    if (!ms.liveTranscribe) { setModelMissing(false); setModelMb(null); return; }
    let cancelled = false;
    api.getModelStatus()
      .then((list) => {
        if (cancelled) return;
        const st = list.find((m) => m.size === ms.modelSize);
        const missing = !st?.present;
        setModelMissing(missing);
        setModelMb(missing && st ? bytesToMb(st.expectedBytes) : null);
      })
      .catch(() => { if (!cancelled) setModelMissing(false); });
    return () => { cancelled = true; };
  }, [enabled, confirming, modelDl.status]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  if (!enabled) return null;

  // ブロックの「録音を始める」から始めたときは、開始処理中（starting）にダイアログを出さない。
  // 失敗したときだけ案内モード（同意文と「始める」なし）で開く
  const blockStarting = rec.blockStart !== null;
  const dialogOpen =
    rec.phase === "confirming" ||
    (rec.phase === "starting" && !blockStarting) ||
    (rec.phase === "error" && rec.error?.context !== "stop");
  const errorMessage =
    rec.error?.kind === "failed" ? (rec.error.message ?? t("meeting.failed")) : null;

  return (
    <>
      <MeetingStartDialog
        open={dialogOpen}
        permission={
          rec.error?.kind === "permissionDenied"
            ? { screen: "denied", mic: rec.permission?.mic ?? "unknown" }
            : rec.permission
        }
        guideOnly={blockStarting && rec.phase === "error"}
        onRestart={() => void relaunchApp()}
        busy={rec.phase === "starting"}
        onOpenSettings={() => void api.openScreenSettings().catch(() => {})}
        errorMessage={errorMessage}
        modelMissing={modelMissing}
        modelDownloadMb={
          modelMissing && modelMb !== null && (modelDl.status === "downloading" || canAutoDownload(getMeetingSettings().modelSize))
            ? modelMb
            : null
        }
        modelDownloading={modelDl.status === "downloading"}
        micOnly={!canCaptureSystem()}
        captureSystem={rec.captureSystem}
        onCaptureSystemChange={rec.setCaptureSystem}
        onStart={() => {
          if (rec.phase === "error") rec.dismissError();
          void rec.start();
        }}
        onCancel={() => {
          if (rec.phase === "error") rec.dismissError();
          else rec.cancel();
        }}
      />
      {/* 入力欄は下に来るので、上に出す */}
      {!isDesktop && (rec.phase === "recording" || rec.phase === "stopping") && (
        <div className="fixed left-3 top-14 z-[9999] rounded-lg bg-popover pl-2 shadow-lg">
          <MeetingRecorderSidebar variant="inline" />
        </div>
      )}
      {rec.phase === "idle" && runningJobs.length > 0 && (
        <div
          className="gph-toast fixed bottom-4 right-4 z-[9999] flex items-center gap-1.5 rounded-full border border-border bg-popover py-1.5 pl-3 pr-3.5 text-xs shadow-lg"
          role="status"
        >
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-muted-foreground" />
          <span className="text-foreground">{t("meeting.transcribeFinishing")}</span>
        </div>
      )}
      {transcribeToast && (
        <div
          className="gph-toast fixed bottom-28 right-4 z-[9999] flex items-center gap-1.5 rounded-full border border-border bg-popover py-1.5 pl-3 pr-3.5 text-xs shadow-lg"
          role="status"
        >
          <Check size={13} className="shrink-0 text-muted-foreground" />
          <span className="text-foreground">{transcribeToast}</span>
        </div>
      )}
      {storageToast && (
        <div
          className="gph-toast fixed bottom-40 right-4 z-[9999] flex max-w-sm items-start gap-1.5 rounded-xl border border-border bg-popover px-3 py-2 text-xs shadow-lg"
          role="alert"
        >
          <TriangleAlert size={13} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="text-foreground">{storageToast}</span>
        </div>
      )}
      {toast && (
        <div
          className="gph-toast fixed bottom-16 right-4 z-[9999] flex items-center gap-1.5 rounded-full border border-border bg-popover py-1.5 pl-3 pr-3.5 text-xs shadow-lg"
          role="status"
        >
          <Check size={13} className="shrink-0 text-muted-foreground" />
          <span className="text-foreground">{toast}</span>
        </div>
      )}
    </>
  );
}
