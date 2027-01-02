// 付箋テキスト入力ダイアログ
// variant により表示方法を切り替える:
//   - "sheet": モバイル向け。下からの入力欄（メッセージアプリの形）。キーボードのすぐ上に
//     書く欄と送信のボタンを並べ、見ていた画面はうしろに残す
//   - "centered":  デスクトップ向け。バックドロップ + 中央カード（軽量モーダル）

import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { DIALOG_LAYER } from "@/ui/z-layers";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { X, Check, ArrowUp, StickyNote, Folder as FolderIcon } from "lucide-react";
import { useT } from "../../i18n";
import { formatShortcut } from "../../lib/shortcut-label";
import { MemoTargetChip } from "./MemoTargetChip";
import { MEMO_TARGET_NONE, type MemoTarget } from "./memo-target";
import { confirmAction } from "../../ui/confirm-dialog";
import { ReactionButtons, type ReactionValue } from "../reactions/ReactionButtons";
import { REACTION_VALUES, reactionsAvailable } from "../reactions/reaction-store";

export type CaptureDialogVariant = "sheet" | "centered";

/** 下からの入力欄で、書く欄が伸びる上限（見えている高さに対する割合） */
const SHEET_MAX_TEXT_RATIO = 0.45;
/** これより縮んだらキーボードが出たとみなす（px。base/touch-viewport-follow と同じ） */
const KEYBOARD_MIN_HEIGHT = 150;

/**
 * 下からの入力欄を置く範囲（キーボードを除いた、いま見えている範囲）。
 * iOS はキーボードが出ても画面の枠の高さを変えず、見える範囲だけを縮めて送るので、
 * 画面の下端に合わせると欄がキーボードの裏に入る。
 * fullHeight は、これまででいちばん大きかった見える高さ（iOS のアプリでは window.innerHeight も
 * キーボードと一緒に縮むので、キーボードが出ているかはそこからの縮みで決める）
 */
export function sheetBox(
  viewport: { offsetTop: number; height: number } | null | undefined,
  fullHeight: number,
): { top: number; height: number; keyboardUp: boolean } {
  if (!viewport) return { top: 0, height: fullHeight, keyboardUp: false };
  return {
    top: Math.round(viewport.offsetTop),
    height: Math.round(viewport.height),
    keyboardUp: fullHeight - viewport.height > KEYBOARD_MIN_HEIGHT,
  };
}

function useSheetBox(enabled: boolean) {
  const fullHeight = useRef(0);
  const read = () => {
    const viewport = enabled ? window.visualViewport : null;
    fullHeight.current = Math.max(fullHeight.current, window.innerHeight, viewport?.height ?? 0);
    return sheetBox(viewport, fullHeight.current);
  };
  const [box, setBox] = useState(read);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!enabled || !viewport) return;
    const update = () => setBox(read());
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return box;
}

/** select の「新しいフォルダ…」を表す番兵。フォルダ名には現れない形 */
const NEW_FOLDER_OPTION = "\u0000new";

