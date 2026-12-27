// 素材ページ右パネル「Memos」タブ上部の直接入力欄。
// - Enter は改行、⌘+Enter か右下のボタンで保存（複数行の欄はどこも同じ。ui/submit-control）
// - 送信後はクリアしてフォーカス維持 → 連投できる
// - 自動高さ拡張（auto + scrollHeight）
//
// IME 確定 Enter の誤送信対策は lib/ime-enter.ts の共通ガードに集約した
// （composition の ref 追跡 + isComposing / keyCode 229 + compositionend
// からの経過時間。WebKit のイベント順の詳細もそちらを参照）。
import type { MemoCreateResult } from "../mobile-capture/memo-create-result";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { StickyNote } from "lucide-react";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { useT } from "../../i18n";
import { isSubmitKey, SubmitIconButton, SubmitKeyHint, submitShortcut } from "../../ui/submit-control";
import { useMemoMention } from "../memo-connections/MemoMention";

// 既存の import 元を壊さないための再エクスポート（テスト・他 feature 向け）
export { shouldSubmitOnEnter, type EnterSubmitGuard } from "../../lib/ime-enter";

export type MemoComposerProps = {
  onSubmit: (text: string) => MemoCreateResult;
  /** プレースホルダー上書き（テスト・ストーリー用） */
  placeholder?: string;
  /** 表示した直後に入力欄へフォーカスを置く（小窓のように「書くために開く」場所で使う） */
  autoFocus?: boolean;
};

export function MemoComposer({ onSubmit, placeholder, autoFocus = false }: MemoComposerProps) {
  const t = useT();
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const { compositionHandlers, isImeKey } = useImeEnterGuard();
  const mention = useMemoMention({ text, setText, inputRef: ref });
  const [connectFailed, setConnectFailed] = useState(false);

  // 小窓は位置が決まるまで visibility:hidden で、その間は focus() が効かない。
  // 効くまで数フレームだけ試す
  useEffect(() => {
    if (!autoFocus) return;
    let raf = 0;
    let tries = 0;
    const tryFocus = () => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      if (document.activeElement !== el && tries++ < 10) raf = requestAnimationFrame(tryFocus);
    };
    tryFocus();
    return () => cancelAnimationFrame(raf);
  }, [autoFocus]);

  const adjustHeight = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  };

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setConnectFailed(false);
    try {
      const created = await onSubmit(trimmed);
      // メモは保存できている。つなげられなかったときだけ知らせる
      setConnectFailed(!(await mention.connectTo(created?.id)));
      mention.clear();
      setText("");
      requestAnimationFrame(() => {
        adjustHeight();
        ref.current?.focus();
      });
    } catch {
      // 保存に失敗した（onSubmit が reject した）。書いた文は消さずに残して、
      // 欄に戻ってすぐ送り直せるようにする。失敗の知らせは呼び出し側の役目
      // （右下のピルなど）で、ここでは握りつぶす（未処理の reject にしない）
      requestAnimationFrame(() => ref.current?.focus());
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeKey(e) || mention.handleKey(e)) return;
    if (!isSubmitKey(e)) return;
    e.preventDefault();
    void handleSubmit();
  };

  return (
    <div className="px-3 py-3 border-b border-border-subtle bg-surface">
      <div
        className="
          flex items-start gap-2
          rounded-lg border border-border-subtle bg-background
          px-2.5 py-1
          transition-all duration-200
          focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20
        "
      >
        <StickyNote
          size={14}
          className="mt-[7px] text-text-tertiary flex-shrink-0"
          aria-hidden
        />
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            mention.syncCaret();
            adjustHeight();
          }}
          onKeyDown={handleKeyDown}
          {...compositionHandlers}
          {...mention.inputProps}
          placeholder={placeholder ?? t(mention.enabled ? "memo.composerPlaceholderMention" : "memo.composerPlaceholder")}
          rows={1}
          disabled={submitting}
          className="
            flex-1 min-w-0 resize-none border-0 outline-none bg-transparent py-1
            text-xs leading-relaxed text-foreground
            placeholder:text-text-tertiary
            disabled:opacity-60
          "
          style={{ fontFamily: "inherit", overflowY: "auto" }}
        />
        <SubmitIconButton
          label={t("common.save")}
          disabled={submitting || text.trim() === ""}
          onClick={() => void handleSubmit()}
        />
      </div>
      <SubmitKeyHint className="mt-1 block">{t("memo.hintDesktop", { shortcut: submitShortcut() })}</SubmitKeyHint>
      {mention.view}
      {connectFailed && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {t("memoMention.connectFailed")}
        </p>
      )}
    </div>
  );
}
