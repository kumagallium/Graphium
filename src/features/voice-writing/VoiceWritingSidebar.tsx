// 声で書いている間の左ナビの表示。音声ノートの録音中と同じ部品（MeetingRecorderInline / Rail）を、
// 同じ場所（ロゴの行・畳んだときのレール）に出す。見た目を揃えるため、新しい部品は作らない。

import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { MeetingRecorderInline, MeetingRecorderRail } from "../meeting-recorder/MeetingRecorderSidebar";
import { useMeetingRecorder } from "../meeting-recorder/use-meeting-recorder";
import { stopVoiceWriting } from "./controller";
import { isVoiceWritingActive, useVoiceWriting } from "./store";

/** 「次へ・取り消し・終わり」の知らせを出しておく時間 */
const START_HINT_MS = 6_000;

/** 始めた時刻からの経過ミリ秒。1 秒ごとに更新する（使っていなければ 0） */
function useElapsed(startedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);
  return startedAt === null ? 0 : Math.max(0, now - startedAt);
}

/** 声で書く状態につないだ表示。使っていなければ（音声ノートの録音中も）何も描かない */
export function VoiceWritingSidebar({ variant }: { variant: "inline" | "rail" }) {
  const t = useT();
  const voice = useVoiceWriting();
  const meeting = useMeetingRecorder();
  const elapsedMs = useElapsed(voice.startedAt);
  // 両方が同時に動くことはない作りだが、録音を優先する
  if (meeting.phase === "recording" || meeting.phase === "stopping") return null;
  if (!isVoiceWritingActive(voice)) return null;
  const View = variant === "inline" ? MeetingRecorderInline : MeetingRecorderRail;
  return (
    <View
      elapsedMs={elapsedMs}
      level={{ system: 0, mic: voice.level }}
      tracks="mic"
      title={t("voiceWriting.sidebarTitle")}
      usage={voice.phase === "transcribing" ? t("voiceWriting.transcribing") : undefined}
      stopLabel={t("voiceWriting.sidebarStop")}
      stopTooltip={t("voiceWriting.sidebarStopTooltip")}
      startHint={elapsedMs < START_HINT_MS}
      startHintText={t("voiceWriting.startHint")}
      onStop={() => stopVoiceWriting()}
    />
  );
}
