// 声の記録を振り分けるダイアログ（表示だけ。状態・再生・保存は VoiceRoutingDialog が持つ）
// 4 段階: pick（録音を選ぶ）→ routing（振り分け中）→ review（確かめる）／ error

import { useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Mic, Pause, Play, X } from "lucide-react";
import { DIALOG_LAYER } from "@/ui/z-layers";
import { useT } from "../../i18n";
import { formatDateTime } from "../../lib/format-datetime";
import { mmss } from "../meeting-recorder/transcript-format";
import { END_OF_NOTE, type RoutedRecord, type RoutingStep } from "./types";
import { canApply, sortByTime, unresolvedCount } from "./review-state";

export type VoiceRoutingStage = "pick" | "routing" | "review" | "error";

/** エラー画面から先へ進む方法: 一覧を読み直す / 別の録音を選ぶ / 同じ録音でもう一度 */
export type VoiceRoutingRecovery = "reload" | "pickAnother" | "retry";

export type VoiceRecordingOption = { fileId: string; name: string; uploadedAt: string };

export type VoiceRoutingDialogViewProps = {
  stage: VoiceRoutingStage;
  onClose: () => void;
  // pick
  /** null は読み込み中 */
  recordings?: VoiceRecordingOption[] | null;
  /** 文字起こしが無かった録音（その行の下に案内を出す） */
  noTranscriptFileId?: string | null;
  onPick?: (fileId: string) => void;
  // routing
  progress?: { done: number; total: number } | null;
  onCancel?: () => void;
  // review
  recordingName?: string;
  /** 録音の開始時刻が分かるとき（時刻の表示を実時刻にする） */
  recordingStart?: Date | null;
  records?: RoutedRecord[];
  steps?: RoutingStep[];
  playingId?: string | null;
  onPlay?: (record: RoutedRecord) => void;
  onMemoChange?: (utteranceId: string, memo: string) => void;
  onStepChange?: (utteranceId: string, step: number | null) => void;
  onExclude?: (utteranceId: string) => void;
  onRestore?: (utteranceId: string) => void;
  onApply?: () => void;
  // error
  errorMessage?: string;
  errorRecovery?: VoiceRoutingRecovery;
  onReload?: () => void;
  onPickAnother?: () => void;
  onRetry?: () => void;
};

const ghostBtn =
  "rounded-md border border-border bg-background px-3 py-1.5 text-xs text-foreground hover:bg-muted transition-colors";
const primaryBtn =
  "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed";

