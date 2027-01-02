// 声の入力・声で書くが続けられないときの小窓。理由と、その場でできること（取得・設定を開く）を出す。
// 表示だけの部品（VoiceErrorCardView）と、取得の状態につないだ部品（VoiceErrorCard）に分ける。
// モデルの取得は、利用者が「ダウンロード」を押したときだけ始める。

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useT } from "../../i18n";
import * as meetingApi from "../meeting-recorder/api";
import {
  bytesToMb,
  downloadPercent,
  ensureTranscribeModel,
  useModelDownloadState,
} from "../meeting-recorder/model-auto-download";
import { getMeetingSettings } from "../settings/store";

export type VoiceErrorKind = "model-missing" | "mic-denied" | "no-device" | "no-speech" | "failed" | "busy";

/** 取得の段。idle は取得前 */
export type VoiceModelPhase = "idle" | "downloading" | "done" | "failed";

/** 「準備ができました」を出しておく時間 */
export const VOICE_MODEL_DONE_MS = 4_000;

/** 自分では消さない（利用者が × で閉じるか、次に始めるまで残す） */
export const isStickyVoiceError = (kind: VoiceErrorKind): boolean => kind === "model-missing" || kind === "mic-denied";

const MESSAGE_KEY: Record<VoiceErrorKind, string> = {
  "model-missing": "voiceInput.error.modelMissing",
  "mic-denied": "voiceInput.error.micDenied",
  "no-device": "voiceInput.error.noDevice",
  "no-speech": "voiceInput.error.noSpeech",
  failed: "voiceInput.error.failed",
  busy: "voiceWriting.error.busy",
};

const buttonBase = "rounded-md px-2.5 py-1 text-xs transition-colors pointer-coarse:min-h-11 pointer-coarse:px-3";
const primaryButton = `${buttonBase} bg-primary text-primary-foreground hover:bg-primary/90`;
const secondaryButton = `${buttonBase} border border-border text-foreground hover:bg-accent`;

export function VoiceErrorCardView({
  kind,
  phase = "idle",
  percent = 0,
  sizeMb = null,
  onDownload,
  onOpenSettings,
  onClose,
  className = "",
}: {
  kind: VoiceErrorKind;
  phase?: VoiceModelPhase;
  percent?: number;
  /** モデルの大きさ（MB）。分からなければ null */
  sizeMb?: number | null;
  onDownload?: () => void;
  onOpenSettings?: () => void;
  onClose: () => void;
  /** 置く位置 */
  className?: string;
}) {
  const t = useT();
  const model = kind === "model-missing";
  // 文の部分を押しても設定が開く（取得前・失敗・マイクの拒否）
  const textOpensSettings = kind === "mic-denied" || (model && (phase === "idle" || phase === "failed"));

  let message = t(MESSAGE_KEY[kind]);
  let sub: string | null = null;
  if (model && phase === "idle") {
    sub = sizeMb ? t("voiceInput.model.size", { size: String(sizeMb) }) : t("voiceInput.model.once");
  } else if (model && phase === "downloading") {
    message = t("voiceInput.model.downloading", { percent: String(percent) });
  } else if (model && phase === "done") {
    message = t("voiceInput.model.done");
  } else if (model && phase === "failed") {
    message = t("voiceInput.model.failed");
  }

  const text = (
    <>
      <span className="block">{message}</span>
      {sub && <span className="mt-0.5 block text-[11px] text-muted-foreground">{sub}</span>}
    </>
  );

  return (
    <div
      role="status"
      // 押してもエディタの選択を動かさない
      onMouseDown={(e) => e.preventDefault()}
      className={`w-max max-w-[18rem] rounded-md border border-border bg-popover p-2 text-left text-xs text-foreground shadow-sm ${className}`}
    >
      <div className="flex items-start gap-1">
        {textOpensSettings ? (
          <button type="button" onClick={onOpenSettings} className="min-w-0 flex-1 text-left pointer-coarse:min-h-11">
            {text}
          </button>
        ) : (
          <div className="min-w-0 flex-1">{text}</div>
        )}
        <button
          type="button"
          aria-label={t("common.close")}
          onClick={onClose}
          className="-m-1 inline-flex shrink-0 items-center justify-center rounded-md p-1 text-muted-foreground hover:bg-accent pointer-coarse:size-11"
        >
          <X size={14} aria-hidden />
        </button>
      </div>
      {model && phase === "downloading" && (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
        </div>
      )}
      {textOpensSettings && (
        <div className="mt-2 flex justify-end gap-1.5">
          <button type="button" onClick={onOpenSettings} className={secondaryButton}>
            {t("voiceInput.openSettings")}
          </button>
          {model && (
            <button type="button" onClick={onDownload} className={primaryButton}>
              {t(phase === "failed" ? "voiceInput.model.retry" : "voiceInput.model.download")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── 取得の状態につないだ部品 ──

/** 設定を開く。マイクの拒否は OS の設定、ほかはアプリの設定（AI タブの音声ノート） */
function openSettingsFor(kind: VoiceErrorKind): void {
  if (kind === "mic-denied") {
    void meetingApi.openMicSettings().catch(() => {});
    return;
  }
  window.dispatchEvent(new CustomEvent("graphium-open-settings", { detail: { tab: "ai", section: "meeting" } }));
}

export function VoiceErrorCard({
  kind,
  onClose,
  className,
}: {
  kind: VoiceErrorKind;
  onClose: () => void;
  className?: string;
}) {
  const size = getMeetingSettings().modelSize;
  const download = useModelDownloadState(size);
  const [sizeMb, setSizeMb] = useState<number | null>(null);
  // この小窓から取得を見守っている間と、終わったあと
  const [watching, setWatching] = useState(false);
  const [done, setDone] = useState(false);
  const watchingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // 取得を始める、または取得中のものに合流する（取得は 1 本だけ。小窓を閉じても続く）
  const watch = useCallback(() => {
    if (watchingRef.current) return;
    watchingRef.current = true;
    setWatching(true);
    setDone(false);
    void ensureTranscribeModel(size).then((ok) => {
      watchingRef.current = false;
      setWatching(false);
      setDone(ok);
    });
  }, [size]);

  useEffect(() => {
    if (kind !== "model-missing") return;
    let disposed = false;
    meetingApi
      .getModelStatus()
      .then((list) => {
        const bytes = list.find((m) => m.size === size)?.expectedBytes;
        if (!disposed && bytes) setSizeMb(bytesToMb(bytes));
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [kind, size]);

  // 取得中にもう一度出した小窓は、終わりまで見守る
  useEffect(() => {
    if (kind === "model-missing" && download.status === "downloading") watch();
  }, [kind, download.status, watch]);

  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => onCloseRef.current(), VOICE_MODEL_DONE_MS);
    return () => clearTimeout(id);
  }, [done]);

  const phase: VoiceModelPhase = done
    ? "done"
    : download.status === "downloading" || watching
      ? "downloading"
      : download.status === "failed"
        ? "failed"
        : "idle";

  return (
    <VoiceErrorCardView
      kind={kind}
      phase={phase}
      percent={downloadPercent(download)}
      sizeMb={sizeMb}
      onDownload={watch}
      onOpenSettings={() => openSettingsFor(kind)}
      onClose={onClose}
      className={className}
    />
  );
}
