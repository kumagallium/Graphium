// 声で書く: 聞き取りの繰り返し。聞く → 文字にする → ノートへ反映 → すぐ次を聞く、を終えるまで続ける。
// 状態は store.ts へ書き込む。画面は store を読むだけ。
// 「世代」は session オブジェクトの同一性で持つ（stop / 終了で current を差し替え、遅れて届いた結果を捨てる）。

import { collectAllSteps } from "../../blocks/step/view";
import { ensureAiGate, isAiGateReady, isNoteExcludedFromAi } from "../source-trust/ai-gate";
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
import { initialAutoStopState, nextAutoStopState, stepAutoStop, type AutoStopState } from "../voice-input/auto-stop";
import { micErrorKind } from "../voice-input/error-kind";
import { voiceLanguage } from "../voice-input/language";
import { forgetVoiceModelReady, isVoiceModelKnownReady, isVoiceModelReady } from "../voice-input/model-ready";
import { cleanVoiceText } from "../voice-input/clean-text";
import { buildVoiceHint, currentVoiceHintTerms, VOICE_HINT_MAX_CHARS } from "../voice-input/hint-terms";
import { parseProposalReply, parseVoiceUtterance, type VoiceAction } from "./commands";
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
import { addAskMark, removeAskMark, restoreAskMark } from "./ask-mark";
import type { VoiceInputRecord } from "../document-provenance/types";
import { dropVoiceInput, logVoiceInput, markVoiceInputTidied, peekVoiceInput } from "./voice-input-log";
import { setVoiceWritingState, type VoiceWritingError, type VoiceWritingNotice } from "./store";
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

/**
 * これより長い聞き取り（秒）は、AI にも合図の見分けにも渡さず、そのまま書く。ふだんは 30 秒で区切るので、超えるのは
 * iPad で画面が消えている間に溜めた話だけ。一部が質問に聞こえただけで全体がチャットへ移ったり、
 * AI に渡せる長さで切れたりして、話したことを失わないため
 */
const LONG_TAKE_SECONDS = 31;

/** AI の答えを待つ上限。過ぎたら声の側は待つのをやめる（答えはチャットに出る） */
export const VOICE_ASK_TIMEOUT_MS = 180_000;

/** 提案に声で返事できる時間。過ぎたら「入れて」は文として書く（古い提案を意図せず反映しない） */
export const VOICE_PROPOSAL_REPLY_MS = 180_000;

/**
 * AI の答えに付いた変更の提案を、声で扱うための口（作るのは ask-bridge.ts）。
 * 反映は編集カードと同じ道を通る（今の本文と照らし、当てられない変更は当てない）
 */
export type VoiceAskProposal = {
  /** まだ決めていない変更を全部反映する。1 つでも反映できたら true */
  apply: () => Promise<boolean>;
  decline: () => void;
  /** 反映を取り消す。戻せたら true */
  undo: () => Promise<boolean>;
};

/**
 * AI の答え。proposal は、変更の提案があるときだけ。
 * sent が false なら、チャットに送る前に止まった（言葉がチャットにも残っていないので、文としてノートに書く）
 */
export type VoiceAskAnswer = { proposal: VoiceAskProposal | null; sent?: boolean };

/**
 * 発話をチャットへ渡す。答えられなかったら null。
 * judged が true なら、呼びかけ（「AI に、…」）ではなく AI が頼みごとと見分けた発話。
 * 本人が AI に向けて言ったとは限らない（周りの声・再生中の音でも起きうる）ので、渡す側は外へ出られる道具を付けない
 */
// opts は省ける引数にしない。間に包みを挟んだとき、渡し忘れを型で落とすため
// （落とすと、呼びかけなしの言葉にもつないだ道具が渡る）
export type VoiceAsk = (text: string, opts: { judged?: boolean } | undefined) => Promise<VoiceAskAnswer | null>;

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
    }
  /** 声で「入れて」と返事した AI の提案。done は反映の結果（反映の最中に「取り消し」と言われても、終わるのを待って戻す） */
  | { kind: "proposal"; proposal: VoiceAskProposal; done: Promise<boolean> }
  /**
   * AI に渡した発話。戻せないが、直後の「取り消し」が前の文を消さないよう山に置く。
   * spoken があるのは、AI が頼みごとと見分けて渡したもの: 「取り消し」は「それは頼みごとではなかった」の
   * 意味にもなるので、話した文をノートに書き戻す（チャットに渡した分は戻らない）
   */
  | { kind: "ask"; spoken?: string; prevPending?: Session["pending"]; markId?: string | null };

