// 本文に出てくる用語に薄い印を付け、押すと説明の小窓を出す（Storybook で見比べた試作）。
// エディタの中は term-mention-plugin と term-mention-hover で出し、小窓だけをここから使う。
import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { useT } from "../../i18n";
import { cn } from "../../lib/utils";
import { AnchoredPortal } from "../../ui/anchored-portal";
import { Button } from "../../ui/button";
import { findTermRanges, type Term } from "./find-term-ranges";

export type TermMentionVariant = "dotted" | "hover";

const TERM_POPOVER_WIDTH = 320;

/** 印の共通の見た目。文字として並ぶようにして、行の高さ・字間は変えない */
const MARK_BASE =
  "inline m-0 border-0 bg-transparent p-0 align-baseline [font:inherit] [letter-spacing:inherit] [color:inherit] " +
  "cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring " +
  "decoration-dotted decoration-1 underline-offset-4 decoration-muted-foreground/50";

const MARK_VARIANT: Record<TermMentionVariant, string> = {
  dotted: "underline",
  // その段落にマウスが載っている間だけ。マウスの無い端末と、小窓を開いている間は出したまま
  hover:
    "[:is(p,li,h1,h2,h3,h4,blockquote,td,[data-term-text]):hover_&]:underline " +
    "[@media(hover:none)]:underline aria-expanded:underline focus-visible:underline",
};

type Open = { termId: string; anchor: Element };

/** 押した印の近くに出す小窓の開閉 */
function useTermPopover(terms: Term[], onOpenTerm?: (termId: string) => void) {
  const [open, setOpen] = useState<Open | null>(null);
  const toggle = (termId: string, e: { currentTarget: HTMLElement }) => {
    const anchor = e.currentTarget;
    setOpen((prev) => (prev?.anchor === anchor ? null : { termId, anchor }));
  };
  const term = open ? terms.find((t) => t.id === open.termId) : undefined;
  const popover: ReactNode =
    open && term ? (
      <TermPopover
        key={term.id}
        term={term}
        anchor={open.anchor}
        onOpenTerm={onOpenTerm}
        onClose={() => setOpen(null)}
      />
    ) : null;
  return { openAnchor: open?.anchor ?? null, toggle, popover };
}

export function TermPopover({
  term,
  anchor,
  onOpenTerm,
  onMuteTerm,
  onClose,
  hover,
}: {
  term: Term;
  anchor: Element;
  onOpenTerm?: (termId: string) => void;
  /** 渡したときだけ「この語には印を付けない」を出す */
  onMuteTerm?: (termId: string) => void;
  onClose: () => void;
  /** マウスを載せて出すとき（エディタ内）。閉じ方は呼ぶ側が持ち、フォーカスは移さない */
  hover?: {
    boxRef: MutableRefObject<HTMLDivElement | null>;
    onPointerEnter: () => void;
    onPointerLeave: () => void;
  };
}) {
  const t = useT();
  const ownBoxRef = useRef<HTMLDivElement | null>(null);
  const boxRef = hover?.boxRef ?? ownBoxRef;
  const passive = !!hover;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // 閉じ方は MemoPopover に合わせる（Esc・外側クリック。起点の押下は起点側が開閉する）
  useEffect(() => {
    if (passive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      onCloseRef.current();
      (anchor as HTMLElement).focus({ preventScroll: true });
    };
    const onPointerDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Node | null;
      if (!target || boxRef.current?.contains(target) || anchor.contains(target)) return;
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    // 小窓は body の末尾に出るので、キーボードで「開く」へ進めるように入れ物へ移る。
    // 位置が決まるまでは非表示で focus できないので、次の描画まで待つ
    const raf = requestAnimationFrame(() => boxRef.current?.focus({ preventScroll: true }));
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [anchor, passive, boxRef]);

  return (
    <AnchoredPortal
      anchor={anchor}
      placement="bottom-start"
      containerRef={boxRef}
      role="dialog"
      aria-label={term.title}
      tabIndex={-1}
      data-test="termPopover"
      onPointerEnter={hover?.onPointerEnter}
      onPointerLeave={hover?.onPointerLeave}
      // 中を押してもエディタのカーソルを動かさない
      onMouseDown={hover ? (e) => e.preventDefault() : undefined}
      className="rounded-lg border border-border bg-popover text-popover-foreground shadow-lg outline-none"
      style={{ width: TERM_POPOVER_WIDTH }}
    >
      <div className="flex flex-col gap-2 p-4 text-left">
        <div className="text-xs text-muted-foreground">{t("termMention.topic")}</div>
        <div className="text-sm font-medium break-words">{term.title}</div>
        {term.excerpt && <p className="m-0 line-clamp-3 text-sm text-foreground">{term.excerpt}</p>}
        {(onOpenTerm || onMuteTerm) && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {onMuteTerm && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="font-normal text-muted-foreground"
                onClick={() => {
                  onMuteTerm(term.id);
                  onClose();
                }}
              >
                {t("termMention.mute")}
              </Button>
            )}
            {onOpenTerm && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onOpenTerm(term.id);
                  onClose();
                }}
              >
                {t("termMention.open")}
              </Button>
            )}
          </div>
        )}
      </div>
    </AnchoredPortal>
  );
}

