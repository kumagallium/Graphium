// 録音中の表示を左ナビに組み込む形。画面に浮かせないので、チャットの入力欄などに被らない。
// - MeetingRecorderInline: 左ナビを開いているとき。ロゴの行でロゴと入れ替わる（高さは増えない）
// - MeetingRecorderSidebar: ストアにつないだもの。録音していなければ何も描かない
// - MeetingRecorderRail: 左ナビを畳んでいるとき。細いレールに縦に並べる

import { Square, TriangleAlert } from "lucide-react";
import { useT } from "../../i18n";
import { canCaptureSystem } from "./capture-system";
import { formatElapsed, formatElapsedShort } from "./format-elapsed";
import type { MeetingStorageState } from "./types";
import { useMeetingRecorder } from "./use-meeting-recorder";
import { ownGet } from "../../lib/own-table";

export type MeetingRecorderViewProps = {
  elapsedMs: number;
  level: { system: number; mic: number };
  stopping?: boolean;
  /** 録音中に起きたエラーの 1 行注意 */
  warning?: string | null;
  /** 保存先の空き不足・書き込みの失敗 */
  storage?: MeetingStorageState;
  /** 文字起こし中の発言数（null = 文字起こししていない） */
  transcribeCount?: number | null;
  /** 始まった直後だけ出す「ここで止められます」 */
  startHint?: boolean;
  /** 始まった直後の知らせの文言（既定は音声ノートの「ここで止められます」） */
  startHintText?: string;
  /** 見出しの文言（既定は「録音中」。声で書くは別の言葉を渡す） */
  title?: string;
  /** 見出しの tooltip に添える一言（指定すると文字起こしの発言数より優先） */
  usage?: string;
  /** レベルの棒（既定は相手と自分の 2 本。"mic" なら自分の 1 本） */
  tracks?: "both" | "mic";
  /** 止めるボタンの文言（既定は「止める」） */
  stopLabel?: string;
  /** 止めるボタンの tooltip（既定は録音を止めて保存する説明） */
  stopTooltip?: string;
  onStop: () => void;
};

/** 縦の細いレベル。どちらがどちらかはホバーで出す */
function LevelBar({ label, level }: { label: string; level: number }) {
  // RMS は小さい値に偏るので見た目だけ平方根で持ち上げる
  const pct = Math.round(Math.min(1, Math.max(0, Math.sqrt(level))) * 100);
  return (
    <span
      className="flex h-3.5 w-1 items-end overflow-hidden rounded-full bg-sidebar-foreground/15"
      role="meter"
      aria-label={label}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span className="block w-full rounded-full bg-primary transition-[height] duration-300" style={{ height: `${pct}%` }} />
    </span>
  );
}

