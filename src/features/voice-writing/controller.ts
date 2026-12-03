// 声で書く: 聞き取りの繰り返し。聞く → 文字にする → ノートへ反映 → すぐ次を聞く、を終えるまで続ける。
// 状態は store.ts へ書き込む。画面は store を読むだけ。
// 「世代」は session オブジェクトの同一性で持つ（stop / 終了で current を差し替え、遅れて届いた結果を捨てる）。

import { collectAllSteps } from "../../blocks/step/view";
import { findBlockById } from "../voice-routing/apply-records";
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
import { getLocale } from "../../i18n";
import { toGenerationLanguage } from "../../lib/language";
import {
  applyTurnEdit,
  areAdjacentSiblings,
  currentBlockText,
  moveToEnd,
  moveToStep,
  orderBlockIds,
  replaceWrittenText,
  setVoicePending,
  undoTurnEdit,
  undoWrite,
  writeAtCursor,
  type EditUndo,
  type VoiceWrite,
} from "./editor-ops";
import type { VoiceInputRecord } from "../document-provenance/types";
import { dropVoiceInput, logVoiceInput, markVoiceInputTidied, peekVoiceInput } from "./voice-input-log";
import { setVoiceWritingState, type VoiceWritingError } from "./store";
import {
  cleanHeadingText,
  isTableGrounded,
  MAX_VOICE_TURN_RECENT,
  MAX_VOICE_TURN_TEXT_CHARS,
  sameNumbers,
  type VoiceTurnResult,
} from "./turn-types";
import { requestVoiceTurn } from "./turn-service";

/** 終えてから、AI の結果を反映してよい時間 */
export const VOICE_TURN_GRACE_MS = 20_000;

/** AI の結果待ちの発話 1 つ（書いた段落と、結果が来たときの扱いに要るもの） */
type Turn = {
  write: VoiceWrite;
  text: string;
  /** 取り消されたら true（結果は捨てる） */
  cancelled: boolean;
};

/** 取り消しの山の 1 つ。書いた段落か、AI による組み直しのどちらか */
type UndoEntry =
  | { kind: "write"; write: VoiceWrite; turn: Turn | null }
  | {
      kind: "edit";
      undo: EditUndo;
      removed: Array<{ id: string; text: string }>;
      /** 頼みごととして消した発話の文。取り消したら文として書き戻す（AI の見分け違いで言葉を失わない） */
      spoken: string;
      /** 表に置き換えて落とした段落の、保存前の声の記録（取り消したら溜め直す） */
      voice: VoiceInputRecord[];
    };

type Session = {
  /** 開いているノートの id（声の記録を溜める先） */
  noteId: string;
  getEditor: () => any;
  /** マイクが録っている最中か（イベントの二重処理を防ぐ） */
  recording: boolean;
  autoStop: AutoStopState;
  /** 書いたもの・組み直したものの山（取り消しは 1 つずつ） */
  undoStack: UndoEntry[];
  /** 今回の「声で書く」で書いた段落（AI が触ってよいのはこれだけ）。id と、頭の時刻を除いた文 */
  written: Array<{ id: string; text: string }>;
  /** AI で整えるか（設定とモデルの有無で呼び出し側が決める） */
  useAi: boolean;
  /** AI が使えないと分かったら true（この回は呼ばない） */
  aiDisabled: boolean;
  /** AI の結果を発話の順に反映するための鎖 */
  chain: Promise<void>;
  /** 終えた時刻（終えていなければ null） */
  endedAt: number | null;
  unlistens: Array<() => void>;
  disposed: boolean;
};

let current: Session | null = null;

