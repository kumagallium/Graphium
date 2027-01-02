// 音量の列から自動停止を決める小さな状態機械（純関数）
//
// 「話している」の線は、まわりの静けさに合わせて動かす（会議の録音の無音の判定と同じ考え方）。
// 線を固定（SPEECH_LEVEL）にしていたころは、机に置いた iPad のように声が小さく届く端末で、話しても
// ずっと「静か」と見なされ、8 秒ごとに捨てて録り直すだけになっていた

/** これ以上なら、まわりの音に関わらず必ず話していると見なす RMS */
export const SPEECH_LEVEL = 0.02;
/** これ未満は、どんなに静かな部屋でも話していると見なさない（文字起こしの無音の線 SILENCE_RMS と同じ） */
export const MIN_SPEECH_LEVEL = 0.004;
/** まわりの音の何倍なら話していると見なすか（+12 dB。文字起こしの SILENCE_RATIO と同じ） */
export const FLOOR_RATIO = 4;
/** 話し始めたあとは、いちばん大きかった声のこの割合より小さければ静かと見なす（大きな声のあとの息や物音で延びないように） */
export const PEAK_RATIO = 0.15;
/** 小さい声は、これだけ続いて（合計）初めて話していると見なす。一瞬の物音で文字起こしを始めない */
export const QUIET_SPEECH_MS = 300;
/** まわりの音の見積もりを上げる速さ（1 秒あたりの倍率）。下がるときはすぐ下げる */
const FLOOR_RISE_PER_SEC = 1.15;
/** これ未満は、まだ音が来ていない（マイクを開いた直後の 0）。まわりの静けさとして覚えない */
const NO_SIGNAL_LEVEL = 0.0002;
/** 話したあと、これだけ静かなら止める */
export const SILENCE_MS = 1500;
/** 最初からずっと静かなら、これで止める */
export const NO_SPEECH_MS = 8000;

export type AutoStopDecision = "continue" | "stop-after-speech" | "stop-no-speech";

export interface AutoStopSample {
  level: number;
  atMs: number;
}

export interface AutoStopState {
  startMs: number | null;
  speechSeen: boolean;
  lastSpeechMs: number;
  /** 直前の標本の時刻 */
  lastMs: number | null;
  /** まわりの音の見積もり（まだ分からなければ null） */
  floor: number | null;
  /** この回でいちばん大きかった音 */
  peak: number;
  /** 小さい声が続いている時間（静かになると戻る） */
  quietMs: number;
}

export const initialAutoStopState: AutoStopState = {
  startMs: null,
  speechSeen: false,
  lastSpeechMs: 0,
  lastMs: null,
  floor: null,
  peak: 0,
  quietMs: 0,
};

/** 続けて次を聞くときの初めの状態。まわりの音の見積もりだけ引き継ぐ */
export function nextAutoStopState(prev: AutoStopState): AutoStopState {
  return { ...initialAutoStopState, floor: prev.floor };
}

export function stepAutoStop(
  state: AutoStopState,
  sample: AutoStopSample,
): { state: AutoStopState; decision: AutoStopDecision } {
  const { level, atMs } = sample;
  const startMs = state.startMs ?? atMs;
  // 知らせの間隔（約 100 ms）。裏から戻った直後などの長い空きは、1 回ぶんとして数える
  const dt = Math.min(200, Math.max(0, atMs - (state.lastMs ?? atMs)));
  const risen = state.floor === null ? null : state.floor * FLOOR_RISE_PER_SEC ** (dt / 1000);
  const floor = level < NO_SIGNAL_LEVEL ? risen : Math.min(level, risen ?? level);
  const threshold = Math.min(
    SPEECH_LEVEL,
    Math.max(MIN_SPEECH_LEVEL, (floor ?? 0) * FLOOR_RATIO, state.speechSeen ? state.peak * PEAK_RATIO : 0),
  );
  const loud = level >= threshold;
  let { speechSeen, lastSpeechMs } = state;
  // 声は音節の間で途切れるので、静かな標本では 0 に戻さず、同じだけ減らす
  const quietMs = loud ? state.quietMs + dt : Math.max(0, state.quietMs - dt);
  if (loud && (speechSeen || level >= SPEECH_LEVEL || quietMs >= QUIET_SPEECH_MS)) {
    speechSeen = true;
    lastSpeechMs = atMs;
  }
  const next: AutoStopState = {
    startMs,
    speechSeen,
    lastSpeechMs,
    lastMs: atMs,
    floor,
    peak: loud ? Math.max(state.peak, level) : state.peak,
    quietMs,
  };
  if (speechSeen) {
    return { state: next, decision: atMs - lastSpeechMs >= SILENCE_MS ? "stop-after-speech" : "continue" };
  }
  return { state: next, decision: atMs - startMs >= NO_SPEECH_MS ? "stop-no-speech" : "continue" };
}
