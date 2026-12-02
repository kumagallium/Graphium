// 声で書く: 聞き取りの繰り返し。聞く → 文字にする → ノートへ反映 → すぐ次を聞く、を終えるまで続ける。
// 状態は store.ts へ書き込む。画面は store を読むだけ。
// 「世代」は session オブジェクトの同一性で持つ（stop / 終了で current を差し替え、遅れて届いた結果を捨てる）。

import { collectAllSteps } from "../../blocks/step/view";
import { loadSettings } from "../settings/store";
import {
  cancelVoiceInput,
  onVoiceError,
  onVoiceLevel,
  onVoiceLimit,
  startVoiceInput,
  stopVoiceInput,
} from "../voice-input/api";
import { initialAutoStopState, stepAutoStop, type AutoStopState } from "../voice-input/auto-stop";
import { cleanVoiceText } from "../voice-input/clean-text";
import { buildVoiceHint, currentVoiceHintTerms, VOICE_HINT_MAX_CHARS } from "../voice-input/hint-terms";
import { parseVoiceUtterance } from "./commands";
import { moveToStep, undoWrite, writeAtCursor, type VoiceWrite } from "./editor-ops";
import { setVoiceWritingState, type VoiceWritingError } from "./store";

type Session = {
  getEditor: () => any;
  /** マイクが録っている最中か（イベントの二重処理を防ぐ） */
  recording: boolean;
  autoStop: AutoStopState;
  /** 書いたものの山（取り消しは 1 つずつ） */
  undoStack: VoiceWrite[];
  unlistens: Array<() => void>;
  disposed: boolean;
};

let current: Session | null = null;

/** ステップの題に使う、ヒント先頭の最大長 */
const STEP_HINT_MAX = 60;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** ステップの題を先頭に、あとは use-voice-input と同じ作り（全体は VOICE_HINT_MAX_CHARS 以内） */
export function buildWritingHint(stepTitles: string[], terms: readonly string[], userVocabulary: string): string {
  let head = "";
  for (const t of stepTitles) {
    const title = t.replace(/\s+/g, " ").trim();
    if (!title) continue;
    const next = head ? `${head} ${title}` : title;
    if (next.length > STEP_HINT_MAX) break;
    head = next;
  }
  const rest = (n: number) => buildVoiceHint(terms.slice(0, n), userVocabulary);
  // 全体が上限に収まるまで英字の語を減らす
  let n = terms.length;
  while (n > 0 && head.length + 1 + rest(n).length > VOICE_HINT_MAX_CHARS) n -= 1;
  const tail = rest(n);
  const total = [head, tail].filter(Boolean).join(" ");
  // 設定の用語だけで溢れるときは題を諦める（Rust は末尾側を残すので用語を守る）
  return total.length > VOICE_HINT_MAX_CHARS ? tail : total;
}

function end(s: Session, error: VoiceWritingError | null): void {
  if (current !== s) return;
  current = null;
  s.disposed = true;
  s.unlistens.forEach((fn) => fn());
  s.unlistens = [];
  if (s.recording) {
    s.recording = false;
    void cancelVoiceInput().catch(() => {});
  }
  setVoiceWritingState({ phase: "idle", level: 0, startedAt: null, error });
}

async function listen(s: Session): Promise<void> {
  if (current !== s) return;
  s.autoStop = initialAutoStopState;
  s.recording = true;
  setVoiceWritingState({ phase: "listening", level: 0 });
  try {
    await startVoiceInput();
  } catch (e) {
    s.recording = false;
    const msg = errText(e);
    end(s, msg.includes("busy") ? "busy" : msg.includes("no-input-device") ? "no-device" : "failed");
    return;
  }
  // 開始を待つ間に stop / 終了されていたら、始まった録音を捨てる
  if (current !== s) void cancelVoiceInput().catch(() => {});
}

