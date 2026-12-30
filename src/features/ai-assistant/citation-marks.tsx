// 回答の引用の見た目: 本文の番号 [1]・乗せると出る小窓（AI に渡した文）・末尾の参考一覧。
//
// 小窓に出すのは「AI に渡した文」。AI がどの行を根拠にしたかは分からないので、
// 印を付けた行は「この答えに近い行」とだけ書く。

import { useCallback, useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowUpRight, BadgeCheck, Bot, FileText, Paperclip, Users } from "lucide-react";
import { AnchoredPortal } from "../../ui/anchored-portal";
import { useT } from "../../i18n";
import type { CitationMarkInfo, CitationReference } from "./answer-citations";

/** 参照先の種類を示す線の印（素材・ノート・共有・ナレッジ） */
function SourceIcon({ target }: { target: string }) {
  const Icon = target.startsWith("asset:") ? Paperclip : target.startsWith("note:") ? FileText : target.startsWith("shared:") ? Users : Bot;
  return <Icon size={12} aria-hidden className="mr-1 inline-block shrink-0 align-[-2px]" />;
}

/** 開き方。開けないもの（消したノートなど）は open が null */
export type CitationTarget = { ref?: string; trusted: boolean; open: (() => void) | null };

const OPEN_DELAY_MS = 200;
const CLOSE_DELAY_MS = 200;

function TrustedMark() {
  const t = useT();
  return (
    <span role="img" aria-label={t("trust.trustedSource")} data-tooltip={t("trust.trustedSource")} data-testid="source-link-trusted" className="inline-flex shrink-0 text-primary">
      <BadgeCheck size={11} aria-hidden />
    </span>
  );
}

