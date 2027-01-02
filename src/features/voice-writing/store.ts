// 声で書く: 画面のどこからでも読める状態（ノートのヘッダーのボタン・左ナビの表示が読む）。
// 聞き取りの繰り返しは controller.ts が持ち、ここへ書き込む。

import { useSyncExternalStore } from "react";

/** idle = 使っていない / listening = 聞いている / transcribing = 聞いた分を文字にしている */
export type VoiceWritingPhase = "idle" | "listening" | "transcribing";

/** 続けられずに終わった理由 */
export type VoiceWritingError = "model-missing" | "no-device" | "mic-denied" | "busy" | "failed";

export type VoiceWritingState = {
  phase: VoiceWritingPhase;
  /** マイクの音量（RMS 0..1）。聞いていないときは 0 */
  level: number;
  /** 始めた時刻（Date.now()）。使っていなければ null */
  startedAt: number | null;
  /** 書いているノート */
  noteId: string | null;
  /** 直前に終わった理由（次に始めるか、閉じるまで残す） */
  error: VoiceWritingError | null;
  /** 終わった時刻。同じ理由が続けて起きても、もう一度出すための合図 */
  errorAt: number | null;
  /** 数秒だけ出す案内（書き終えた記録は声では変えない、など）。noticeAt は出した時刻で、同じ案内を続けて出す合図 */
  notice: VoiceWritingNotice | null;
  noticeAt: number | null;
  /** 声が届いていない（静かなまま録り直した・聞き取れる言葉が無かった）。声を拾ったら戻す */
  unheard: boolean;
};

/** 終わりではなく、続けながら出す案内 */
export type VoiceWritingNotice =
  | "existing"
  /** AI に渡した（答えを待っている） */
  | "asking"
  /** 前の頼みごとの答えを待っているので、今の言葉は文として残した */
  | "askBusy"
  /** AI が答えられなかった */
  | "askFailed"
  /** AI が答えた（変更の提案は無い） */
  | "answered"
  /** AI が変更を提案した（「入れて」「やめて」で返事できる） */
  | "proposal"
  | "applied"
  | "applyFailed"
  | "declined"
  /** AI に渡せなかったので、今の言葉は文として残した */
  | "askKept"
  /** AI に渡した言葉は「取り消し」では戻らない */
  | "askNotUndone"
  /** 「採用して」と言われたが、返事を待っている提案が無い（時間切れなど）。文として残した */
  | "replyNoProposal"
  /** AI が頼みごとと見分けてチャットへ渡した（記録のつもりなら「取り消し」でノートに戻せる） */
  | "askingJudged"
  /** AI が頼みごとと見分けてチャットへ渡した文を、「取り消し」でノートに書き戻した（渡した分は戻らない） */
  | "askRestored"
  /** 入れた提案を戻せなかった（入れたあとに本文が変わった） */
  | "undoFailed";

const initial: VoiceWritingState = { phase: "idle", level: 0, startedAt: null, noteId: null, error: null, errorAt: null, notice: null, noticeAt: null, unheard: false };

let state: VoiceWritingState = initial;
const listeners = new Set<() => void>();

export function getVoiceWritingState(): VoiceWritingState {
  return state;
}

/** controller.ts だけが呼ぶ */
export function setVoiceWritingState(patch: Partial<VoiceWritingState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

/** テスト用 */
export function resetVoiceWritingState(): void {
  state = initial;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useVoiceWriting(): VoiceWritingState {
  return useSyncExternalStore(subscribe, getVoiceWritingState, getVoiceWritingState);
}

export function isVoiceWritingActive(s: VoiceWritingState = state): boolean {
  return s.phase !== "idle";
}