export function CaptureDialog({
  onSubmit,
  onClose,
  submitting,
  variant = "sheet",
  target,
  targetRemovable = true,
  folderOptions,
  defaultFolder,
  withReactions = false,
  overNote = false,
}: {
  /**
   * 本文と、選んだフォルダ（未選択なら undefined）、付け先。
   * 付け先は target を渡したときだけ第 3 引数で返る（✕ で外していれば none）。
   * 第 4 引数は選んだリアクション（withReactions のときだけ。何も選んでいなければ空）。
   * メモの id はまだ無いので、保存が成功して id が決まった後に呼び出し側が setReaction する。
   */
  onSubmit: (text: string, folder?: string, target?: MemoTarget, reactions?: ReactionValue[]) => Promise<void>;
  onClose: () => void;
  submitting: boolean;
  variant?: CaptureDialogVariant;
  /**
   * このメモの付け先（optional）。渡すと、本文の上に付け先のチップ（種類のアイコン＋抜粋・題・名前）を出す。
   * 既定は「付ける」。チップの ✕ で外すと、どこにも付かないメモ（none）として onSubmit に渡る。
   * kind が none なら何も出さない。
   */
  target?: MemoTarget;
  /** 付け先のチップに ✕ を出すか（既定 true）。「このブロックにメモを追加」のように付け先が目的そのものの入口は false */
  targetRemovable?: boolean;
  /**
   * フォルダの候補（centered のみ）。渡されたときだけ選択欄を出す。
   * モバイルは画面上部の「送り先」で選ぶので、ここでは出さない。
   */
  folderOptions?: readonly string[];
  /** 最初から入っているフォルダ。「今見ているもののフォルダ」を呼び出し側が渡す */
  defaultFolder?: string;
  /**
   * 書きながら納得・ワクワクを選べるボタンを出す（centered のみ。保存先が対応していないときは出ない）。
   * 選んだ状態はこの画面の中だけの一時的なもの。閉じれば捨てる
   */
  withReactions?: boolean;
  /**
   * ノートの上に開いているか（sheet のみ）。下からの入力欄はノートが見えたまま開くので、
   * 「写真を入れる」のように本文へ入ると読める。メモとして残り、本文には入らないことを欄の上に書く
   */
  overNote?: boolean;
}) {
  const [text, setText] = useState("");
  const [folder, setFolder] = useState(defaultFolder ?? "");
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolder, setNewFolder] = useState("");
  // 付け先のチップの ✕ で外したか（外すと none ＝どこにも付かないメモ）
  const [detached, setDetached] = useState(false);
  // 書いている途中に選んだリアクション（まだメモの id が無いので、ここで一時的に持つ）
  const [reactions, setReactions] = useState<ReactionValue[]>([]);
  const toggleReaction = useCallback((r: ReactionValue) => {
    setReactions((prev) => (prev.includes(r) ? prev.filter((v) => v !== r) : REACTION_VALUES.filter((v) => v === r || prev.includes(v))));
  }, []);
  const showReactions = withReactions && variant === "centered" && reactionsAvailable();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const box = useSheetBox(variant === "sheet");
  // 下からの入力欄は、書いた行数に合わせて伸びる（上限は style の maxHeight）
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (variant !== "sheet" || !el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text, variant, box.height]);
  const ime = useImeEnterGuard();
  const t = useT();
  const effectiveTarget: MemoTarget | undefined = target
    ? detached && targetRemovable
      ? MEMO_TARGET_NONE
      : target
    : undefined;

  // 下からの入力欄は、開いたその場でフォーカスする。iOS は、押した操作の続きで入れたフォーカスにだけ
  // キーボードを出す（下の 100ms 後のフォーカスでは、欄は選ばれてもキーボードが出ない）
  useLayoutEffect(() => {
    if (variant === "sheet") textareaRef.current?.focus();
  }, [variant]);

  // オープン時にフォーカス
  useEffect(() => {
    // モバイルキーボードが確実に表示されるよう少し遅延
    const timer = setTimeout(() => {
      textareaRef.current?.focus();
    }, 100);
    return () => clearTimeout(timer);
  }, []);

  const handleSubmit = useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed || submitting) return;
    if (withReactions) await onSubmit(trimmed, folder.trim() || undefined, effectiveTarget, showReactions ? reactions : []);
    else await onSubmit(trimmed, folder.trim() || undefined, effectiveTarget);
  }, [text, folder, submitting, onSubmit, effectiveTarget, withReactions, showReactions, reactions]);

  const hasText = text.trim().length > 0;

  // Esc は誤って押しやすいので、書きかけがあれば捨てる前に確かめる（× は意図して押すのでそのまま）
  const closeByEscape = useCallback(async () => {
    if (hasText) {
      const ok = await confirmAction(t("memo.discardConfirm"), { confirmLabel: t("memo.discard"), destructive: true });
      if (!ok) {
        textareaRef.current?.focus();
        return;
      }
    }
    onClose();
  }, [hasText, onClose, t]);

  // Ctrl/Cmd + Enter で送信、Escape で閉じる
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        handleSubmit();
        return;
      }
      // 変換中の Esc は変換の取り消し
      if (e.key === "Escape" && !submitting && !ime.isImeKey(e)) {
        e.preventDefault();
        void closeByEscape();
      }
    },
    [handleSubmit, closeByEscape, submitting, ime]
  );

  if (variant === "centered") {
    // デスクトップ: バックドロップ + 中央カード。エディタの上にふわっと出る軽量入力。
    return (
      <div
        className={`fixed inset-0 ${DIALOG_LAYER} flex items-start justify-center bg-black/40 backdrop-blur-sm pt-[15vh] px-4`}
        // 外側を押して閉じるのは、何も書いていないときだけ（書きかけを失わない）
        onClick={() => { if (!submitting && !hasText) onClose(); }}
      >
        <div
          className="w-full max-w-xl bg-background border border-border rounded-lg shadow-2xl flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-border">
            <h2 className="text-sm font-semibold text-foreground">
              {t("memo.new")}
            </h2>
            <button
              onClick={onClose}
              disabled={submitting}
              className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-50"
              aria-label={t("common.close")}
            >
              <X size={16} />
            </button>
          </div>

          {target && !detached && (
            <MemoTargetChip
              target={target}
              removable={targetRemovable}
              onRemove={() => setDetached(true)}
              disabled={submitting}
            />
          )}

          <div className="px-4 py-3">
            <textarea
              ref={textareaRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={handleKeyDown}
              {...ime.compositionHandlers}
              placeholder={t("memo.placeholder")}
              disabled={submitting}
              rows={5}
              className="w-full resize-none bg-transparent text-foreground text-base placeholder:text-text-tertiary focus:outline-none disabled:opacity-50"
            />
          </div>

          <div className="flex items-center justify-between px-4 py-2 border-t border-border bg-muted/30">
            <p className="text-xs text-muted-foreground">
              {submitting ? t("memo.saving") : t("memo.hintDesktop", { shortcut: formatShortcut(["mod", "Enter"], { macSeparator: "+" }) })}
            </p>
            <div className="flex items-center gap-2">
              {/* 促さず、置くだけ。付いていないときは薄い */}
              {showReactions && <ReactionButtons value={reactions} onToggle={toggleReaction} />}
              {/* どこへ入るかは、押す前にボタンの隣で見えているのが筋。
                  フォーカスは奪わない — ⌘+Enter の速さを損なわない */}
              {folderOptions && (
                <div className="flex items-center gap-1.5">
                  <FolderIcon size={12} className="shrink-0 text-muted-foreground" />
                  {addingFolder ? (
                    <input
                      autoFocus
                      type="text"
                      value={newFolder}
                      onChange={(e) => setNewFolder(e.target.value)}
                      onBlur={() => {
                        if (newFolder.trim()) setFolder(newFolder.trim());
                        setAddingFolder(false);
                        setNewFolder("");
                      }}
                      {...ime.compositionHandlers}
                      onKeyDown={(e) => {
                        // 変換を確定する Enter では動かさない（WebKit では普通の Enter に見える）
                        if (ime.isImeKey(e)) return;
                        // Enter で確定。ダイアログ側の ⌘+Enter とは別なので伝播を止める
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.stopPropagation();
                          if (newFolder.trim()) setFolder(newFolder.trim());
                          setAddingFolder(false);
                          setNewFolder("");
                        } else if (e.key === "Escape") {
                          e.stopPropagation();
                          setAddingFolder(false);
                          setNewFolder("");
                        }
                      }}
                      placeholder={t("folderPicker.placeholder")}
                      className="w-40 text-xs px-2 py-1 rounded-md border border-border bg-background text-foreground placeholder:text-muted-foreground outline-none focus:border-primary"
                    />
                  ) : (
                    <select
                      value={folder}
                      onChange={(e) => {
                        if (e.target.value === NEW_FOLDER_OPTION) {
                          setNewFolder("");
                          setAddingFolder(true);
                          return;
                        }
                        setFolder(e.target.value);
                      }}
                      aria-label={t("nav.folders")}
                      className="max-w-40 text-xs px-2 py-1 rounded-md border border-border bg-background text-foreground outline-none focus:border-primary"
                    >
                      <option value="">{t("folderPicker.none")}</option>
                      {/* 候補に無い値（新規入力）が入っていても選択状態を保つ */}
                      {folder && !folderOptions.includes(folder) && (
                        <option value={folder}>{folder}</option>
                      )}
                      {folderOptions.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                      <option value={NEW_FOLDER_OPTION}>{t("folderPicker.new")}</option>
                    </select>
                  )}
                </div>
              )}
              <button
                onClick={handleSubmit}
                disabled={!text.trim() || submitting}
                className="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium bg-primary text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Check size={12} />
                {t("memo.new")}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // モバイル: 下からの入力欄。キーボードのすぐ上に、書く欄と送信のボタンを横に並べる
  return (
    <div
      className={`fixed inset-x-0 ${DIALOG_LAYER} flex flex-col justify-end bg-black/30`}
      style={{ top: box.top, height: box.height }}
      data-test="memoSheetBackdrop"
      // 外側を押して閉じるのは、何も書いていないときだけ（書きかけを失わない）。やめるときは ×
      onClick={() => { if (!submitting && !hasText) onClose(); }}
    >
      <div
        role="dialog"
        aria-label={t("memo.new")}
        className="rounded-t-2xl border-t border-border bg-background shadow-2xl"
        style={{ paddingBottom: box.keyboardUp ? 8 : "max(0.5rem, env(safe-area-inset-bottom))" }}
        onClick={(e) => e.stopPropagation()}
      >
        {overNote && (
          <p className="flex items-center gap-1.5 px-4 pt-2.5 text-xs text-muted-foreground" data-test="memoSheetDestination">
            <StickyNote size={12} className="shrink-0" aria-hidden />
            {t("memo.sheetDestination")}
          </p>
        )}
        {/* 付け先（ブロック・ノート・素材に付けるメモの場合のみ） */}
        {target && !detached && (
          <MemoTargetChip
            target={target}
            removable={targetRemovable}
            onRemove={() => setDetached(true)}
            disabled={submitting}
          />
        )}

        <div className="flex items-end gap-1.5 px-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label={t("common.close")}
            className="flex h-10 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
          >
            <X size={20} aria-hidden />
          </button>
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            {...ime.compositionHandlers}
            placeholder={t("memo.placeholder")}
            disabled={submitting}
            rows={1}
            // 長く書くと上へ伸びる。見えている高さの 45% で止め、そこからは欄の中を送る
            style={{ maxHeight: Math.max(96, Math.round(box.height * SHEET_MAX_TEXT_RATIO)) }}
            className="min-h-10 min-w-0 flex-1 resize-none rounded-2xl bg-muted px-3.5 py-2 text-base leading-6 text-foreground placeholder:text-text-tertiary focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            onClick={handleSubmit}
            // 押した瞬間に欄のフォーカスが外れると、キーボードが閉じて欄ごと下がり、押し損ねる
            onMouseDown={(e) => e.preventDefault()}
            disabled={!hasText || submitting}
            aria-label={t("memo.send")}
            data-test="memoSheetSend"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors disabled:bg-muted disabled:text-muted-foreground"
          >
            <ArrowUp size={20} aria-hidden />
          </button>
        </div>
        {submitting && (
          <p className="px-4 pt-1.5 text-center text-[11px] text-muted-foreground" role="status">
            {t("memo.saving")}
          </p>
        )}
      </div>
    </div>
  );
}