/** 断片の行。見出しの記号は出さず、太さで見せる */
function PassageLines({ text, line }: { text: string; line: number }) {
  return (
    <>
      {text.split("\n").map((raw, i) => {
        const heading = /^#{1,6}\s+/.test(raw);
        const shown = raw.replace(/^#{1,6}\s+/, "");
        if (!shown.trim()) return null;
        return (
          <p key={i} className={heading ? "font-semibold" : ""}>
            {i === line ? <mark data-testid="citation-near-line" className="rounded-sm bg-[var(--amber-soft)] px-0.5 text-foreground">{shown}</mark> : shown}
          </p>
        );
      })}
    </>
  );
}

export function CitationMark({ mark, target }: { mark: CitationMarkInfo; target: CitationTarget }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  /** 直前に押したのが指・ペンか（1 回目は小窓だけ出す） */
  const touch = useRef(false);
  /** 押した・Esc で閉じたあと、マウスが離れるまでは出し直さない */
  const dismissed = useRef(false);
  const popupId = useId();

  const later = (next: boolean, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), ms);
  };
  const now = (next: boolean) => {
    window.clearTimeout(timer.current);
    setOpen(next);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // 長い文では、近い行が見える所まで送っておく（画面のほうは動かさない）
  const showNearLine = useCallback((box: HTMLDivElement | null) => {
    const near = box?.querySelector("mark");
    if (box && near) box.scrollTop += near.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const at = e.target as Node;
      if (buttonRef.current?.contains(at) || popupRef.current?.contains(at)) return;
      now(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      dismissed.current = true;
      now(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const openSource = () => {
    dismissed.current = true;
    now(false);
    target.open?.();
  };
  const hovering = useRef(false);
  const hover = {
    // enter でなく move で見る。画面のほうが動いて番号がマウスの下に来ただけのときは出さない
    onPointerMove: (e: ReactPointerEvent) => {
      if (e.pointerType !== "mouse" || hovering.current || dismissed.current) return;
      hovering.current = true;
      later(true, OPEN_DELAY_MS);
    },
    onPointerLeave: (e: ReactPointerEvent) => {
      if (e.pointerType !== "mouse") return;
      hovering.current = false;
      dismissed.current = false;
      later(false, CLOSE_DELAY_MS);
    },
  };

  return (
    <>
      {/* 番号だけが次の行に落ちないよう、前の文字とつなぐ */}
      {"\u2060"}
      <button
        ref={buttonRef}
        type="button"
        data-testid="citation-mark"
        aria-label={t("aiChat.cite.mark", { n: String(mark.number), title: mark.title })}
        aria-describedby={open ? popupId : undefined}
        {...hover}
        onPointerDown={(e) => {
          touch.current = e.pointerType !== "mouse";
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) now(true);
        }}
        onBlur={() => later(false, CLOSE_DELAY_MS)}
        onClick={(e) => {
          // リンクの中にあっても、リンク先は開かない
          e.preventDefault();
          e.stopPropagation();
          const byTouch = touch.current;
          touch.current = false;
          if (byTouch || !target.open) now(byTouch ? !open : true);
          else openSource();
        }}
        className="relative inline rounded px-px align-super text-[0.72em] font-medium leading-none tabular-nums text-primary after:absolute after:-inset-x-0.5 after:-inset-y-1.5 after:content-[''] hover:bg-primary/10 hover:underline"
      >
        [{mark.number}]
      </button>
      {open && (
        <AnchoredPortal
          anchor={buttonRef.current}
          containerRef={popupRef}
          id={popupId}
          role="tooltip"
          data-testid="citation-popup"
          {...hover}
          className="w-80 max-w-[calc(100vw-16px)] rounded-lg border border-border bg-popover p-3 text-left text-xs leading-relaxed text-popover-foreground shadow-lg"
        >
          <div className="flex items-start gap-1 font-semibold">
            <span aria-hidden className="shrink-0"><SourceIcon target={target.ref ?? ""} /></span>
            <span className="min-w-0 break-words">{mark.title}</span>
            {target.trusted && <TrustedMark />}
          </div>
          {mark.passage ? (
            <>
              <p className="mt-1.5 text-muted-foreground">{t(mark.line >= 0 ? "aiChat.cite.givenNear" : "aiChat.cite.given")}</p>
              <div ref={showNearLine} className="mt-1 max-h-44 space-y-1 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-border pl-2">
                <PassageLines text={mark.passage.text} line={mark.line} />
              </div>
            </>
          ) : (
            <p className="mt-1.5 text-muted-foreground">{t("aiChat.cite.noPassage")}</p>
          )}
          {target.open ? (
            <button type="button" onClick={openSource} className="mt-2 inline-flex items-center gap-1 rounded px-1.5 py-1 -ml-1.5 font-medium text-primary hover:bg-primary/10">
              <ArrowUpRight size={12} aria-hidden />
              {t(opensAtPlace(target.ref, mark) ? "aiChat.cite.openPlace" : "aiChat.cite.open")}
            </button>
          ) : (
            <p className="mt-2 text-muted-foreground">{t("aiChat.cite.cannotOpen")}</p>
          )}
        </AnchoredPortal>
      )}
    </>
  );
}

/** 開いたときに、渡した文の所まで送れるか（素材と共有は、開くだけ） */
export function opensAtPlace(ref: string | undefined, mark: Pick<CitationMarkInfo, "passage">): boolean {
  return !!mark.passage && !!ref && !ref.startsWith("asset:") && !ref.startsWith("shared:");
}

export function CitationReferences({ references, targetOf }: { references: CitationReference[]; targetOf: (r: CitationReference) => CitationTarget }) {
  const t = useT();
  const headingId = useId();
  if (references.length === 0) return null;
  return (
    <section aria-labelledby={headingId} data-testid="citation-references" className="mt-2 border-t border-border pt-2 text-xs">
      <h4 id={headingId} className="font-medium text-muted-foreground">{t("aiChat.cite.references")}</h4>
      <ol className="mt-1 space-y-0.5 pointer-coarse:space-y-1">
        {references.map((r) => {
          const target = targetOf(r);
          const title = (
            <>
              <SourceIcon target={target.ref ?? ""} />
              {r.title}
            </>
          );
          return (
            <li key={r.number} className="flex items-start gap-1.5">
              <span className="shrink-0 py-0.5 tabular-nums text-muted-foreground pointer-coarse:py-2">[{r.number}]</span>
              <span className={`min-w-0 break-words ${target.open ? "" : "py-0.5 pointer-coarse:py-2"}`}>
                {target.open ? (
                  <button type="button" onClick={target.open} className="py-0.5 text-left text-primary underline-offset-2 hover:underline pointer-coarse:min-w-8 pointer-coarse:py-2">{title}</button>
                ) : title}
                {target.trusted && <span className="ml-1 inline-flex align-middle"><TrustedMark /></span>}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
