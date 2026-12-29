// 声の記録を振り分けるダイアログ（状態・再生・ノートへの書き込みを持つ container）
// 見た目は VoiceRoutingDialogView。振り分けの中核は routing-service / apply-records / review-state

import { useCallback, useEffect, useRef, useState } from "react";
import { t, useLocaleSubscription } from "../../i18n";
import { toGenerationLanguage } from "../../lib/language";
import { localizeAiError } from "../../lib/ai-error";
import { getActiveProvider } from "../../lib/storage/registry";
import { readAppDataFileStrict } from "../../lib/storage/app-data-file";
import { readMediaIndex } from "../asset-browser/media-index";
import { ensureAiGate, mediaAiBlockReason, withoutAiExcludedMedia } from "../source-trust/ai-gate";
import { readTranscript } from "../meeting-recorder/api";
import { parseTranscriptSegments } from "../meeting-recorder/transcript-format";
import { CleanupMessageError } from "../meeting-recorder/cleanup-service";
import { collectAllSteps } from "../../blocks/step/view";
import { routeVoiceRecord, VoiceRoutingTooLargeError } from "./routing-service";
import { insertRecordsIntoSteps, recordingStartFromName } from "./apply-records";
import { logVoiceInput } from "../voice-writing/voice-input-log";
import { exclude, restore, setMemo, setStep, toInsertItems } from "./review-state";
import type { RoutedRecord, RoutingStep } from "./types";
import {
  VoiceRoutingDialogView,
  type VoiceRecordingOption,
  type VoiceRoutingRecovery,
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

/**
 * 素材の索引を読む。readMediaIndex は、保存先によっては読み取りの失敗も「無い」も null で返すので、
 * null のときだけ確かめ直す（読めないのに「音声の素材がまだありません」と言わないため）
 */
async function readRecordingIndex() {
  const index = await readMediaIndex();
  if (index) return index;
  const stored = await readAppDataFileStrict<unknown>("media-index", ".graphium-media-index.json");
  if (stored !== null) throw new Error("media index could not be read");
  return null;
}

export function VoiceRoutingDialog({ open, onClose, getEditor, noteId, onNotify }: VoiceRoutingDialogProps) {
  // 振り分けの言語（生成に未対応の UI 言語は en に寄せる。清書・要約と同じ取り方）
  const language = toGenerationLanguage(useLocaleSubscription());
  const [stage, setStage] = useState<VoiceRoutingStage>("pick");
  const [recordings, setRecordings] = useState<AudioRecording[] | null>(null);
  const [steps, setSteps] = useState<RoutingStep[]>([]);
  const [noTranscriptFileId, setNoTranscriptFileId] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [selected, setSelected] = useState<AudioRecording | null>(null);
  const [records, setRecords] = useState<RoutedRecord[]>([]);
  const [errorMessage, setErrorMessage] = useState("");
  const [recovery, setRecovery] = useState<VoiceRoutingRecovery>("retry");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioFileIdRef = useRef<string | null>(null);
  // 一覧の読み込みの世代。読み直し・閉じたあとに、古い読み込みの結果を反映しない
  const loadGenRef = useRef(0);

  const stopAudio = useCallback(() => {
    audioRef.current?.pause();
    setPlayingId(null);
  }, []);

  // 閉じる・アンマウントのときは、走っている振り分けと再生を止める
  const stopAll = useCallback(() => {
    loadGenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    audioRef.current?.pause();
  }, []);
  useEffect(() => stopAll, [stopAll]);

  const fail = useCallback((message: string, next: VoiceRoutingRecovery) => {
    setErrorMessage(message);
    setRecovery(next);
    setStage("error");
  }, []);

  // 録音の一覧（新しい順）を読む。開いたとき・読み直し・別の録音を選ぶ、のどれもここを通る。
  // 毎回 AI の参照設定を確かめ直す。「参照しない」の録音は選ばせず、確かめられないうちは 1 件も出さない
  const loadRecordings = useCallback(async () => {
    const gen = ++loadGenRef.current;
    setStage("pick");
    setRecordings(null);
    setNoTranscriptFileId(null);
    setSelected(null);
    setRecords([]);
    setPlayingId(null);
    audioFileIdRef.current = null;
    const [list, gateOk] = await Promise.all([
      readRecordingIndex().then(
        (index) => ({ index }),
        () => null,
      ),
      ensureAiGate().then(
        () => true,
        () => false,
      ),
    ]);
    if (gen !== loadGenRef.current) return;
    if (!gateOk) {
      fail(t("trust.loadFailed"), "reload");
      return;
    }
    if (!list) {
      fail(t("voiceRouting.listFailed"), "reload");
      return;
    }
    const audios = withoutAiExcludedMedia(list.index?.media ?? [])
      .filter((m) => m.type === "audio" && !m.archivedAt)
      .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0))
      .map((m) => ({ fileId: m.fileId, name: m.name, uploadedAt: m.uploadedAt, mimeType: m.mimeType }));
    setRecordings(audios);
  }, [fail]);

  // 開いたとき: ステップ（開いた時点のもの）と音声の素材を取る
  useEffect(() => {
    if (!open) {
      stopAll();
      // 次に開いた瞬間に、前の候補が見えないようにする
      setRecordings(null);
      return;
    }
    setSteps(collectAllSteps(getEditor()?.document ?? []).map((s) => ({ blockId: s.blockId, title: s.title })));
    void loadRecordings();
    // open の切り替わりだけで取り直す（getEditor は参照が変わっても意味が変わらない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const errorText = (e: unknown) =>
    e instanceof CleanupMessageError ? e.message : t("voiceRouting.failed", { reason: localizeAiError(e) });

  const route = useCallback(
    async (rec: AudioRecording) => {
      // 確かめている間に閉じた・別の録音を押したら、その先（AI への送信）へ進まない
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setNoTranscriptFileId(null);
      // 送る直前に確かめる（選んだあとに印が付くこともある）
      const blocked = await mediaAiBlockReason(rec.fileId);
      if (ac.signal.aborted) return;
      if (blocked) {
        setSelected(rec);
        // 印が付いた録音は何度やっても送れない。確かめられないだけなら、同じ録音で確かめ直す
        if (blocked === "excluded") fail(t("trust.materialBlocked"), "pickAnother");
        else fail(t("trust.loadFailed"), "retry");
        return;
      }
      let segments;
      try {
        segments = parseTranscriptSegments(await readTranscript(rec.fileId));
      } catch (e) {
        if (ac.signal.aborted) return;
        setSelected(rec);
        fail(errorText(e), "retry");
        return;
      }
      if (ac.signal.aborted) return;
      if (!segments || segments.length === 0) {
        // 「もう一度」から来たときも、案内の出る一覧に戻す
        setNoTranscriptFileId(rec.fileId);
        setStage("pick");
        return;
      }
      setSelected(rec);
      setProgress(null);
      setStage("routing");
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
        // 長すぎる録音は送り直しても同じなので、選び直してもらう
        fail(errorText(e), e instanceof VoiceRoutingTooLargeError ? "pickAnother" : "retry");
      } finally {
        if (abortRef.current === ac) abortRef.current = null;
      }
    },
    // errorText は t だけに依存する
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [steps, language, fail],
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
        const rec = recordings?.find((r) => r.fileId === fileId);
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
      errorRecovery={recovery}
      onReload={() => void loadRecordings()}
      onPickAnother={() => void loadRecordings()}
      onRetry={() => selected && void route(selected)}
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
