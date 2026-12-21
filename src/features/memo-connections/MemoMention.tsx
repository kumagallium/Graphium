// メモを書く欄・書き直す欄の「@」。過去のメモやノートを選び、保存したときにそのメモとつなげる。
//
// - 選んだ相手は本文に埋め込まず、欄の下に小さく並べる（メモには題が無く、本文に入れると読みにくい）
// - 記録先は「つなげる」と同じ（memo-connection-store）。相手の側からも見える
// - Enter が「選ぶ」になるのは候補が出ている間だけ。Esc は候補だけを閉じる
// - 候補は欄のすぐ下に流し込みで出す（小窓の外へ浮かせると、外側クリックとみなされて小窓が閉じる）

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Bot, FileText, Spline, StickyNote, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n";
import { useMemoConnectSources } from "./connect-sources";
import { findMemoMention, searchMemoConnectTargets, type MemoConnectTarget } from "./connect-targets";
import { connectMemo, noteConnectionId } from "./memo-connection-store";

const KIND_ICON = { memo: StickyNote, note: FileText, knowledge: Bot } as const;
const KIND_GROUP = {
  memo: "memoMention.groupMemos",
  note: "memoMention.groupNotes",
  knowledge: "mention.groupKnowledge",
} as const;

export function useMemoMention({
  text,
  setText,
  inputRef,
  memoId,
}: {
  text: string;
  setText: (text: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** 書き直しているメモ。自分自身と、付け先のノートは候補に出さない */
  memoId?: string;
}) {
  const t = useT();
  const sources = useMemoConnectSources();
  const listId = useId();
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  // Esc で閉じた @ の位置。その @ を打ち終えるまで出し直さない
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [links, setLinks] = useState<MemoConnectTarget[]>([]);
  const activeRef = useRef<HTMLButtonElement | null>(null);

  const token = sources && focused ? findMemoMention(text, caret) : null;
  const start = token?.start ?? null;
  const query = token?.query ?? "";
  const items = useMemo(() => {
    if (!sources || start === null) return [];
    const exclude = new Set(links.map((l) => l.id));
    if (memoId) {
      exclude.add(memoId);
      // 付け先のノートとは、もう結び付いている
      const attached = sources.captureIndex?.captures.find((c) => c.id === memoId)?.sourceNote?.fileId;
      if (attached) exclude.add(noteConnectionId(attached));
    }
    return searchMemoConnectTargets(query, sources, exclude);
  }, [sources, start, query, links, memoId]);
  const open = items.length > 0 && start !== dismissedAt;
  const activeIndex = Math.min(active, items.length - 1);

  useEffect(() => setActive(0), [query, start]);
  useEffect(() => {
    if (start === null) setDismissedAt(null);
  }, [start]);
  useEffect(() => {
    if (open) activeRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIndex]);

  const pick = (target: MemoConnectTarget) => {
    if (start === null) return;
    // 打った「@…」は消す（相手は下に並ぶ）
    setText(text.slice(0, start) + text.slice(caret));
    setCaret(start);
    setLinks((prev) => [...prev, target]);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(start, start);
    });
  };

  /** 候補が出ている間のキー。扱ったら true（変換中のキーは呼び出し側が先に除く） */
  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + items.length) % items.length);
    } else if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
      pick(items[activeIndex]);
    } else if (e.key === "Escape") {
      setDismissedAt(start);
    } else return false;
    e.preventDefault();
    // 小窓・全画面の Esc に届かせない
    e.stopPropagation();
    return true;
  };

  const syncCaret = () => setCaret(inputRef.current?.selectionStart ?? 0);

  const view: ReactNode = (
    <>
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={t("memoMention.listLabel")}
          data-test="memoMentionList"
          className="mt-1.5 max-h-60 overflow-y-auto rounded-md border border-border bg-popover py-1 text-popover-foreground"
          // 押しても書く欄のフォーカスを失わない
          onMouseDown={(e) => e.preventDefault()}
        >
          {items.map((item, i) => {
            const Icon = KIND_ICON[item.kind];
            return (
              <div key={item.id} role="presentation">
                {(i === 0 || items[i - 1].kind !== item.kind) && (
                  <div className="px-2.5 pt-1.5 pb-0.5 text-[10px] font-semibold text-text-tertiary">{t(KIND_GROUP[item.kind])}</div>
                )}
                <button
                  ref={i === activeIndex ? activeRef : undefined}
                  id={`${listId}-${i}`}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === activeIndex}
                  className={cn("flex w-full items-start gap-1.5 px-2.5 py-1 text-left text-xs", i === activeIndex && "bg-accent text-accent-foreground")}
                  onMouseMove={() => setActive(i)}
                  onClick={() => pick(item)}
                >
                  <Icon size={12} className="mt-0.5 shrink-0 text-text-tertiary" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{item.label}</span>
                    {item.sub && <span className="block truncate text-[10px] text-text-tertiary">{item.sub}</span>}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
      {links.length > 0 && (
        <div data-test="memoMentionLinks" className="mt-1.5 flex flex-wrap gap-1">
          {links.map((l) => (
            <span
              key={l.id}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-border-subtle py-px pl-1.5 pr-0.5 text-[10px] text-text-secondary"
            >
              <Spline size={9} className="shrink-0" aria-hidden />
              <span className="truncate" title={l.label}>{l.label}</span>
              <button
                type="button"
                aria-label={t("memoMention.removeLink", { text: l.label })}
                className="shrink-0 rounded-full p-0.5 text-text-tertiary hover:text-foreground"
                onClick={() => setLinks((prev) => prev.filter((x) => x.id !== l.id))}
              >
                <X size={9} />
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  );

  return {
    /** @ が使える場所か */
    enabled: sources !== null,
    hasLinks: links.length > 0,
    handleKey,
    view,
    /** 書く欄に付ける属性 */
    inputProps: {
      onSelect: syncCaret,
      onFocus: () => {
        setFocused(true);
        syncCaret();
      },
      onBlur: () => setFocused(false),
      "aria-controls": open ? listId : undefined,
      "aria-activedescendant": open ? `${listId}-${activeIndex}` : undefined,
    },
    syncCaret,
    clear: () => setLinks([]),
    /** 選んだ相手とメモをつなげる。相手が無ければ何もせず true。失敗は false */
    connectTo: async (id: string | undefined): Promise<boolean> => {
      if (links.length === 0) return true;
      if (!id) return false;
      return connectMemo(id, links.map((l) => l.id), "mention");
    },
  };
}