type Session = {
  /** 開いているノートの id（声の記録を溜める先） */
  noteId: string;
  getEditor: () => any;
  /** マイクが録っている最中か（イベントの二重処理を防ぐ） */
  recording: boolean;
  autoStop: AutoStopState;
  /** 音量の知らせが途絶えたのを見る時計 */
  levelTimer?: ReturnType<typeof setTimeout>;
  /** 書いたもの・組み直したものの山（取り消しは 1 つずつ） */
  undoStack: UndoEntry[];
  /** 今回の「声で書く」で書いた段落（AI が触ってよいのはこれだけ）。id と、頭の時刻を除いた文 */
  written: Array<{ id: string; text: string }>;
  /** AI で整えるか（設定とモデルの有無で呼び出し側が決める） */
  useAi: boolean;
  /** AI が使えないと分かったら true（この回は呼ばない） */
  aiDisabled: boolean;
  /** 「AI に、…」の渡し先（AI がつながっていなければ無い） */
  ask: VoiceAsk | null;
  /** AI の答えを待っている最中か */
  asking: boolean;
  /** 返事を待っている提案（出した時刻つき） */
  pending: { proposal: VoiceAskProposal; at: number } | null;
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

/** 「ステップ 2」「Step 3」「手順 1」のような、番号だけの題か */
const GENERIC_STEP_TITLE_RE = /^(?:ステップ|すてっぷ|step|手順|工程)?[\s　]*[0-9０-９一二三四五六七八九十]+(?:番目?)?$/i;

/**
 * 聞き取りが、渡したヒントの語をそのまま繰り返しただけの文か（「ステップ 2 ステップ 2 ステップ 2」「焼成 焼成 焼成」）。
 * 短い発話・雑音のある発話で起きる（2026-12-03 の測定: 番号だけの題をヒントに渡すと、雑音つきの短い発話 56 本のうち
 * 30 本以上がこの形になった）。題が 2 回以上並び、ほかに何も無い文だけを当てる（「ステップ 2」1 回は合図）
 */
export function isHintEcho(text: string, stepTitles: string[]): boolean {
  const squash = (x: string) => x.normalize("NFKC").replace(/[\s　。、.,!！?？，]+/g, "").toLowerCase();
  let rest = squash(text);
  if (!rest) return false;
  const titles = [...new Set(stepTitles.map(squash).filter(Boolean))].sort((a, b) => b.length - a.length);
  let count = 0;
  for (let guard = 0; guard < 200 && rest; guard++) {
    const hit = titles.find((t) => rest.startsWith(t));
    if (!hit) return false;
    rest = rest.slice(hit.length);
    count += 1;
  }
  return count >= 2;
}

/**
 * ステップの題を先頭に、あとは use-voice-input と同じ作り（全体は VOICE_HINT_MAX_CHARS 以内）。
 * 番号だけの題（「ステップ 2」）は入れない: 聞き違いを直す手がかりにならず、聞き取りがヒントを繰り返す原因になる
 */
export function buildWritingHint(stepTitles: string[], terms: readonly string[], userVocabulary: string): string {
  let head = "";
  for (const t of stepTitles) {
    const title = t.replace(/\s+/g, " ").trim();
    if (!title || GENERIC_STEP_TITLE_RE.test(title.normalize("NFKC"))) continue;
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

function notify(notice: VoiceWritingNotice): void {
  setVoiceWritingState({ notice, noticeAt: Date.now() });
}

/** 返事を待っている提案（時間が過ぎていたら捨てる） */
function pendingProposal(s: Session): VoiceAskProposal | null {
  if (!s.pending) return null;
  if (Date.now() - s.pending.at > VOICE_PROPOSAL_REPLY_MS) {
    s.pending = null;
    return null;
  }
  return s.pending.proposal;
}

/**
 * AI の見分けでチャットへ移す文を、段落から外す。元の場所に、戻せる目印を残す
 */
function moveToChat(s: Session, editor: any, turn: Turn): void {
  const id = turn.write.blockId;
  const i = writeEntryIndex(s, turn);
  if (i >= 0) s.undoStack.splice(i, 1);
  const spoken = turn.text;
  // 目印のボタンは「声で書く」を終えたあとにも押せる
  let entry: UndoEntry | null = null;
  const markId = addAskMark(editor, id, {
    text: spoken,
    onRestore: (w) => {
      s.written.push({ id: w.blockId, text: spoken });
      logLive(s, w.blockId);
      const at = entry ? s.undoStack.indexOf(entry) : -1;
      const write: UndoEntry = { kind: "write", write: w, turn: null };
      if (at >= 0) s.undoStack.splice(at, 1, write);
      if (!s.pending && !s.asking && entry?.kind === "ask" && entry.prevPending) s.pending = entry.prevPending;
    },
  });
  undoWrite(editor, turn.write);
  dropWritten(s, [id]);
  dropVoiceInput(s.noteId, id);
  entry = startAsk(s, spoken, spoken, { at: i >= 0 ? i : s.undoStack.length, markId });
}

/** 話した文をノートに書き戻す。目印があればその場所へ、無ければ今のカーソルの場所へ */
function writeBack(s: Session, editor: any, spoken: string, markId?: string | null): void {
  const w = restoreAskMark(editor, markId) ?? writeAtCursor(editor, spoken, { now: new Date() });
  if (!w) return;
  s.written.push({ id: w.blockId, text: spoken });
  s.undoStack.push({ kind: "write", write: w, turn: null });
  logLive(s, w.blockId);
}

/** 「AI に、…」をチャットへ渡す。聞き取りは止めない（答えを待つあいだも書ける） */
function startAsk(
  s: Session,
  text: string,
  spoken: string,
  /** AI が見分けた頼みごと: 山のどこに置くか（書いた文の項目があった位置）。「取り消し」で文を書き戻せるようにする */
  judged?: { at: number; markId: string | null },
): UndoEntry | null {
  const ask = s.ask;
  if (!ask) return null;
  // 前の提案は、新しい頼みごとで流す（どの提案への返事か分からなくなるため）。
  // ただし渡せなかった・答えが出なかった・AI の見分け違いを「取り消し」たときは、返事待ちに戻す
  const prevPending = s.pending;
  const restorePending = () => {
    if (current === s && !s.pending && !s.asking) s.pending = prevPending;
  };
  const entry: UndoEntry = judged ? { kind: "ask", spoken, prevPending, markId: judged.markId } : { kind: "ask" };
  if (judged && judged.at >= 0 && judged.at <= s.undoStack.length) s.undoStack.splice(judged.at, 0, entry);
  else s.undoStack.push(entry);
  s.asking = true;
  s.pending = null;
  notify(judged ? "askingJudged" : "asking");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), VOICE_ASK_TIMEOUT_MS);
  });
  void Promise.race([ask(text, judged ? { judged: true } : undefined).catch(() => null), timeout]).then((answer) => {
    if (timer) clearTimeout(timer);
    s.asking = false;
    // 終えたあとに届いた答えは、チャットに出るだけ（声では扱わない）
    if (current !== s) return;
    if (!answer) {
      restorePending();
      notify("askFailed");
      return;
    }
    if (answer.sent === false) {
      restorePending();
      // チャットに送る前に止まった: 言葉がどこにも残らないので、文としてノートに書く
      const i = s.undoStack.indexOf(entry);
      // 山に無いのは、答えを待つあいだに本人が戻したとき（目印のボタン・「取り消し」）。二重に書かない
      if (i < 0 && judged) return;
      if (i >= 0) s.undoStack.splice(i, 1);
      const ed = s.getEditor();
      if (ed) writeBack(s, ed, spoken, judged?.markId);
      notify("askKept");
      return;
    }
    if (answer.proposal) {
      s.pending = { proposal: answer.proposal, at: Date.now() };
      notify("proposal");
    } else {
      notify("answered");
    }
  });
  return entry;
}

