// どのアプリからでもメモの窓の中身。入力欄だけを出す（ノートの題や過去のメモは出さない）。
// 書いた文は、保存できたと返るまで消さない。

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Send } from "lucide-react";
import { useT } from "../../i18n";
import { formatShortcut } from "../../lib/shortcut-label";
import { loadDraft, newDraft, saveDraft } from "./draft";

/** 保存できたことを見せてから隠すまで */
export const SAVED_HOLD_MS = 500;

type Status = "idle" | "saving" | "saved" | "failed";

export type QuickMemoWindowProps = {
  /** メインに保存を頼む。true = 保存できた */
  submit: (id: string, text: string) => Promise<boolean>;
  /** 窓を隠す */
  hide: () => void;
};

export function QuickMemoWindow({ submit, hide }: QuickMemoWindowProps) {
  const t = useT();
  const [draft, setDraft] = useState(loadDraft);
  const [status, setStatus] = useState<Status>("idle");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // 続けて押されても 2 回送らない（state は次の描画まで変わらない）
  const busyRef = useRef(false);

  useEffect(() => {
    const focus = () => inputRef.current?.focus();
    focus();
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, []);

  useEffect(() => saveDraft(draft), [draft]);

  const onChange = useCallback((text: string) => {
    setDraft((d) => ({ ...d, text }));
    setStatus("idle");
  }, []);

  const handleSubmit = useCallback(async () => {
    const text = draft.text.trim();
    if (!text || busyRef.current) return;
    busyRef.current = true;
    setStatus("saving");
    let ok = false;
    try {
      ok = await submit(draft.id, text);
    } catch (e) {
      console.error("[quick-memo] submit failed", e);
    }
    if (!ok) {
      busyRef.current = false;
      setStatus("failed");
      return;
    }
    setDraft(newDraft());
    setStatus("saved");
    setTimeout(() => {
      busyRef.current = false;
      setStatus("idle");
      hide();
    }, SAVED_HOLD_MS);
  }, [draft, submit, hide]);

  const onKeyDown = (e: KeyboardEvent) => {
    // 変換中の Enter / Esc は変換の操作
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSubmit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      // 保存した直後は、まもなく自分で隠れる（二重に隠すと、開き直した窓まで閉じる）
      if (status !== "saved") hide();
    }
  };

  const locked = status === "saving" || status === "saved";
  return (
    <div className="flex h-screen flex-col bg-background text-foreground" onKeyDown={onKeyDown}>
      <textarea
        ref={inputRef}
        value={draft.text}
        readOnly={locked}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("memo.placeholder")}
        aria-label={t("memo.new")}
        className="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 text-base placeholder:text-muted-foreground/60 focus:outline-none"
      />
      <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/30 px-4 py-2">
        <p
          role="status"
          className={`text-xs ${status === "failed" ? "text-destructive" : "text-muted-foreground"}`}
        >
          {status === "saving"
            ? t("quickMemo.saving")
            : status === "saved"
              ? t("quickMemo.saved")
              : status === "failed"
                ? t("quickMemo.failed")
                : t("quickMemo.hint", { shortcut: formatShortcut(["mod", "Enter"], { macSeparator: "+" }) })}
        </p>
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={!draft.text.trim() || locked}
          className="flex shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send size={12} />
          {t("quickMemo.save")}
        </button>
      </div>
    </div>
  );
}
