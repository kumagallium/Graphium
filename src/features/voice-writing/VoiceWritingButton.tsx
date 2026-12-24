// ノートのヘッダー（「…」の左）に置く「声で書く」の分割ボタン。
// 左のマイクで始める・止める。右の ▾ には「録音から入れる…」を入れる（出せる項目が他に無ければ ▾ は出さない）。
// 見た目は「+ ノート ▾」の分割ボタンと同じ考え方で、大きさはヘッダーの「…」ボタンに揃える。

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, FileAudio, Mic, Square } from "lucide-react";
import { useT } from "../../i18n";
import { formatShortcut } from "../../lib/shortcut-label";
import { onMenuAction } from "../../lib/menu-events";
import { isVoiceWritingAiEnabled } from "../settings/store";
import { useMeetingRecorder } from "../meeting-recorder/use-meeting-recorder";
import { startVoiceWriting, stopVoiceWriting, type VoiceAsk } from "./controller";
import {
  getVoiceWritingState,
  isVoiceWritingActive,
  useVoiceWriting,
  type VoiceWritingError,
  type VoiceWritingNotice,
} from "./store";

// ── 純関数（表示条件・ショートカットの判定） ──

/** 声で書くを出してよいノートか。デスクトップ版の普通のノート（Wiki / Skill・アーカイブ・ゴミ箱を除く）。AI の設定は要らない */
export function canUseVoiceWriting(o: {
  tauri: boolean;
  isWikiDoc: boolean;
  isSkillDoc: boolean;
  archived: boolean;
  trashed: boolean;
}): boolean {
  return o.tauri && !o.isWikiDoc && !o.isSkillDoc && !o.archived && !o.trashed;
}

/** ⌘⇧D（Windows は Ctrl+Shift+D）か。IME などで key が変わっても code で拾う */
export function isVoiceWritingShortcut(e: {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  key: string;
  code?: string;
}): boolean {
  if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return false;
  return e.code === "KeyD" || e.key.toLowerCase() === "d";
}

/** 音声ノートの録音中は押せない */
export function isMeetingBusy(phase: string): boolean {
  return phase === "recording" || phase === "stopping";
}

const ERROR_KEY: Record<VoiceWritingError, string> = {
  "model-missing": "voiceInput.error.modelMissing",
  "no-device": "voiceInput.error.noDevice",
  "mic-denied": "voiceInput.error.micDenied",
  busy: "voiceWriting.error.busy",
  failed: "voiceWriting.error.failed",
};

const NOTICE_KEY: Record<VoiceWritingNotice, string> = {
  existing: "voiceWriting.notice.existing",
  asking: "voiceWriting.notice.asking",
  askBusy: "voiceWriting.notice.askBusy",
  askFailed: "voiceWriting.notice.askFailed",
  answered: "voiceWriting.notice.answered",
  proposal: "voiceWriting.notice.proposal",
  applied: "voiceWriting.notice.applied",
  applyFailed: "voiceWriting.notice.applyFailed",
  declined: "voiceWriting.notice.declined",
  askKept: "voiceWriting.notice.askKept",
  askNotUndone: "voiceWriting.notice.askNotUndone",
  askingJudged: "voiceWriting.notice.askingJudged",
  replyNoProposal: "voiceWriting.notice.replyNoProposal",
  askRestored: "voiceWriting.notice.askRestored",
  undoFailed: "voiceWriting.notice.undoFailed",
};

/** 終わった理由を出しておく時間 */
const ERROR_SHOW_MS = 5_000;
/** ネイティブメニューとキー入力が同じ押下で二重に届いても、切り替えを 1 回にする間隔 */
const TOGGLE_GUARD_MS = 400;

/** ほかの場所（右下の道具）から、このボタンを押したのと同じ切り替えを頼む合図 */
const TOGGLE_EVENT = "graphium:voice-writing-toggle";
export function requestVoiceWritingToggle(): void {
  window.dispatchEvent(new Event(TOGGLE_EVENT));
}

/** 右下の道具が、名前と「いまは始められない」を決めるための状態。
 *  active＝声で書いている（押すと止まる）／meetingBusy＝会議の録音中で始められない */
