// 付箋テキスト入力ダイアログ
// variant により表示方法を切り替える:
//   - "fullscreen": モバイル向け。画面全体を占有しキーボードを最大化
//   - "centered":  デスクトップ向け。バックドロップ + 中央カード（軽量モーダル）

import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { DIALOG_LAYER } from "@/ui/z-layers";
import { useCallback, useEffect, useRef, useState } from "react";
import { X, Send, Folder as FolderIcon } from "lucide-react";
import { useT } from "../../i18n";
import { formatShortcut } from "../../lib/shortcut-label";
import { MemoTargetChip } from "./MemoTargetChip";
import { MEMO_TARGET_NONE, type MemoTarget } from "./memo-target";
import { ReactionButtons, type ReactionValue } from "../reactions/ReactionButtons";
import { REACTION_VALUES, reactionsAvailable } from "../reactions/reaction-store";

export type CaptureDialogVariant = "fullscreen" | "centered";

/** select の「新しいフォルダ…」を表す番兵。フォルダ名には現れない形 */
const NEW_FOLDER_OPTION = "\u0000new";

export function CaptureDialog({
  onSubmit,
  onClose,
  submitting,
  variant = "fullscreen",
  target,
  targetRemovable = true,
  folderOptions,
  defaultFolder,
  withReactions = false,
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
  const ime = useImeEnterGuard();
  const t = useT();
  const effectiveTarget: MemoTarget | undefined = target
    ? detached && targetRemovable
      ? MEMO_TARGET_NONE
      : target
    : undefined;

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

  // Ctrl/Cmd + Enter で送信、Escape で閉じる（centered のとき）
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        handleSubmit();
        return;
      }
      if (e.key === "Escape" && !submitting) {
        e.preventDefault();
        onClose();
      }
    },
    [handleSubmit, onClose, submitting]
  );

  if (variant === "centered") {
    // デスクトップ: バックドロップ + 中央カード。エディタの上にふわっと出る軽量入力。
    return (
      <div
        className={`fixed inset-0 ${DIALOG_LAYER} flex items-start justify-center bg-black/40 backdrop-blur-sm pt-[15vh] px-4`}
        onClick={() => { if (!submitting) onClose(); }}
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
              placeholder={t("memo.placeholder")}
              disabled={submitting}
              rows={5}
              className="w-full resize-none bg-transparent text-foreground text-base placeholder:text-muted-foreground/60 focus:outline-none disabled:opacity-50"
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
                <Send size={12} />
                {t("memo.new")}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // モバイル: 画面全体を占有するフルスクリーンモーダル
  return (
    <div className={`fixed inset-0 ${DIALOG_LAYER} flex flex-col bg-background`}>
      {/* ヘッダー */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border">
        <button
          onClick={onClose}
          disabled={submitting}
          className="p-1 rounded-md text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
        >
          <X size={20} />
        </button>
        <h2 className="text-sm font-semibold text-foreground">
          {t("memo.new")}
        </h2>
        <button
          onClick={handleSubmit}
          disabled={!text.trim() || submitting}
          className="p-1.5 rounded-md text-primary hover:bg-primary/10 transition-colors disabled:text-muted-foreground disabled:opacity-50"
        >
          <Send size={18} />
        </button>
      </div>

      {/* 付け先（ブロック・ノート・素材に付けるメモの場合のみ） */}
      {target && !detached && (
        <MemoTargetChip
          target={target}
          removable={targetRemovable}
          onRemove={() => setDetached(true)}
          disabled={submitting}
        />
      )}

      {/* テキストエリア */}
      <div className="flex-1 px-4 py-3">
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t("memo.placeholder")}
          disabled={submitting}
          className="w-full h-full resize-none bg-transparent text-foreground text-base placeholder:text-muted-foreground/60 focus:outline-none disabled:opacity-50"
        />
      </div>

      {/* フッターヒント */}
      <div className="px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] border-t border-border">
        <p className="text-[10px] text-muted-foreground text-center">
          {submitting ? t("memo.saving") : t("memo.hint")}
        </p>
      </div>
    </div>
  );
}
