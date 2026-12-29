// 声の記録を振り分けるダイアログ（状態・再生・ノートへの書き込みを持つ container）
// 見た目は VoiceRoutingDialogView。振り分けの中核は routing-service / apply-records / review-state

import { useCallback, useEffect, useRef, useState } from "react";
import { t, useLocaleSubscription } from "../../i18n";
import { toGenerationLanguage } from "../../lib/language";
import { localizeAiError } from "../../lib/ai-error";
import { getActiveProvider } from "../../lib/storage/registry";
import { readMediaIndex } from "../asset-browser/media-index";
import { ensureAiGate, mediaAiBlockReason, withoutAiExcludedMedia } from "../source-trust/ai-gate";
import { readTranscript } from "../meeting-recorder/api";
import { parseTranscriptSegments } from "../meeting-recorder/transcript-format";
import { CleanupMessageError } from "../meeting-recorder/cleanup-service";
import { collectAllSteps } from "../../blocks/step/view";
import { RecordingTooLongError, routeVoiceRecord } from "./routing-service";
import { insertRecordsIntoSteps, recordingStartFromName } from "./apply-records";
import { logVoiceInput } from "../voice-writing/voice-input-log";
import { exclude, restore, setMemo, setStep, toInsertItems } from "./review-state";
import type { RoutedRecord, RoutingStep } from "./types";
import {
  VoiceRoutingDialogView,
  type VoiceRecordingOption,
  type VoiceRoutingStage,
} from "./VoiceRoutingDialogView";

export type VoiceRoutingDialogProps = {
  open: boolean;
  onClose: () => void;
  getEditor: () => any;
  /** 開いているノートの id（入れた段落を編集履歴に残すのに使う。無ければ残さない） */
  noteId?: string | null;
  /** 入れた結果などを知らせる（呼び出し側のトーストに流す） */
  onNotify?: (message: string) => void;
};

type AudioRecording = VoiceRecordingOption & { mimeType: string };