function Levels({ level, tracks = "both" }: { level: MeetingRecorderViewProps["level"]; tracks?: "both" | "mic" }) {
  const t = useT();
  if (tracks === "mic") {
    return (
      <span className="flex shrink-0 items-center gap-0.5" data-tooltip={t("meeting.trackSelf")}>
        <LevelBar label={t("meeting.trackSelf")} level={level.mic} />
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-0.5" data-tooltip={`${t("meeting.trackOther")} / ${t("meeting.trackSelf")}`}>
      <LevelBar label={t("meeting.trackOther")} level={level.system} />
      <LevelBar label={t("meeting.trackSelf")} level={level.mic} />
    </span>
  );
}

/** レベルの代わりに出す注意。音を失うおそれのあるもの（保存できない → 空き不足）を先に */
function useWarningText(storage: MeetingStorageState, warning: string | null): string | null {
  const t = useT();
  if (storage === "failing") return t("meeting.storageFailing");
  if (storage === "low") return t("meeting.storageLow");
  return warning ? t("meeting.trackWarning", { message: warning }) : null;
}

function Warning({ text }: { text: string }) {
  return (
    <span role="img" aria-label={text} data-tooltip={text} className="shrink-0 text-amber-600 dark:text-amber-400">
      <TriangleAlert size={13} />
    </span>
  );
}

/** 録音が始まった直後の知らせ。操作の邪魔をしないようにクリックは通す */
function StartHint({ className, text }: { className: string; text?: string }) {
  const t = useT();
  return (
    <span role="status" className={`pointer-events-none absolute z-50 whitespace-nowrap rounded-lg bg-foreground px-3 py-1.5 text-xs text-background shadow-lg ${className}`}>
      {text ?? t("meeting.startedHint")}
    </span>
  );
}

const dotClass = "h-2 w-2 shrink-0 animate-pulse rounded-full bg-red-500";

export function MeetingRecorderInline({
  elapsedMs, level, stopping = false, warning = null, storage = "ok", transcribeCount = null, startHint = false, startHintText, title, usage, tracks = "both", stopLabel, stopTooltip, onStop,
}: MeetingRecorderViewProps) {
  const t = useT();
  const warningText = useWarningText(storage, warning);
  const titleText = title ?? t("meeting.recording");
  const usageText = usage ?? (transcribeCount !== null ? t("meeting.transcribing", { count: String(transcribeCount) }) : undefined);
  return (
    <div className="relative -ml-2 flex h-8 min-w-0 items-center gap-2 rounded-lg bg-[var(--rose-soft)] pl-2 pr-1 text-xs" data-testid="meeting-recorder-inline">
      <span
        className="flex shrink-0 items-center gap-1.5 font-semibold text-foreground"
        aria-label={`${titleText} ${formatElapsed(elapsedMs)}`}
        data-tooltip={titleText}
        data-tooltip-usage={usageText}
      >
        <span className={dotClass} aria-hidden />
        <span className="tabular-nums">{formatElapsedShort(elapsedMs)}</span>
      </span>
      {warningText ? <Warning text={warningText} /> : <Levels level={level} tracks={tracks} />}
      <button
        onClick={onStop}
        disabled={stopping}
        data-tooltip={stopTooltip ?? t("meeting.stopTooltip")}
        className="flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-destructive px-1.5 font-medium text-destructive-foreground hover:opacity-90 disabled:opacity-50 transition-opacity"
      >
        {/* 1 時間を過ぎると時刻が長くなり、右のアイコンに触れる。言葉のほうを残す */}
        {elapsedMs < 3_600_000 && <Square size={10} />}
        {stopLabel ?? t("meeting.stop")}
      </button>
      {startHint && <StartHint className="left-0 top-full mt-1.5" text={startHintText} />}
    </div>
  );
}

export function MeetingRecorderRail({
  elapsedMs, level, stopping = false, warning = null, storage = "ok", transcribeCount = null, startHint = false, startHintText, title, usage, tracks = "both", stopLabel, stopTooltip, onStop,
}: MeetingRecorderViewProps) {
  const t = useT();
  const warningText = useWarningText(storage, warning);
  const titleText = title ?? t("meeting.recording");
  const usageText = usage ?? (transcribeCount !== null ? t("meeting.transcribing", { count: String(transcribeCount) }) : undefined);
  return (
    <div className="relative mt-3 flex flex-col items-center gap-2" data-testid="meeting-recorder-rail">
      <span
        className="flex h-4 w-6 items-center justify-center"
        aria-label={`${titleText} ${formatElapsed(elapsedMs)}`}
        data-tooltip={`${titleText} ${formatElapsed(elapsedMs)}`}
        data-tooltip-usage={usageText}
      >
        <span className={dotClass} aria-hidden />
      </span>
      {warningText ? <Warning text={warningText} /> : <Levels level={level} tracks={tracks} />}
      <button
        onClick={onStop}
        disabled={stopping}
        aria-label={stopLabel ?? t("meeting.stop")}
        data-tooltip={stopTooltip ?? t("meeting.stopTooltip")}
        className="flex h-6 w-6 items-center justify-center rounded-md bg-destructive text-destructive-foreground hover:opacity-90 disabled:opacity-50 transition-opacity"
      >
        <Square size={10} />
      </button>
      {startHint && <StartHint className="left-full bottom-0 ml-2" text={startHintText} />}
    </div>
  );
}

/** 「ここで止められます」を出しておく時間 */
const START_HINT_MS = 6_000;

/** 録音ストアにつないだ表示。録音していなければ何も描かない */
export function MeetingRecorderSidebar({ variant }: { variant: "inline" | "rail" }) {
  const t = useT();
  const rec = useMeetingRecorder();
  if (rec.phase !== "recording" && rec.phase !== "stopping") return null;
  const liveJob = rec.liveJobId ? ownGet(rec.transcribes, rec.liveJobId)! : undefined;
  const View = variant === "inline" ? MeetingRecorderInline : MeetingRecorderRail;
  return (
    <View
      elapsedMs={rec.elapsedMs}
      level={rec.level}
      stopping={rec.phase === "stopping"}
      storage={rec.storage}
      tracks={canCaptureSystem() ? "both" : "mic"}
      warning={rec.error?.context === "recording" ? (rec.error.message ?? t("meeting.failed")) : null}
      transcribeCount={liveJob?.status === "running" ? liveJob.segmentCount : null}
      startHint={rec.phase === "recording" && rec.elapsedMs < START_HINT_MS}
      onStop={() => void rec.stop()}
    />
  );
}