/** つなぎ方・鍵の問題で、直すまで何度呼んでも失敗する code。この回の「声で書く」では AI を呼ばない */
const AI_SETUP_ERROR_CODES = new Set([
  "NO_MODEL_REGISTERED",
  "INVALID_API_KEY",
  "API_KEY_FORBIDDEN",
  "API_KEY_REENTRY_REQUIRED",
  "COPILOT_SUBSCRIPTION_AUTH_EXPIRED",
  "CHATGPT_PLAN_AUTH_EXPIRED",
  "CHATGPT_PLAN_NOT_ELIGIBLE",
  "CHATGPT_PLAN_LIMIT_REACHED",
  "COPILOT_CLI_PATH_INVALID",
]);

/** AI の 1 回の待ちの上限。返らないと後の発話の反映が止まる（結果は発話の順に反映するため） */
const VOICE_TURN_TIMEOUT_MS = 20_000;

/**
 * 声で書くときの文字起こしの言語。設定が「自動」なら、画面の言語に固定する（日本語か英語）。
 * 短い発話は言語の判定を外しやすく、日本語の発話が英語・仏語の文になった（2026-12-03 の実機）
 */
export function writingLanguage(setting: "auto" | "ja" | "en"): "auto" | "ja" | "en" {
  if (setting !== "auto") return setting;
  const loc = getLocale();
  return loc === "ja" ? "ja" : loc === "en" ? "en" : "auto";
}

/**
 * 物音・無音の区間で文字起こしが作る幻聴か。Rust 側でも定型句は捨てているが、字幕の決まり文句・
 * 壊れた文字（U+FFFD）・日本語で書いているのに仏語のような文が出たもの（2026-12-03 の実機）をここでも捨てる
 */
export function isLikelyHallucination(raw: string, lang: string = getLocale()): boolean {
  const t = raw.trim();
  if (!t) return false;
  if (t.includes("\uFFFD")) return true;
  if (/closed\s*caption|captioning|subtitles?\s+by|thanks?\s+for\s+watching|ご視聴|チャンネル登録|字幕/i.test(t)) return true;
  // 日本語で書いているのに、かな・漢字が無く、アクセント記号つきの字がある
  if (lang === "ja" && !/[\u3040-\u30ff\u3400-\u9fff]/.test(t) && /[\u00c0-\u024f]/.test(t)) return true;
  return false;
}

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

/** 文書に今もある、今回書いた段落の id だけに絞る（AI が返した id を信用しない） */
function writtenIds(s: Session): Set<string> {
  return new Set(s.written.map((w) => w.id));
}

function dropWritten(s: Session, ids: Iterable<string>): Array<{ id: string; text: string }> {
  const drop = new Set(ids);
  const removed = s.written.filter((w) => drop.has(w.id));
  s.written = s.written.filter((w) => !drop.has(w.id));
  return removed;
}

/** 声で書いた段落を、編集履歴の素として溜める（本文には時刻を付けない） */
function logLive(s: Session, blockId: string, extra?: Partial<VoiceInputRecord>): void {
  logVoiceInput(s.noteId, { blockId, spokenAt: new Date().toISOString(), via: "live", ...extra });
}

/** 山の 1 つを元に戻す */
function undoEntry(s: Session, editor: any, e: UndoEntry): void {
  if (e.kind === "write") {
    if (e.turn) {
      // 結果待ちの段落を取り消した: 結果は捨てる
      e.turn.cancelled = true;
      setVoicePending(editor, e.write.blockId, false);
    }
    undoWrite(editor, e.write);
    dropWritten(s, [e.write.blockId]);
    dropVoiceInput(s.noteId, e.write.blockId);
    return;
  }
  if (!undoTurnEdit(editor, e.undo)) return;
  s.written.push(...e.removed);
  // 組み直しで増えた段落の記録は消し、表に置き換えて落とした段落の記録は戻す
  if (e.undo.kind === "heading") dropVoiceInput(s.noteId, e.undo.id);
  if (e.undo.kind === "table") dropVoiceInput(s.noteId, e.undo.tableId);
  for (const rec of e.voice) logVoiceInput(s.noteId, rec);
  // 「取り消し」は「それは頼みごとではなかった」の意味にもなる。話した文を書き取りとして戻す
  // （本当に頼みごとだったなら、もう一度「取り消し」で消せる）
  const w = writeAtCursor(editor, e.spoken, { now: new Date() });
  if (w) {
    s.written.push({ id: w.blockId, text: e.spoken });
    s.undoStack.push({ kind: "write", write: w, turn: null });
    logLive(s, w.blockId);
  }
}