/** 提案への返事（「入れて」「やめて」）を行う。反映は、AI の整えの結果と同じ鎖に並べる */
function answerProposal(s: Session, proposal: VoiceAskProposal, reply: "apply" | "decline"): void {
  const at = s.pending?.at ?? Date.now();
  s.pending = null;
  if (reply === "decline") {
    proposal.decline();
    notify("declined");
    return;
  }
  const done = s.chain.then(() => proposal.apply()).catch(() => false);
  // 山には今すぐ積む（反映が終わる前の「取り消し」が、前に書いた文を消さないように）
  const entry: UndoEntry = { kind: "proposal", proposal, done };
  s.undoStack.push(entry);
  s.chain = done.then((ok) => {
    if (ok) {
      notify("applied");
      return;
    }
    const i = s.undoStack.indexOf(entry);
    if (i >= 0) s.undoStack.splice(i, 1);
    // 入れられなかった: 言い直せるよう、返事待ちに戻す（新しい提案が出ていなければ。期限は元のまま）
    if (current === s && !s.pending && !s.asking) s.pending = { proposal, at };
    notify("applyFailed");
  });
}

/** 山の 1 つを元に戻す。提案の取り消しだけは時間がかかるので Promise を返す（ほかはその場で終わる） */
function undoEntry(s: Session, editor: any, e: UndoEntry, all = false): Promise<void> | void {
  if (e.kind === "ask") {
    if (e.spoken === undefined) {
      notify("askNotUndone");
      return;
    }
    // 「全部取り消して」では書き戻さない（書き戻してもすぐ消すことになる）。チャットに渡した分は戻らないと知らせる
    if (all) {
      removeAskMark(editor, e.markId);
      notify("askNotUndone");
      return;
    }
    // 見分け違いだった: 流した返事待ちの提案を戻す（新しい提案が出ていなければ。期限は元のまま）
    if (!s.pending && !s.asking && e.prevPending) s.pending = e.prevPending;
    // AI が頼みごとと見分けた発話: 書き取りとして戻す（もう一度「取り消し」で消せる）
    writeBack(s, editor, e.spoken, e.markId);
    notify("askRestored");
    return;
  }
  if (e.kind === "proposal") {
    // 反映が終わるのを待ってから戻す。反映のあとに本文が変わっていたら戻さない（編集カードの「元に戻す」と同じ）
    return e.done
      .then((ok) => (ok ? e.proposal.undo() : true))
      .then((ok) => {
        if (!ok) notify("undoFailed");
      })
      .catch(() => notify("undoFailed"));
  }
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

/**
 * 今回書いたものを新しい順に全部戻す。組み直しの取り消しで書き戻した文もその場で戻す。
 * 提案の取り消しは終わるのを待ってから、それより前のものを戻す（待たずに前の文を消すと、
 * 本文が「入れた直後」と違ってしまい、提案が戻らない）。提案が無ければ、その場で全部終わる
 */
async function undoAllEntries(s: Session, editor: any): Promise<void> {
  for (let guard = 0; guard < 500; guard++) {
    const e = s.undoStack.pop();
    if (!e) break;
    const waiting = undoEntry(s, editor, e, true);
    if (waiting) await waiting;
  }
}

/** 山のいちばん上を戻す。提案の取り消しは、AI の結果の反映と同じ鎖に並べる */
function undoLast(s: Session, editor: any): void {
  const e = s.undoStack.pop();
  if (!e) return;
  const waiting = undoEntry(s, editor, e);
  if (waiting) s.chain = s.chain.then(() => waiting);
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
  if (r.type === "existing" || r.type === "ask") {
    // 既にある記録への頼みごと・AI への質問: 話した文をそのままノートのチャットへ渡す（AI が書き直した文は渡さない）。
    // 渡せないとき（渡し先が無い・前の答えを待っている・終えたあと・段落を手で触った）は、書き取りのまま残す
    if (!s.ask || s.endedAt !== null) {
      if (r.type === "existing") notify("existing");
      return;
    }
    if (s.asking) {
      notify("askBusy");
      return;
    }
    if (currentBlockText(ed, id) !== turn.text) return;
    moveToChat(s, ed, turn);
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
        if (moveToStep(ed, r.step) && r.text) {
          // 「ステップ 2 に〜と入力」: 移った先に、言った中身を書く。山では、消した文の項目があった位置に置く
          const w = writeAtCursor(ed, r.text, { now: new Date() });
          if (w) {
            s.written.push({ id: w.blockId, text: r.text });
            const entry: UndoEntry = { kind: "write", write: w, turn: null };
            if (i >= 0) s.undoStack.splice(i, 0, entry);
            else s.undoStack.push(entry);
            logLive(s, w.blockId);
          }
        }
        break;
      case "bottom":
        moveToEnd(ed);
        break;
      case "undo":
        undoLast(s, ed);
        break;
      case "undoAll":
        void undoAllEntries(s, ed);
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
  clearTimeout(s.levelTimer);
  s.unlistens.forEach((fn) => fn());
  s.unlistens = [];
  if (s.recording) {
    s.recording = false;
    void cancelVoiceInput().catch(() => {});
  }
  setVoiceWritingState({ phase: "idle", level: 0, startedAt: null, error, errorAt: error ? Date.now() : null });
}

async function listen(s: Session): Promise<void> {
  if (current !== s) return;
  s.autoStop = nextAutoStopState(s.autoStop);
  s.recording = true;
  setVoiceWritingState({ phase: "listening", level: 0 });
  try {
    await startVoiceInput();
  } catch (e) {
    s.recording = false;
    const msg = errText(e);
    end(s, msg.includes("busy") ? "busy" : micErrorKind(msg));
    return;
  }
  // 開始を待つ間に stop / 終了されていたら、始まった録音を捨てる
  if (current !== s) void cancelVoiceInput().catch(() => {});
  else watchNoLevel(s);
}

/** 音量の知らせは約 100 ms ごとに届く。これだけ途絶えたら、マイクから音が来ていない */
const NO_LEVEL_MS = 3000;

/** マイクから音がまったく届かないとき、「聞いています」のまま黙らずに知らせる（裏にいる間は届かないのがふつうなので見ない） */
function watchNoLevel(s: Session): void {
  clearTimeout(s.levelTimer);
  s.levelTimer = setTimeout(() => {
    if (current !== s || !s.recording) return;
    if (document.visibilityState === "visible") setVoiceWritingState({ unheard: true });
    watchNoLevel(s);
  }, NO_LEVEL_MS);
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
  let longTake = false;
  const hint = buildWritingHint(titles, currentVoiceHintTerms(), settings.meetingVocabulary ?? "");
  // 開いているノートが「参照しない」（まだ判定できないときも）なら、ノートの中身（手順の題など）は
  // AI に送らない。聞き取り（端末内）のヒントと、話した内容の扱いは変えない
  const hideNote = !isAiGateReady() || isNoteExcludedFromAi(s.noteId);
  try {
    const result = await stopVoiceInput({
      language: voiceLanguage(settings.meetingLanguage),
      modelSize: settings.meetingModelSize,
      vocabulary: hint || undefined,
    });
    raw = result.text ?? "";
    longTake = (result.seconds ?? 0) > LONG_TAKE_SECONDS;
  } catch (e) {
    const missing = errText(e).includes("model-missing");
    if (missing) forgetVoiceModelReady(settings.meetingModelSize);
    end(s, missing ? "model-missing" : "failed");
    return;
  }
  if (current !== s) return; // stop のあとに届いた結果は書かない

  // 幻聴と、ヒントの繰り返しは捨てる（文として書かない・合図としても扱わない）
  const heard = isLikelyHallucination(raw) ? "" : cleanVoiceText(raw);
  const text = heard && isHintEcho(heard, titles) ? "" : heard;
  const ed = s.getEditor();
  if (!ed) {
    end(s, null);
    return;
  }
  if (!text) setVoiceWritingState({ unheard: true });
  // 提案が出ているあいだだけ、「入れて」「やめて」を返事として受ける
  const proposal = text && !longTake ? pendingProposal(s) : null;
  const reply = proposal ? parseProposalReply(text) : null;
  if (proposal && reply) {
    answerProposal(s, proposal, reply);
  } else if (text) {
    let action: VoiceAction = longTake
      ? { kind: "text", text }
      : parseVoiceUtterance(text, collectAllSteps(ed.document ?? []));
    // 返事を待っている提案が無いのに「反映して」「採用して」と言われた（時間切れ・別の頼みごとで流れた）:
    // 文として残すが、AI には渡さない（チャットへ行って「カードから適用してください」と返るだけになる）
    const staleReply = action.kind === "text" && !!s.ask && parseProposalReply(text) === "apply";
    if (action.kind === "ask" && (!s.ask || s.asking)) {
      // AI がつながっていない・前の答えを待っている: 話した言葉は失わず、文として残す
      if (s.asking) notify("askBusy");
      action = { kind: "text", text };
    }
    switch (action.kind) {
      case "ask":
        startAsk(s, action.text, text);
        break;
      case "end":
        end(s, null);
        return;
      case "undo":
        undoLast(s, ed);
        break;
      case "undoAll":
        void undoAllEntries(s, ed);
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
            s.useAi && !s.aiDisabled && !staleReply && !longTake ? { write: w, text: action.text, cancelled: false } : null;
          s.undoStack.push({ kind: "write", write: w, turn });
          logLive(s, w.blockId);
          if (turn) {
            startTurn(s, ed, turn, hideNote ? [] : titles, hideNote ? (settings.meetingVocabulary ?? "").trim() : hint);
          }
          if (staleReply) notify("replyNoProposal");
        }
        break;
      }
    }
  }
  await listen(s);
}