export function useVoiceWritingToolState(): { active: boolean; meetingBusy: boolean } {
  const active = isVoiceWritingActive(useVoiceWriting());
  const meetingBusy = isMeetingBusy(useMeetingRecorder().phase);
  return { active, meetingBusy: meetingBusy && !active };
}

/** 右下の道具に並べるマイクの絵。声で書いている間は止める印にする（ボタンと同じ見分け方） */
export function VoiceWritingToolIcon({ size = 20 }: { size?: number }) {
  const active = isVoiceWritingActive(useVoiceWriting());
  return active ? <Square size={size} className="fill-current text-destructive" /> : <Mic size={size} />;
}

const buttonClass =
  "text-muted-foreground hover:bg-muted hover:text-foreground transition-colors aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground";

// ── 表示だけの部品（Storybook でも使う） ──

export function VoiceWritingButtonView({
  active,
  disabledReason,
  error,
  notice = null,
  showMenuButton,
  canImport,
  onToggle,
  onImport,
  initialMenuOpen = false,
  hideMic = false,
}: {
  /**
   * マイクを出さない（マイクは右下の道具にある。同じ入口を 2 か所に置かない）。
   * 「録音から入れる…」は、ここに 1 つのボタンとして残す。終わった理由・案内もここに出す
   */
  hideMic?: boolean;
  /** このノートで声で書いている */
  active: boolean;
  /** 押せない理由（あれば無効にして tooltip に出す） */
  disabledReason?: string | null;
  /** 数秒だけ出す終わった理由（出さないときは null） */
  error: VoiceWritingError | null;
  /** 数秒だけ出す案内（出さないときは null） */
  notice?: VoiceWritingNotice | null;
  /** ▾ を出すか */
  showMenuButton: boolean;
  /** 「録音から入れる…」を出してよいか。メニューを描くたび（開いている間だけ）に評価する */
  canImport?: () => boolean;
  onToggle: () => void;
  onImport?: () => void;
  /** Storybook 用: 最初からメニューを開いておく */
  initialMenuOpen?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(initialMenuOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const disabled = !!disabledReason;
  const shortcut = formatShortcut(["mod", "shift", "D"]);

  // メニューを開いている間は、外を押す・Esc で閉じる。位置は ▾ の右端に合わせる
  useEffect(() => {
    if (!open) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (rect) setPos({ top: rect.bottom + 4, left: Math.max(8, rect.right - 224) });
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const label = active ? t("voiceWriting.stop") : t("voiceWriting.start");
  const itemClass =
    "w-full flex items-center gap-2.5 px-3 py-1.5 text-xs text-foreground rounded hover:bg-muted transition-colors disabled:text-muted-foreground disabled:cursor-not-allowed";

  return (
    <div ref={rootRef} className="relative flex shrink-0 items-center">
      {hideMic && onImport && (canImport?.() ?? true) && (
        <button
          type="button"
          aria-label={t("voiceWriting.importRecording")}
          data-tooltip={t("voiceWriting.importRecording")}
          onClick={onImport}
          className={`rounded-md p-1.5 ${buttonClass}`}
        >
          <FileAudio size={16} />
        </button>
      )}
      {!hideMic && (
      <button
        type="button"
        aria-label={label}
        aria-disabled={disabled || undefined}
        data-tooltip={disabledReason ?? label}
        data-tooltip-usage={disabled ? undefined : shortcut}
        onClick={() => {
          if (!disabled) onToggle();
        }}
        className={`p-1.5 ${showMenuButton ? "rounded-l-md" : "rounded-md"} ${buttonClass}`}
      >
        {active ? <Square size={16} className="fill-current text-destructive" /> : <Mic size={16} />}
      </button>
      )}
      {!hideMic && showMenuButton && (
        <button
          type="button"
          aria-label={t("voiceWriting.menu")}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={() => setOpen((v) => !v)}
          className={`-ml-px shrink-0 rounded-r-md px-0.5 py-2 ${buttonClass}`}
        >
          <ChevronDown size={12} />
        </button>
      )}
      {open &&
        createPortal(
          <div
            ref={panelRef}
            role="menu"
            className="gph-touch-menu fixed z-[9999] w-56 rounded-lg border border-border bg-popover py-1 shadow-md"
            style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: "hidden" }}
          >
            <button
              role="menuitem"
              className={itemClass}
              aria-disabled={disabled || undefined}
              data-tooltip={disabledReason ?? undefined}
              onClick={() => {
                if (disabled) return;
                setOpen(false);
                onToggle();
              }}
            >
              <Mic size={14} />
              <span className="flex-1 text-left">{label}</span>
              <kbd className="ml-2 shrink-0 font-sans text-[10px] text-muted-foreground">{shortcut}</kbd>
            </button>
            {onImport && (canImport?.() ?? true) && (
              <button
                role="menuitem"
                className={itemClass}
                data-tooltip={t("voiceRouting.menuHint")}
                onClick={() => {
                  setOpen(false);
                  onImport();
                }}
              >
                <FileAudio size={14} />
                <span className="flex-1 text-left">{t("voiceWriting.importRecording")}</span>
              </button>
            )}
          </div>,
          document.body,
        )}
      {!error && notice && (
        <span
          role="status"
          className="absolute right-0 top-full z-50 mt-1.5 w-max max-w-[18rem] rounded-md border border-border bg-popover px-2 py-1 text-xs text-foreground shadow-sm"
        >
          {t(NOTICE_KEY[notice])}
        </span>
      )}
      {error && (
        <span
          role="status"
          className="absolute right-0 top-full z-50 mt-1.5 w-max max-w-[18rem] rounded-md border border-border bg-popover px-2 py-1 text-xs text-destructive shadow-sm"
        >
          {t(ERROR_KEY[error])}
        </span>
      )}
    </div>
  );
}

// ── ストアにつないだ部品 ──

export function VoiceWritingButton({
  noteId,
  getEditor,
  onImport,
  canImport,
  aiEnabled = false,
  onAsk,
  ensureNoteId,
  hideMic = false,
}: {
  /** マイクを出さない（マイクは右下の道具にある） */
  hideMic?: boolean;
  /**
   * 保存前の新しいノート（noteId が無い）で始めるとき、先に保存して id を返す。null なら始めない。
   * 渡さなければ、noteId が無いときは何もしない
   */
  ensureNoteId?: () => Promise<string | null>;
  /** 「AI に、…」と話した中身をチャットへ渡す。AI のモデルが使えるときだけ使う */
  onAsk?: VoiceAsk;
  /** AI のモデルが使えるか（ノートのヘッダーで AI の項目を出す条件と同じ）。設定の「AI で整える」と合わせて使うか決める */
  aiEnabled?: boolean;
  /** 今開いているノートの id（保存前の新しいノートは null） */
  noteId: string | null;
  getEditor: () => any;
  /** 「録音から入れる…」（振り分けダイアログを開く）。渡さなければ ▾ ごと出さない */
  onImport?: () => void;
  /** 「録音から入れる…」を出してよいか。メニューを開くたびに評価する（ステップが 1 つ以上あるか） */
  canImport?: () => boolean;
}) {
  const t = useT();
  const voice = useVoiceWriting();
  const meeting = useMeetingRecorder();
  // 別のノート（サイドピークなど）で書いている間も「使用中」にして、ここから止められるようにする。
  // 使用中でないように見せると、押しても何も起きない（controller は二重に始めない）
  const active = isVoiceWritingActive(voice);
  const meetingBusy = isMeetingBusy(meeting.phase);
  const disabledReason = meetingBusy && !active ? t("voiceWriting.meetingBusy") : null;

  // 切り替え。最新の値を ref 越しに読み、リスナーを張り直さない
  const latest = useRef({ active, meetingBusy, noteId, getEditor, aiEnabled, onAsk, ensureNoteId });
  latest.current = { active, meetingBusy, noteId, getEditor, aiEnabled, onAsk, ensureNoteId };
  // 保存を待っているあいだにもう一度押されても、二重に始めない
  const startingRef = useRef(false);
  const lastToggleAt = useRef(0);
  const toggle = useCallback(() => {
    const cur = latest.current;
    if (cur.active) {
      stopVoiceWriting();
      return;
    }
    if (cur.meetingBusy || startingRef.current) return;
    const start = (noteId: string) => {
      const now = latest.current;
      // AI で整えるのは、設定がオンで AI のモデルが使えるときだけ（始めるたびに設定を読む）
      void startVoiceWriting({
        noteId,
        getEditor: now.getEditor,
        useAi: now.aiEnabled && isVoiceWritingAiEnabled(),
        // 呼びかけての頼みごとは、本人がはっきり頼んだものなので「AI で整える」の設定とは別に受ける。
        // 渡し先は始めたあとも最新のものを読む（チャットの送信関数は描画のたびに作り直される）
        ...(now.aiEnabled && now.onAsk ? { ask: (text: string) => latest.current.onAsk?.(text) ?? Promise.resolve(null) } : {}),
      });
    };
    if (cur.noteId) {
      start(cur.noteId);
      return;
    }
    // 保存前の新しいノート: 先に保存し、id が付いてから始める
    if (!cur.ensureNoteId) return;
    startingRef.current = true;
    void cur.ensureNoteId().then(
      (id) => {
        startingRef.current = false;
        // 待つあいだに会議の録音が始まっていたら始めない
        if (id && !latest.current.meetingBusy) start(id);
      },
      () => {
        startingRef.current = false;
      },
    );
  }, []);

  // ⌘⇧D（キー入力）とネイティブメニューの両方で受ける。同じ押下で両方届いても 1 回だけ切り替える
  useEffect(() => {
    const guarded = () => {
      const now = Date.now();
      if (now - lastToggleAt.current < TOGGLE_GUARD_MS) return;
      lastToggleAt.current = now;
      toggle();
    };
    const handler = (e: KeyboardEvent) => {
      if (!isVoiceWritingShortcut(e)) return;
      e.preventDefault();
      if (e.repeat) return;
      guarded();
    };
    document.addEventListener("keydown", handler);
    window.addEventListener(TOGGLE_EVENT, guarded);
    const off = onMenuAction("voice-writing", guarded);
    return () => {
      document.removeEventListener("keydown", handler);
      window.removeEventListener(TOGGLE_EVENT, guarded);
      off();
    };
  }, [toggle]);

  // このノートの画面が閉じたら、このノートで使っている声で書くを止める
  useEffect(
    () => () => {
      const s = getVoiceWritingState();
      if (s.noteId === noteId && isVoiceWritingActive(s)) stopVoiceWriting();
    },
    [noteId],
  );

  // 終わった理由を数秒だけ出す。開いた時点で残っていた古い理由は出さない
  const [shownError, setShownError] = useState<VoiceWritingError | null>(null);
  const seenError = useRef<VoiceWritingError | null>(voice.error);
  useEffect(() => {
    if (voice.error === seenError.current) return;
    seenError.current = voice.error;
    if (!voice.error) {
      setShownError(null);
      return;
    }
    setShownError(voice.error);
    const id = window.setTimeout(() => setShownError(null), ERROR_SHOW_MS);
    return () => window.clearTimeout(id);
  }, [voice.error]);

  // 終わりではない案内（書き終えた記録は声では変えない、など）を数秒だけ出す
  const [shownNotice, setShownNotice] = useState<VoiceWritingNotice | null>(null);
  const seenNoticeAt = useRef<number | null>(voice.noticeAt);
  useEffect(() => {
    if (voice.noticeAt === seenNoticeAt.current) return;
    seenNoticeAt.current = voice.noticeAt;
    if (!voice.notice) {
      setShownNotice(null);
      return;
    }
    setShownNotice(voice.notice);
    const id = window.setTimeout(() => setShownNotice(null), ERROR_SHOW_MS);
    return () => window.clearTimeout(id);
  }, [voice.notice, voice.noticeAt]);

  return (
    <VoiceWritingButtonView
      active={active}
      disabledReason={disabledReason}
      error={shownError}
      notice={shownNotice}
      showMenuButton={!!onImport}
      canImport={canImport}
      onToggle={toggle}
      onImport={onImport}
      hideMic={hideMic}
    />
  );
}
