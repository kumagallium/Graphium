// 声で書いている間、右下の道具のすぐ上に出しておく案内。
// 聞いているか・声が届いているかと、声でできる操作（次へ・取り消し・終わり）を、終えるまで消さない。
// ヘッダーや左ナビに置くと、iPad でキーボードが出て画面がずれたときや、左ナビを畳んだときに見えなくなる

import { useT } from "../../i18n";
import { stopVoiceWriting } from "./controller";
import { isVoiceWritingActive, useVoiceWriting, type VoiceWritingPhase } from "./store";

export function VoiceWritingStatusView({
  phase,
  unheard,
  onStop,
}: {
  phase: VoiceWritingPhase;
  /** 声が届いていない（静かなまま・聞き取れなかった） */
  unheard: boolean;
  onStop: () => void;
}) {
  const t = useT();
  const state = phase === "transcribing" ? t("voiceWriting.transcribing") : unheard ? t("voiceWriting.unheard") : t("voiceWriting.listening");
  const warn = unheard && phase === "listening";
  return (
    <div
      className="flex w-max max-w-[min(26rem,calc(100vw-24px))] items-center gap-3 rounded-xl border border-border bg-popover py-2 pl-3 pr-2 text-xs text-foreground shadow-md"
      data-test="voiceWritingStatus"
    >
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${warn ? "bg-amber-500" : "animate-pulse bg-red-500"}`} />
      <span className="min-w-0">
        <span role="status" className="block font-medium">{state}</span>
        <span className="block text-muted-foreground">{t("voiceWriting.startHint")}</span>
      </span>
      <button
        type="button"
        // 押してもカーソルの場所を動かさない
        onMouseDown={(e) => e.preventDefault()}
        onClick={onStop}
        className="min-h-9 shrink-0 whitespace-nowrap rounded-md border border-border px-2.5 font-medium hover:bg-muted"
        data-test="voiceWritingStatusStop"
      >
        {t("voiceWriting.sidebarStop")}
      </button>
    </div>
  );
}

/** ストアにつないだ案内。声で書いていなければ何も描かない */
export function VoiceWritingStatus() {
  const voice = useVoiceWriting();
  if (!isVoiceWritingActive(voice)) return null;
  return <VoiceWritingStatusView phase={voice.phase} unheard={voice.unheard} onStop={() => stopVoiceWriting()} />;
}