/** 時刻の表示。録音開始が分かれば実時刻 HH:MM、無ければ録音の中の位置 mm:ss */
function timeLabel(startMs: number, recordingStart: Date | null | undefined): string {
  if (!recordingStart) return mmss(startMs);
  const at = new Date(recordingStart.getTime() + startMs);
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

export function VoiceRoutingDialogView(props: VoiceRoutingDialogViewProps) {
  const t = useT();
  const { stage, onClose } = props;
  return (
    <div
      className={`fixed inset-0 ${DIALOG_LAYER} flex items-center justify-center bg-black/40`}
      onClick={(e) => {
        // 振り分け中と確かめている間は、暗幕の押下では閉じない（直した内容が 1 回の押し間違いで消えないように）
        if (e.target === e.currentTarget && stage !== "routing" && stage !== "review") onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("voiceRouting.title")}
        className="bg-background border border-border rounded-lg shadow-2xl w-[calc(100%-2rem)] max-w-3xl max-h-[85vh] flex flex-col overflow-hidden"
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
          <h2 className="text-sm font-semibold text-foreground">{t("voiceRouting.title")}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("voiceRouting.close")}
            data-tooltip={t("voiceRouting.close")}
            className="ml-auto rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <X size={16} />
          </button>
        </div>
        {stage === "pick" && <PickStage {...props} />}
        {stage === "routing" && <RoutingStage {...props} />}
        {stage === "review" && <ReviewStage {...props} />}
        {stage === "error" && <ErrorStage {...props} />}
      </div>
    </div>
  );
}

function PickStage({ recordings = [], noTranscriptFileId, onPick }: VoiceRoutingDialogViewProps) {
  const t = useT();
  if (recordings === null) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10">
        <Loader2 size={20} className="animate-spin text-primary" aria-hidden />
        <p role="status" className="text-xs text-muted-foreground">
          {t("common.loading")}
        </p>
      </div>
    );
  }
  if (recordings.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10">
        <Mic size={28} className="text-muted-foreground/50" aria-hidden />
        <p className="text-xs text-muted-foreground">{t("voiceRouting.noAudio")}</p>
      </div>
    );
  }
  return (
    <div className="flex-1 overflow-auto p-4">
      <p className="mb-2 text-xs text-muted-foreground">{t("voiceRouting.pickLabel")}</p>
      <ul className="flex flex-col gap-2">
        {recordings.map((r) => (
          <li key={r.fileId}>
            <button
              type="button"
              onClick={() => onPick?.(r.fileId)}
              className="flex w-full items-center gap-3 rounded-lg border border-border bg-card p-3 text-left transition-colors hover:border-primary/40 hover:bg-primary/5"
            >
              <Mic size={14} className="shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm text-foreground">{r.name}</span>
              <span className="shrink-0 text-[10px] text-muted-foreground">{formatDateTime(r.uploadedAt)}</span>
            </button>
            {noTranscriptFileId === r.fileId && (
              <p role="status" className="mt-1 px-1 text-xs text-warning">
                {t("voiceRouting.noTranscript")}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RoutingStage({ progress, onCancel }: VoiceRoutingDialogViewProps) {
  const t = useT();
  return (
    <>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10">
        <Loader2 size={20} className="animate-spin text-primary" aria-hidden />
        <p className="text-sm text-foreground">{t("voiceRouting.routing")}</p>
        {progress && progress.total > 0 && (
          <p className="text-xs text-muted-foreground">
            {t("voiceRouting.progress", { done: String(progress.done), total: String(progress.total) })}
          </p>
        )}
      </div>
      <div className="flex justify-end border-t border-border px-4 py-3">
        <button type="button" onClick={onCancel} className={ghostBtn}>
          {t("voiceRouting.cancel")}
        </button>
      </div>
    </>
  );
}

function ErrorStage({
  errorMessage,
  errorRecovery = "retry",
  onReload,
  onPickAnother,
  onRetry,
  onClose,
}: VoiceRoutingDialogViewProps) {
  const t = useT();
  const action = {
    reload: { label: t("voiceRouting.reload"), run: onReload },
    pickAnother: { label: t("voiceRouting.pickAnother"), run: onPickAnother },
    retry: { label: t("voiceRouting.retry"), run: onRetry },
  }[errorRecovery];
  return (
    <>
      <div className="flex-1 px-4 py-8">
        <p role="alert" className="text-sm text-foreground">
          {errorMessage}
        </p>
      </div>
      <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
        <button type="button" onClick={onClose} className={ghostBtn}>
          {t("voiceRouting.close")}
        </button>
        <button type="button" onClick={action.run} className={primaryBtn}>
          {action.label}
        </button>
      </div>
    </>
  );
}

function ReviewStage({
  recordingName = "",
  recordingStart,
  records = [],
  steps = [],
  playingId,
  onPlay,
  onMemoChange,
  onStepChange,
  onExclude,
  onRestore,
  onApply,
  onClose,
}: VoiceRoutingDialogViewProps) {
  const t = useT();
  const [skipOpen, setSkipOpen] = useState(false);
  const sorted = sortByTime(records);
  const memos = sorted.filter((r) => r.kind === "memo");
  const skips = sorted.filter((r) => r.kind === "skip");
  const unresolved = unresolvedCount(records);
  const applicable = canApply(records);
  return (
    <>
      <div className="flex-1 overflow-auto p-4">
        <div className="mb-2 flex items-center gap-2">
          <span className="min-w-0 truncate text-xs font-medium text-foreground">
            {t("voiceRouting.summary", { name: recordingName, n: String(memos.length) })}
          </span>
        </div>
        {unresolved > 0 && (
          <p role="status" className="mb-2 text-xs text-warning">
            {t("voiceRouting.unresolved", { n: String(unresolved) })}
          </p>
        )}
        {memos.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">{t("voiceRouting.emptyReview")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {memos.map((r) => {
              const playing = playingId === r.utteranceId;
              const undecided = r.step === null;
              return (
                <li
                  key={r.utteranceId}
                  className="flex items-start gap-2 rounded-lg border border-border bg-card p-2"
                >
                  <button
                    type="button"
                    onClick={() => onPlay?.(r)}
                    aria-label={playing ? t("voiceRouting.pause") : t("voiceRouting.play")}
                    data-tooltip={playing ? t("voiceRouting.pause") : t("voiceRouting.play")}
                    className="mt-0.5 flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-1.5 py-1 text-[11px] tabular-nums text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  >
                    {playing ? <Pause size={12} aria-hidden /> : <Play size={12} aria-hidden />}
                    {timeLabel(r.startMs, recordingStart)}
                  </button>
                  <div className="min-w-0 flex-1">
                    <input
                      type="text"
                      value={r.memo}
                      onChange={(e) => onMemoChange?.(r.utteranceId, e.target.value)}
                      aria-label={t("voiceRouting.memoLabel")}
                      className="w-full rounded border border-border bg-background px-2 py-1 text-sm text-foreground outline-none focus:border-primary transition-colors"
                    />
                    {/* 切らずに折り返す（聞き取った文と入れる文を見比べるための行なので、全部見える必要がある） */}
                    <p className="mt-0.5 whitespace-pre-wrap break-words px-1 text-[11px] text-muted-foreground">
                      {t("voiceRouting.heard", { text: r.heard })}
                    </p>
                  </div>
                  <select
                    value={r.step === null ? "" : String(r.step)}
                    onChange={(e) => onStepChange?.(r.utteranceId, e.target.value === "" ? null : Number(e.target.value))}
                    aria-label={t("voiceRouting.stepLabel")}
                    className={`w-44 shrink-0 rounded border px-2 py-1 text-xs outline-none focus:border-primary transition-colors ${
                      undecided
                        ? "border-warning-border bg-warning-bg text-warning"
                        : "border-border bg-background text-foreground"
                    }`}
                  >
                    <option value="">{t("voiceRouting.stepPlaceholder")}</option>
                    {steps.map((s, i) => (
                      <option key={s.blockId} value={String(i + 1)}>
                        {t("voiceRouting.stepOption", { n: String(i + 1), title: s.title })}
                      </option>
                    ))}
                    {/* ステップの外（本文の最後）。ステップの無いノートでは、これが唯一の入れ先 */}
                    <option value={String(END_OF_NOTE)}>{t("voiceRouting.endOfNote")}</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => onExclude?.(r.utteranceId)}
                    aria-label={t("voiceRouting.exclude")}
                    data-tooltip={t("voiceRouting.exclude")}
                    className="mt-0.5 shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  >
                    <X size={14} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setSkipOpen((v) => !v)}
            aria-expanded={skipOpen}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            {skipOpen ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
            {t("voiceRouting.skipToggle", { n: String(skips.length) })}
          </button>
          {skipOpen && (
            <ul className="mt-2 flex flex-col gap-1">
              {skips.length === 0 && (
                <li className="px-1 text-xs text-muted-foreground">{t("voiceRouting.skipEmpty")}</li>
              )}
              {skips.map((r) => (
                <li key={r.utteranceId} className="flex items-center gap-2 rounded border border-border-subtle px-2 py-1">
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {timeLabel(r.startMs, recordingStart)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={r.heard}>
                    {r.heard}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRestore?.(r.utteranceId)}
                    className="shrink-0 rounded px-2 py-0.5 text-xs text-primary hover:bg-muted transition-colors"
                  >
                    {t("voiceRouting.include")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-border px-4 py-3">
        <button type="button" onClick={onClose} className={ghostBtn}>
          {t("voiceRouting.cancel")}
        </button>
        <span {...(!applicable ? { "data-tooltip": t("voiceRouting.applyDisabled") } : {})}>
          <button type="button" onClick={onApply} disabled={!applicable} className={primaryBtn}>
            {t("voiceRouting.apply")}
          </button>
        </span>
      </div>
    </>
  );
}
