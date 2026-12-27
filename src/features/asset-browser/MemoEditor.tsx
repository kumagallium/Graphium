// 書いたメモをその場で書き直す欄。右パネルの一覧（素材・ノート・別ウィンドウ）と
// メモのサイドピークで同じものを使う。
//
// - キーは書く欄（MemoComposer）と同じ: Enter で改行、⌘+Enter で保存。Esc で取り消し
// - 保存に失敗した（onEdit が reject した）ときは、書いた文を残したまま欄の下で知らせる
// - 出典の行（「— 素材名」）は欄に入れず、保存のときに元のまま付け直す。以前のメモは
//   この行で素材とつながっているので、書き直しで消えると素材の一覧から外れてしまう

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/ui/button";
import { useImeEnterGuard } from "../../hooks/use-ime-enter-guard";
import { useT } from "../../i18n";
import { isSubmitKey, SubmitKeyHint, submitShortcut } from "../../ui/submit-control";
import { useMemoMention } from "../memo-connections/MemoMention";
import { splitMemoBody } from "./memo-body";

/** メモを書き直す。保存に失敗したら reject する */
export type EditMemoHandler = (memoId: string, newText: string) => void | Promise<void>;

/** 書き直し中のメモ。書きかけを失わないよう、複数を同時に開ける */
export function useMemoEditing() {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set());
  const start = useCallback((id: string) => setIds((prev) => new Set(prev).add(id)), []);
  const stop = useCallback((id: string) => {
    setIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);
  return { isEditing: (id: string) => ids.has(id), start, stop };
}

const MAX_HEIGHT = 320;

export function MemoEditor({
  memo,
  onEdit,
  onClose,
}: {
  memo: { id: string; text: string };
  onEdit: EditMemoHandler;
  /** 保存した・取り消した・変えずに終えたとき */
  onClose: () => void;
}) {
  const t = useT();
  // 開いた時点の本文から始める（書いている途中に索引が読み直されても上書きしない）
  const [{ body, sourceLine }] = useState(() => splitMemoBody(memo.text));
  const [text, setText] = useState(body);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<"save" | "connect" | null>(null);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const { compositionHandlers, isImeKey } = useImeEnterGuard();
  const mention = useMemoMention({ text, setText, inputRef: ref, memoId: memo.id });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  // 開いたら末尾にカーソルを置く
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const trimmed = text.trim();
  const savedBody = useRef(body.trim());
  const save = async () => {
    if (!trimmed || saving) return;
    const changed = trimmed !== savedBody.current;
    if (!changed && !mention.hasLinks) {
      onClose();
      return;
    }
    setSaving(true);
    setFailed(null);
    if (changed) {
      try {
        await onEdit(memo.id, sourceLine ? `${trimmed}\n\n${sourceLine}` : trimmed);
        savedBody.current = trimmed;
      } catch {
        setSaving(false);
        setFailed("save");
        return;
      }
    }
    // つなげられなかったら欄を開いたまま相手を残す（もう一度「保存」でやり直せる）
    if (await mention.connectTo(memo.id)) onClose();
    else {
      setSaving(false);
      setFailed("connect");
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!isImeKey(e) && mention.handleKey(e)) return;
    if (e.key === "Escape") {
      // 素材の全画面・サイドピークは Esc で閉じる。書き直しの取り消しでは閉じさせない
      e.stopPropagation();
      if (!isImeKey(e) && !saving) onClose();
      return;
    }
    if (!isSubmitKey(e) || isImeKey(e)) return;
    e.preventDefault();
    void save();
  };

  return (
    // カードのクリック（ブロックのハイライト）と混線させない
    <div data-test="memoEditor" onClick={(e) => e.stopPropagation()} style={{ cursor: "auto" }}>
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          mention.syncCaret();
        }}
        onKeyDown={handleKeyDown}
        {...compositionHandlers}
        {...mention.inputProps}
        aria-label={t("memo.edit")}
        rows={1}
        readOnly={saving}
        className="
          block w-full resize-none rounded-md border border-border-subtle bg-background
          px-2 py-1.5 text-foreground outline-none
          focus:border-ring focus:ring-2 focus:ring-ring/20
        "
        style={{ font: "inherit", lineHeight: "inherit", overflowY: "auto" }}
      />
      {mention.view}
      {sourceLine && (
        <p style={{ margin: "4px 0 0", fontSize: 11, color: "var(--color-text-tertiary)", fontStyle: "italic" }}>
          {sourceLine}
        </p>
      )}
      {failed && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {t(failed === "connect" ? "memoMention.connectFailed" : "memo.saveFailed")}
        </p>
      )}
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <SubmitKeyHint className="mr-auto">{t("memo.hintDesktop", { shortcut: submitShortcut() })}</SubmitKeyHint>
        <Button type="button" variant="ghost" size="sm" className="h-7 px-2.5" disabled={saving} onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-7 px-2.5"
          disabled={!trimmed || saving}
          onClick={() => void save()}
        >
          {t("common.save")}
        </Button>
      </div>
    </div>
  );
}
