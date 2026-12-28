// エディタの中の用語の印にマウスを載せると、説明の小窓を出す。
// 押してもカーソルが置かれるだけ（編集の邪魔をしない）。小窓はフォーカスを奪わない。
import { useEffect, useRef, useState } from "react";
import type { Term } from "./find-term-ranges";
import { TERM_MENTION_CLASS } from "./term-mention-plugin";
import { TermPopover } from "./term-mention-text";

/** 既存のヒント（ui/tooltip.ts）と同じ待ち */
const OPEN_DELAY_MS = 500;
/** 印と小窓の間を移る間は閉じない */
const CLOSE_DELAY_MS = 150;
const MARK_SELECTOR = `.${TERM_MENTION_CLASS}[data-term-id]`;

type Open = { termId: string; anchor: Element; excerpt?: string };

export function TermMentionHoverLayer({
  root,
  terms,
  loadExcerpt,
  onOpenTerm,
  onMuteTerm,
}: {
  /** エディタの入れ物 */
  root: HTMLElement | null;
  terms: Term[];
  loadExcerpt?: (termId: string) => Promise<string | null>;
  onOpenTerm?: (termId: string) => void;
  onMuteTerm?: (termId: string) => void;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const loadRef = useRef(loadExcerpt);
  loadRef.current = loadExcerpt;

  const cancelOpen = () => {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current);
    openTimer.current = null;
  };
  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const close = () => {
    cancelOpen();
    cancelClose();
    setOpen(null);
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(null), CLOSE_DELAY_MS);
  };

  // 印の上の出入り（入れ物で受ける）。マウスだけ（タッチでは出さない）
  useEffect(() => {
    if (!root) return;
    const markOf = (target: EventTarget | null) =>
      target instanceof Element ? target.closest(MARK_SELECTOR) : null;
    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.buttons !== 0) return;
      const mark = markOf(e.target);
      if (!mark) return;
      cancelClose();
      cancelOpen();
      openTimer.current = window.setTimeout(() => {
        openTimer.current = null;
        const termId = mark.getAttribute("data-term-id");
        if (!termId || !mark.isConnected) return;
        setOpen((prev) => (prev?.anchor === mark ? prev : { termId, anchor: mark }));
      }, OPEN_DELAY_MS);
    };
    const onOut = (e: PointerEvent) => {
      const mark = markOf(e.target);
      if (!mark || mark.contains(e.relatedTarget as Node | null)) return;
      cancelOpen();
      scheduleClose();
    };
    // 押したら（カーソルを置く・選択を始める）出さない
    const onDown = () => close();
    root.addEventListener("pointerover", onOver);
    root.addEventListener("pointerout", onOut);
    root.addEventListener("pointerdown", onDown);
    return () => {
      root.removeEventListener("pointerover", onOver);
      root.removeEventListener("pointerout", onOut);
      root.removeEventListener("pointerdown", onDown);
      close();
    };
    // 中の関数は ref と setState だけを触るので、付け直しは入れ物が変わったときだけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  const anchor = open?.anchor ?? null;
  const termId = open?.termId ?? null;

  // 開いている間の閉じ方と、抜き出しの読み込み
  useEffect(() => {
    if (!anchor || !termId) return;
    const inBox = (target: EventTarget | null) =>
      target instanceof Node && !!boxRef.current?.contains(target);
    const onKeyDown = (e: KeyboardEvent) => {
      // 日本語の変換中のキーでは何もしない
      if (e.isComposing) return;
      if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      if (e.key !== "Escape" && inBox(e.target)) return;
      close();
    };
    const onScroll = (e: Event) => {
      if (!inBox(e.target)) close();
    };
    const onDown = (e: Event) => {
      if (!inBox(e.target)) close();
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("mousedown", onDown, true);
    // ProseMirror が印の span を作り直したら、基準が無くなるので閉じる
    const observer = root
      ? new MutationObserver(() => {
          if (!anchor.isConnected) close();
        })
      : null;
    observer?.observe(root!, { childList: true, subtree: true });

    let alive = true;
    void loadRef.current?.(termId).then(
      (excerpt) => {
        if (alive && excerpt) setOpen((prev) => (prev?.anchor === anchor ? { ...prev, excerpt } : prev));
      },
      () => {
        // 取れなかったら題だけ
      },
    );
    return () => {
      alive = false;
      observer?.disconnect();
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("mousedown", onDown, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, termId, root]);

  const term = open ? terms.find((t) => t.id === open.termId) : undefined;
  if (!open || !term) return null;
  return (
    <TermPopover
      key={term.id}
      term={{ ...term, excerpt: open.excerpt }}
      anchor={open.anchor}
      onOpenTerm={onOpenTerm}
      onMuteTerm={onMuteTerm}
      onClose={close}
      hover={{ boxRef, onPointerEnter: cancelClose, onPointerLeave: scheduleClose }}
    />
  );
}