/** 聞いた分を文字にして反映し、続けて次を聞く */
async function transcribeAndContinue(s: Session): Promise<void> {
  if (current !== s || !s.recording) return;
  s.recording = false;
  setVoiceWritingState({ phase: "transcribing", level: 0 });
  const editor = s.getEditor();
  if (!editor) {
    // ノートが閉じた: 録っていた分は捨てる
    void cancelVoiceInput().catch(() => {});
    end(s, null);
    return;
  }
  const settings = loadSettings();
  let titles: string[] = [];
  try {
    titles = collectAllSteps(editor.document ?? []).map((x) => x.title);
  } catch {
    // 題が取れなくてもヒントなしで続ける
  }
  let raw: string;
  try {
    const result = await stopVoiceInput({
      language: settings.meetingLanguage,
      modelSize: settings.meetingModelSize,
      vocabulary:
        buildWritingHint(titles, currentVoiceHintTerms(), settings.meetingVocabulary ?? "") || undefined,
    });
    raw = result.text ?? "";
  } catch (e) {
    end(s, errText(e).includes("model-missing") ? "model-missing" : "failed");
    return;
  }
  if (current !== s) return; // stop のあとに届いた結果は書かない

  const text = cleanVoiceText(raw);
  const ed = s.getEditor();
  if (!ed) {
    end(s, null);
    return;
  }
  if (text) {
    const action = parseVoiceUtterance(text, collectAllSteps(ed.document ?? []));
    switch (action.kind) {
      case "end":
        end(s, null);
        return;
      case "undo": {
        const w = s.undoStack.pop();
        if (w) undoWrite(ed, w);
        break;
      }
      case "next":
        moveToStep(ed, "next");
        break;
      case "goto":
        if (moveToStep(ed, action.step) && action.text) {
          const w = writeAtCursor(ed, action.text, { now: new Date() });
          if (w) s.undoStack.push(w);
        }
        break;
      case "text": {
        const w = writeAtCursor(ed, action.text, { now: new Date() });
        if (w) s.undoStack.push(w);
        break;
      }
    }
  }
  await listen(s);
}

/** 話し終えず静かなまま 8 秒: 文字にせず捨てて、黙って次を始める */
function restartSilently(s: Session): void {
  if (current !== s || !s.recording) return;
  s.recording = false;
  void cancelVoiceInput()
    .catch(() => {})
    .then(() => listen(s));
}

export async function startVoiceWriting({
  noteId,
  getEditor,
}: {
  noteId: string;
  getEditor: () => any;
}): Promise<void> {
  if (current) return;
  const s: Session = {
    getEditor,
    recording: false,
    autoStop: initialAutoStopState,
    undoStack: [],
    unlistens: [],
    disposed: false,
  };
  current = s;
  setVoiceWritingState({ phase: "listening", startedAt: Date.now(), noteId, error: null, level: 0 });

  const keep = (p: Promise<() => void>) => {
    p.then((fn) => (s.disposed ? fn() : s.unlistens.push(fn))).catch(() => {});
  };
  keep(
    onVoiceLevel((e) => {
      if (current !== s || !s.recording) return;
      setVoiceWritingState({ level: e.level });
      const r = stepAutoStop(s.autoStop, { level: e.level, atMs: e.seconds * 1000 });
      s.autoStop = r.state;
      if (r.decision === "stop-after-speech") void transcribeAndContinue(s);
      else if (r.decision === "stop-no-speech") restartSilently(s);
    }),
  );
  keep(
    onVoiceLimit(() => {
      if (current === s && s.recording) void transcribeAndContinue(s);
    }),
  );
  keep(
    onVoiceError((e) => {
      if (current !== s || !s.recording) return;
      end(s, errText(e.message).includes("no-input-device") ? "no-device" : "failed");
    }),
  );

  await listen(s);
}

/** 聞いていた分も、文字にしている途中の結果も書かずに終える */
export function stopVoiceWriting(): void {
  if (current) end(current, null);
}