export function VoiceRoutingDialog({ open, onClose, getEditor, noteId, onNotify }: VoiceRoutingDialogProps) {
  // 振り分けの言語（生成に未対応の UI 言語は en に寄せる。清書・要約と同じ取り方）
  const language = toGenerationLanguage(useLocaleSubscription());
  const [stage, setStage] = useState<VoiceRoutingStage>("pick");
  const [recordings, setRecordings] = useState<AudioRecording[]>([]);
  const [steps, setSteps] = useState<RoutingStep[]>([]);
  const [noTranscriptFileId, setNoTranscriptFileId] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [selected, setSelected] = useState<AudioRecording | null>(null);
  const [records, setRecords] = useState<RoutedRecord[]>([]);
  const [errorMessage, setErrorMessage] = useState("");
  const [tooLong, setTooLong] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioFileIdRef = useRef<string | null>(null);

  const stopAudio = useCallback(() => {
    audioRef.current?.pause();
    setPlayingId(null);
  }, []);

  // 閉じる・アンマウントのときは、走っている振り分けと再生を止める
  const stopAll = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    audioRef.current?.pause();
  }, []);
  useEffect(() => stopAll, [stopAll]);

  // 開いたとき: ステップ（開いた時点のもの）と音声の素材（新しい順）を取る
  useEffect(() => {
    if (!open) {
      stopAll();
      return;
    }
    let cancelled = false;
    setStage("pick");
    setNoTranscriptFileId(null);
    setSelected(null);
    setRecords([]);
    setTooLong(false);
    setPlayingId(null);
    audioFileIdRef.current = null;
    setSteps(collectAllSteps(getEditor()?.document ?? []).map((s) => ({ blockId: s.blockId, title: s.title })));
    // 「参照しない」の録音は選ばせない。印を確かめられないうちは 1 件も出さない
    void Promise.all([readMediaIndex(), ensureAiGate().then(() => true, () => false)]).then(([index, gateOk]) => {
      if (cancelled) return;
      if (!gateOk) {
        setErrorMessage(t("trust.loadFailed"));
        setStage("error");
        return;
      }
      const audios = withoutAiExcludedMedia(index?.media ?? [])
        .filter((m) => m.type === "audio" && !m.archivedAt)
        .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0))
        .map((m) => ({ fileId: m.fileId, name: m.name, uploadedAt: m.uploadedAt, mimeType: m.mimeType }));
      setRecordings(audios);
    });
    return () => {
      cancelled = true;
    };
    // open の切り替わりだけで取り直す（getEditor は参照が変わっても意味が変わらない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const errorText = (e: unknown) =>
    e instanceof CleanupMessageError ? e.message : t("voiceRouting.failed", { reason: localizeAiError(e) });

  const route = useCallback(
    async (rec: AudioRecording) => {
      setNoTranscriptFileId(null);
      setTooLong(false);
      // 送る直前に確かめる（選んだあとに印が付くこともある）
      const blocked = await mediaAiBlockReason(rec.fileId);
      if (blocked) {
        setErrorMessage(t(blocked === "excluded" ? "trust.materialBlocked" : "trust.loadFailed"));
        setSelected(rec);
        setStage("error");
        return;
      }
      let segments;
      try {
        segments = parseTranscriptSegments(await readTranscript(rec.fileId));
      } catch (e) {
        setErrorMessage(errorText(e));
        setSelected(rec);
        setStage("error");
        return;
      }
      if (!segments || segments.length === 0) {
        setNoTranscriptFileId(rec.fileId);
        return;
      }
      setSelected(rec);
      setProgress(null);
      setStage("routing");
      const ac = new AbortController();
      abortRef.current = ac;
      try {
        const out = await routeVoiceRecord({
          steps,
          segments,
          language,
          signal: ac.signal,
          onProgress: (done, total) => setProgress({ done, total }),
        });
        if (ac.signal.aborted) return;
        setRecords(out.records);
        setStage("review");
      } catch (e) {
        if (ac.signal.aborted) return;
        setErrorMessage(errorText(e));
        setTooLong(e instanceof RecordingTooLongError);
        setStage("error");
      } finally {
        if (abortRef.current === ac) abortRef.current = null;
      }
    },
    // errorText は t だけに依存する
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [steps, language],
  );

  // 「やめる」: 振り分け中なら止めて選び直しへ、確かめる画面なら閉じる
  const cancelRouting = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStage("pick");
  }, []);

  const close = useCallback(() => {
    stopAll();
    setPlayingId(null);
    onClose();
  }, [stopAll, onClose]);

  // 再生: 選んだ録音の blob URL を隠した audio に載せ、その発話の位置から鳴らす。同じ行をもう一度で止める
  const play = useCallback(
    async (record: RoutedRecord) => {
      if (!selected) return;
      if (playingId === record.utteranceId) {
        stopAudio();
        return;
      }
      let audio = audioRef.current;
      if (!audio) return;
      try {
        if (audioFileIdRef.current !== selected.fileId) {
          const url = await getActiveProvider().getMediaBlobUrl(selected.fileId, selected.mimeType);
          audio.src = url;
          audioFileIdRef.current = selected.fileId;
        }
        audio = audioRef.current;
        if (!audio) return;
        const seek = () => {
          audio!.currentTime = record.startMs / 1000;
          void audio!.play().catch(() => setPlayingId(null));
        };
        if (audio.readyState === 0) audio.addEventListener("loadedmetadata", seek, { once: true });
        else seek();
        setPlayingId(record.utteranceId);
      } catch {
        setPlayingId(null);
      }
    },
    [selected, playingId, stopAudio],
  );

  const apply = useCallback(() => {
    const editor = getEditor();
    const items = toInsertItems(records, steps);
    // 入れる直前に editor から探す。消えたステップは missing に数えられる
    const { inserted, missing, insertedBlocks } = insertRecordsIntoSteps(editor, items);
    // 入れた段落を編集履歴の素に溜める（本文には時刻を付けない）。開始時刻が分かるときだけ spokenAt を持つ
    if (noteId) {
      const start = selected ? recordingStartFromName(selected.name) : null;
      for (const b of insertedBlocks) {
        const tidied = items.find((it) => it.startMs === b.startMs)?.tidied ?? false;
        logVoiceInput(noteId, {
          ...(tidied ? { tidiedByAi: true as const } : {}),
          blockId: b.id,
          via: "recording",
          ...(selected ? { sourceFileId: selected.fileId } : {}),
          ...(start && b.startMs !== undefined ? { spokenAt: new Date(start.getTime() + b.startMs).toISOString() } : {}),
          ...(b.startMs !== undefined ? { offsetMs: b.startMs } : {}),
        });
      }
    }
    let message = t("voiceRouting.applied", { n: String(inserted) });
    if (missing > 0) message += t("voiceRouting.appliedMissing", { m: String(missing) });
    onNotify?.(message);
    close();
  }, [getEditor, noteId, records, steps, selected, onNotify, close]);

  const view = open ? (
    <VoiceRoutingDialogView
      stage={stage}
      onClose={close}
      recordings={recordings}
      noTranscriptFileId={noTranscriptFileId}
      onPick={(fileId) => {
        const rec = recordings.find((r) => r.fileId === fileId);
        if (rec) void route(rec);
      }}
      progress={progress}
      onCancel={cancelRouting}
      recordingName={selected?.name}
      recordingStart={selected ? recordingStartFromName(selected.name) : null}
      records={records}
      steps={steps}
      playingId={playingId}
      onPlay={(r) => void play(r)}
      onMemoChange={(id, memo) => setRecords((rs) => setMemo(rs, id, memo))}
      onStepChange={(id, step) => setRecords((rs) => setStep(rs, id, step))}
      onExclude={(id) => setRecords((rs) => exclude(rs, id))}
      onRestore={(id) => setRecords((rs) => restore(rs, id))}
      onApply={apply}
      errorMessage={errorMessage}
      onRetry={() => selected && void route(selected)}
      // 録音を選ぶ段に戻るだけ（録音の素材は消さない）
      onPickAnother={tooLong ? () => setStage("pick") : undefined}
    />
  ) : null;

  // Esc で閉じる（振り分け中は「やめる」と同じ）。確かめている間は閉じない
  // （直した文や付け先が、入力中の Esc 1 回で消えないように。閉じるのは「やめる」と × だけ）
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (stage === "routing") cancelRouting();
      else if (stage !== "review") close();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, stage, close, cancelRouting]);

  return (
    <>
      {/* 再生用（見えない） */}
      <audio
        ref={audioRef}
        className="hidden"
        onEnded={() => setPlayingId(null)}
        onPause={() => setPlayingId(null)}
      />
      {view}
    </>
  );
}