/** 今回書いたものを新しい順に全部戻す。組み直しの取り消しで書き戻した文もその場で戻す */
function undoAllEntries(s: Session, editor: any): void {
  for (let guard = 0; guard < 500; guard++) {
    const e = s.undoStack.pop();
    if (!e) break;
    undoEntry(s, editor, e);
  }
}

/** 発話 1 つを AI に渡す。結果は発話の順に 1 つずつ反映する（聞き取りは止めない） */
function startTurn(s: Session, editor: any, turn: Turn, titles: string[], vocabulary: string): void {
  const id = turn.write.blockId;
  const recent = s.written
    .filter((w) => w.id !== id)
    .slice(-MAX_VOICE_TURN_RECENT)
    .map((w) => ({ id: w.id, text: w.text.slice(0, MAX_VOICE_TURN_TEXT_CHARS) }));
  setVoicePending(editor, id, true);
  const request = (async () => {
    try {
      return {
        ok: true as const,
        result: await requestVoiceTurn({
          utterance: turn.text.slice(0, MAX_VOICE_TURN_TEXT_CHARS),
          recent,
          steps: titles,
          vocabulary,
          language: toGenerationLanguage(getLocale()),
          signal: AbortSignal.timeout(VOICE_TURN_TIMEOUT_MS),
        }),
      };
    } catch (error) {
      return { ok: false as const, error };
    }
  })();
  s.chain = s.chain.then(() => request).then((res) => applyTurnResult(s, turn, res)).catch(() => {});
}

type TurnResponse = { ok: true; result: VoiceTurnResult } | { ok: false; error: unknown };

/** 結果待ちだった発話の write 項目の位置（無ければ -1） */
function writeEntryIndex(s: Session, turn: Turn): number {
  return s.undoStack.findIndex((e) => e.kind === "write" && e.turn === turn);
}