export function TermMentionText({
  text,
  terms,
  variant = "dotted",
  excludeIds,
  onOpenTerm,
}: {
  text: string;
  terms: Term[];
  variant?: TermMentionVariant;
  excludeIds?: ReadonlySet<string>;
  onOpenTerm?: (termId: string) => void;
}) {
  const t = useT();
  const ranges = useMemo(() => findTermRanges(text, terms, { excludeIds }), [text, terms, excludeIds]);
  const { openAnchor, toggle, popover } = useTermPopover(terms, onOpenTerm);

  const parts: ReactNode[] = [];
  let last = 0;
  for (const r of ranges) {
    if (r.start > last) parts.push(text.slice(last, r.start));
    const term = terms.find((x) => x.id === r.termId)!;
    parts.push(
      // button は行の途中で折り返せず、語ごと次の行へ送られて行末が空く。
      // 文字と同じように折り返す span を、ボタンとして扱えるようにする
      <span
        key={r.start}
        role="button"
        tabIndex={0}
        className={cn(MARK_BASE, MARK_VARIANT[variant])}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          toggle(r.termId, e);
        }}
        aria-label={t("termMention.term", { title: term.title })}
        aria-haspopup="dialog"
        aria-expanded={openAnchor?.getAttribute("data-term-start") === String(r.start)}
        data-term-start={r.start}
        onClick={(e) => toggle(r.termId, e)}
      >
        {text.slice(r.start, r.end)}
      </span>,
    );
    last = r.end;
  }
  if (last < text.length) parts.push(text.slice(last));

  return (
    <span data-term-text>
      {parts}
      {popover}
    </span>
  );
}

/** 本文に印を出さない案: このノートに出てくる用語を、本文の下に小さく並べる */
export function TermMentionChips({
  texts,
  terms,
  excludeIds,
  onOpenTerm,
}: {
  texts: string[];
  terms: Term[];
  excludeIds?: ReadonlySet<string>;
  onOpenTerm?: (termId: string) => void;
}) {
  const t = useT();
  const { openAnchor, toggle, popover } = useTermPopover(terms, onOpenTerm);
  // 本文に出てくる順。同じ語は 1 つ
  const ids = new Set(
    texts.flatMap((text) => findTermRanges(text, terms, { excludeIds }).map((r) => r.termId)),
  );
  if (ids.size === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="text-xs text-muted-foreground">{t("termMention.inThisNote")}</div>
      <div className="flex flex-wrap gap-2">
        {[...ids].map((id) => {
          const term = terms.find((x) => x.id === id)!;
          return (
            <button
              key={id}
              type="button"
              className="cursor-pointer rounded-full border border-border bg-transparent px-2 py-1 text-xs text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t("termMention.term", { title: term.title })}
              aria-haspopup="dialog"
              aria-expanded={openAnchor?.getAttribute("data-term-id") === id}
              data-term-id={id}
              onClick={(e) => toggle(id, e)}
            >
              {term.title}
            </button>
          );
        })}
      </div>
      {popover}
    </div>
  );
}