/** 静かなまま 8 秒: 文字にせず捨てて次を始める。話しているのに届いていないこともあるので、そう知らせておく */
function restartSilently(s: Session): void {
  if (current !== s || !s.recording) return;
  s.recording = false;
  setVoiceWritingState({ unheard: true });
  void cancelVoiceInput()
    .catch(() => {})
    .then(() => listen(s));
}

export async function startVoiceWriting({
  noteId,
  getEditor,
  useAi = false,
  ask,
}: {
  noteId: string;
  getEditor: () => any;
  /** 聞き違いを AI で直し、頼んだ形に整えるか（設定が true で AI のモデルが使えるとき） */
  useAi?: boolean;
  /** 「AI に、…」の渡し先。渡さなければ、その発話は文として書く */
  ask?: VoiceAsk;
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
    ask: ask ?? null,
    asking: false,
    pending: null,
    chain: Promise.resolve(),
    endedAt: null,
    unlistens: [],
    disposed: false,
  };
  current = s;
  // 「AI の扱い」の印を読んでおく（読めないうちは、ノートの中身を AI に送らない側になる）
  void ensureAiGate().catch(() => {});
  setVoiceWritingState({ phase: "listening", startedAt: Date.now(), noteId, error: null, errorAt: null, level: 0, notice: null, noticeAt: null, unheard: false });

  const keep = (p: Promise<() => void>) => {
    p.then((fn) => (s.disposed ? fn() : s.unlistens.push(fn))).catch(() => {});
  };
  keep(
    onVoiceLevel((e) => {
      if (current !== s || !s.recording) return;
      setVoiceWritingState({ level: e.level });
      watchNoLevel(s);
      const r = stepAutoStop(s.autoStop, { level: e.level, atMs: e.seconds * 1000 });
      if (r.state.speechSeen && !s.autoStop.speechSeen) setVoiceWritingState({ unheard: false });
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
      end(s, micErrorKind(errText(e.message)));
    }),
  );

  // モデルが無ければ、マイクを開かずに終える（取得済みと分かっている大きさは待たない）
  const size = loadSettings().meetingModelSize;
  if (!isVoiceModelKnownReady(size)) {
    const ready = await isVoiceModelReady(size);
    // 待つ間に止められた・別の開始に替わった
    if (current !== s) return;
    if (!ready) {
      end(s, "model-missing");
      return;
    }
  }
  await listen(s);
}

/** 聞いていた分も、文字にしている途中の結果も書かずに終える */
export function stopVoiceWriting(): void {
  if (current) end(current, null);
}