/** 返ってきたものを文書へ反映する。触るのは今回書いた段落だけ */
function applyTurnResult(s: Session, turn: Turn, res: TurnResponse): void {
  const id = turn.write.blockId;
  const ed = s.getEditor();
  if (ed) setVoicePending(ed, id, false);
  // 取り消された・エディタが無い・終えて 20 秒を過ぎた結果は捨てる
  if (turn.cancelled || !ed) return;
  if (s.endedAt !== null && Date.now() - s.endedAt > VOICE_TURN_GRACE_MS) return;

  if (!res.ok) {
    // AI が使えない設定と分かる失敗（code 付き）なら、この回は呼ばない。ほかは文字起こしのまま残す
    const code = (res.error as { code?: unknown } | null)?.code;
    if (typeof code === "string" && AI_SETUP_ERROR_CODES.has(code)) s.aiDisabled = true;
    return;
  }
  const r = res.result;
  if (r.type === "text") {
    if (!r.text || r.text === turn.text) return;
    // 数字が変わった文は採らない（サーバーが古い・壊れていても止める）
    if (!sameNumbers(turn.text, r.text)) return;
    if (replaceWrittenText(ed, id, turn.text, r.text)) {
      const w = s.written.find((x) => x.id === id);
      if (w) w.text = r.text;
      turn.text = r.text;
      markVoiceInputTidied(s.noteId, id);
    }
    return;
  }
  if (r.type === "existing") {
    // 既にある記録は変えない。話した文は消さずに書き取りとして残す（AI が書き取りを頼みごとと
    // 見違えても言葉を失わない。要らなければ「取り消し」で消せる）
    setVoiceWritingState({ notice: "existing", noticeAt: Date.now() });
    return;
  }
  if (r.type === "cue") {
    // 合図だった: その発話の段落が書いたときの文のままなら消してから合図を行う。
    // 手で触っていたら、合図としては扱わず何もしない（利用者の手を優先する）
    if (currentBlockText(ed, id) !== turn.text) return;
    const i = writeEntryIndex(s, turn);
    if (i >= 0) s.undoStack.splice(i, 1);
    undoWrite(ed, turn.write);
    dropWritten(s, [id]);
    dropVoiceInput(s.noteId, id);
    switch (r.cue) {
      case "next":
        moveToStep(ed, "next");
        break;
      case "goto":
        moveToStep(ed, r.step);
        break;
      case "bottom":
        moveToEnd(ed);
        break;
      case "undo": {
        const e = s.undoStack.pop();
        if (e) undoEntry(s, ed, e);
        break;
      }
      case "undoAll":
        undoAllEntries(s, ed);
        break;
      case "end":
        // 終えたあとに届いた結果なら何もしない（end は current が違えば無視されるが、明示しておく）
        if (s.endedAt === null) end(s, null);
        break;
    }
    return;
  }
  if (r.type !== "edit") return;

  // 今回書いた段落（この発話の段落は除く）だけを対象にする
  const allowed = writtenIds(s);
  allowed.delete(id);
  // AI・サーバーは書いた順で返す。文書の順に並べ直す
  const targets = orderBlockIds(
    ed,
    (r.targets ?? []).filter((t) => allowed.has(t) && !!findBlockById(ed.document ?? [], t)),
  );
  if (r.targets?.length && targets.length === 0) return;
  const heading = r.action === "heading" ? cleanHeadingText(r.heading ?? "") : "";
  // 頼みごとの形が足りないときは、文字起こしのまま残す
  if (r.action === "heading" ? !heading : r.action === "table" ? !r.rows?.length || !targets.length : !targets.length) return;

  // 手で直した段落は組み直さない（控えている文と今の文が同じものだけ）
  const nowTexts: string[] = [];
  for (const t of targets) {
    const now = currentBlockText(ed, t);
    if (now === null || now !== s.written.find((w) => w.id === t)?.text) return;
    nowTexts.push(now);
  }
  // 発話自身の段落も、利用者が手で触っていたら残す
  if (currentBlockText(ed, id) !== turn.text) return;

  if (r.action === "table") {
    // 表は、同じ親の下で隣り合う段落だけ。今回書いた文から作られたものだけ
    if (!areAdjacentSiblings(ed, targets)) return;
    if (!isTableGrounded(r.rows ?? [], nowTexts)) return;
  }

  // この発話は頼みごとだった: 書いた段落を消してから組み直す
  // 取り消しの項目は、write 項目があった位置に置き換える（後に話した文の項目より下になる）
  const place = (entry: UndoEntry) => {
    const i = writeEntryIndex(s, turn);
    if (i >= 0) s.undoStack.splice(i, 1, entry);
    else s.undoStack.push(entry);
  };
  undoWrite(ed, turn.write);
  dropWritten(s, [id]);
  dropVoiceInput(s.noteId, id);
  const edit = r.action === "heading" ? { ...r, targets, heading } : { ...r, targets };
  const u = applyTurnEdit(ed, edit, { now: new Date() });
  if (!u) {
    // 組み直せなかった: 話したことを失わないよう、文字起こしの文を書き戻す
    const w = writeAtCursor(ed, turn.text, { now: new Date() });
    if (w) {
      s.written.push({ id: w.blockId, text: turn.text });
      place({ kind: "write", write: w, turn: null });
      logLive(s, w.blockId);
    } else {
      const i = writeEntryIndex(s, turn);
      if (i >= 0) s.undoStack.splice(i, 1);
    }
    return;
  }
  const removed = r.action === "table" ? dropWritten(s, targets) : [];
  // 声の記録: 表は新しい表の id で記録し直し（落とした段落の分は消す）、段落の型を変えただけなら整えた印、見出しは新しい段落として記録する
  const voice: VoiceInputRecord[] = [];
  if (u.kind === "table") {
    let spokenAt: string | undefined;
    for (const t of targets) {
      const rec = peekVoiceInput(s.noteId, t);
      if (rec) {
        voice.push({ ...rec });
        // いちばん早い話した時刻を表の時刻にする
        if (rec.spokenAt && (!spokenAt || rec.spokenAt < spokenAt)) spokenAt = rec.spokenAt;
      }
      dropVoiceInput(s.noteId, t);
    }
    logLive(s, u.tableId, { ...(spokenAt ? { spokenAt } : {}), tidiedByAi: true });
  } else if (u.kind === "heading") {
    logLive(s, u.id, { tidiedByAi: true });
  } else {
    for (const t of targets) markVoiceInputTidied(s.noteId, t);
  }
  place({ kind: "edit", undo: u, removed, spoken: turn.text, voice });
}

function end(s: Session, error: VoiceWritingError | null): void {
  if (current !== s) return;
  current = null;
  s.disposed = true;
  s.endedAt = Date.now();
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
  const hint = buildWritingHint(titles, currentVoiceHintTerms(), settings.meetingVocabulary ?? "");
  try {
    const result = await stopVoiceInput({
      language: writingLanguage(settings.meetingLanguage),
      modelSize: settings.meetingModelSize,
      vocabulary: hint || undefined,
    });
    raw = result.text ?? "";
  } catch (e) {
    end(s, errText(e).includes("model-missing") ? "model-missing" : "failed");
    return;
  }
  if (current !== s) return; // stop のあとに届いた結果は書かない

  const text = isLikelyHallucination(raw) ? "" : cleanVoiceText(raw);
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
        const e = s.undoStack.pop();
        if (e) undoEntry(s, ed, e);
        break;
      }
      case "undoAll":
        undoAllEntries(s, ed);
        break;
      case "bottom":
        moveToEnd(ed);
        break;
      case "next":
        moveToStep(ed, "next");
        break;
      case "goto":
        if (moveToStep(ed, action.step) && action.text) {
          const w = writeAtCursor(ed, action.text, { now: new Date() });
          if (w) {
            s.written.push({ id: w.blockId, text: action.text });
            s.undoStack.push({ kind: "write", write: w, turn: null });
            logLive(s, w.blockId);
          }
        }
        break;
      case "text": {
        // 文字起こしの文はすぐ書く。AI を使う設定なら、そのあと整えて置き換える
        const w = writeAtCursor(ed, action.text, { now: new Date() });
        if (w) {
          s.written.push({ id: w.blockId, text: action.text });
          const turn: Turn | null =
            s.useAi && !s.aiDisabled ? { write: w, text: action.text, cancelled: false } : null;
          s.undoStack.push({ kind: "write", write: w, turn });
          logLive(s, w.blockId);
          if (turn) startTurn(s, ed, turn, titles, hint);
        }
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
  useAi = false,
}: {
  noteId: string;
  getEditor: () => any;
  /** 聞き違いを AI で直し、頼んだ形に整えるか（設定が true で AI のモデルが使えるとき） */
  useAi?: boolean;
}): Promise<void> {
  if (current) return;
  const s: Session = {
    noteId,
    getEditor,
    recording: false,
    autoStop: initialAutoStopState,
    undoStack: [],
    written: [],
    useAi,
    aiDisabled: false,
    chain: Promise.resolve(),
    endedAt: null,
    unlistens: [],
    disposed: false,
  };
  current = s;
  setVoiceWritingState({ phase: "listening", startedAt: Date.now(), noteId, error: null, level: 0, notice: null, noticeAt: null });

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
