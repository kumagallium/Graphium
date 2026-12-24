// ノートの目次。本文の列の右端に細い線を並べ、マウスを載せる（またはフォーカスする）と
// 見出しの一覧が開く。ふだんは線だけなので、本文の邪魔をしない。
//
// 見た目だけの部品。見出しの集め方・今いる節の判定・移動は呼ぶ側が持つ。

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ListChecks } from "lucide-react";
import { cn } from "@/lib/utils";

export type NoteTocItem = {
  /** 見出し・ステップのブロックの id */
  id: string;
  text: string;
  level: 1 | 2 | 3;
  /** ステップの行。省くと見出し */
  kind?: "heading" | "step";
  /** ステップの番号。題が既定の「ステップ N」のときは渡さない（番号を重ねて読ませない） */
  stepNumber?: number | null;
};

type NoteTocRailProps = {
  items: NoteTocItem[];
  /** 今いる節の見出し */
  activeId?: string | null;
  onSelect: (id: string) => void;
  /** 読み上げ用の名前（「目次」） */
  label: string;
  /** 題の無い見出し・ステップに出す文字 */
  untitledLabel: string;
  /** 初めから開いておく（Storybook 用） */
  defaultOpen?: boolean;
  className?: string;
};

/** 線の長さ。段が深いほど短い */
const DASH_WIDTH = { 1: "w-4", 2: "w-3", 3: "w-2" } as const;
/** 一覧の字下げ */
const INDENT = { 1: "pl-2", 2: "pl-5", 3: "pl-8" } as const;
/** ステップの番号の色。エディタのステップの帯（app.css の --gph-step-activity-ink）と同じ式 */
const STEP_INK = "color-mix(in oklab, var(--color-label-activity) 65%, var(--color-foreground))";
const STEP_TINT = "color-mix(in oklab, var(--color-label-activity) 16%, transparent)";
/** マウスが離れてから閉じるまで（線と一覧のあいだを渡る間に閉じないように） */
const CLOSE_DELAY_MS = 150;
/** 線として並べる上限。超えた分は一覧でだけ見せる */
const MAX_DASHES = 28;
/** 一覧と画面の端のあいだに残す余白 */
const VIEWPORT_MARGIN = 16;

export function NoteTocRail({
  items,
  activeId = null,
  onSelect,
  label,
  untitledLabel,
  defaultOpen = false,
  className,
}: NoteTocRailProps) {
  const [open, setOpen] = useState(defaultOpen);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const activeRowRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);

  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const openNow = () => {
    cancelClose();
    setOpen(true);
  };
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };
  useEffect(() => cancelClose, []);

  // 一覧は画面に入るだけ伸ばす。下にはみ出すなら上へずらし、それでも入らないときだけ中でスクロールする
  const [fit, setFit] = useState<{ top: number; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) {
      setFit(null);
      return;
    }
    const place = () => {
      const root = rootRef.current;
      const nav = navRef.current;
      if (!root || !nav) return;
      const maxHeight = Math.max(120, window.innerHeight - VIEWPORT_MARGIN * 2);
      const height = Math.min(nav.scrollHeight + 2, maxHeight);
      const rootTop = root.getBoundingClientRect().top;
      const overflow = rootTop + height - (window.innerHeight - VIEWPORT_MARGIN);
      const top = overflow > 0 ? Math.max(-overflow, VIEWPORT_MARGIN - rootTop) : 0;
      setFit({ top, maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, items.length]);

  // 開いたら、今いる節が一覧の中に見えるようにする（スクロールが要るときだけ効く）
  useEffect(() => {
    if (open && fit) activeRowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, fit]);

  if (items.length === 0) return null;

  // 線が多すぎるときは間引く（今いる節は必ず残す）
  const step = Math.ceil(items.length / MAX_DASHES);
  const dashes = items.filter((item, i) => i % step === 0 || item.id === activeId);

  return (
    <div
      ref={rootRef}
      className={cn("relative inline-flex justify-end", className)}
      onMouseEnter={openNow}
      onMouseLeave={closeSoon}
      onBlur={(e) => {
        if (!rootRef.current?.contains(e.relatedTarget as Node | null)) closeSoon();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          cancelClose();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onFocus={openNow}
        onClick={openNow}
        className={cn(
          "flex flex-col items-end gap-2 rounded-md px-1.5 py-2",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          // 開いている間は一覧が上に重なる。visibility で隠すとフォーカスを失って閉じるので、透明にするだけ
          open && "opacity-0",
        )}
      >
        {dashes.map((item) => (
          <span
            key={item.id}
            aria-hidden="true"
            className={cn(
              "block h-0.5 rounded-full transition-colors duration-200",
              DASH_WIDTH[item.level],
              item.id === activeId ? "bg-primary" : "bg-muted-foreground/40",
            )}
          />
        ))}
      </button>

      {open && (
        <nav
          ref={navRef}
          aria-label={label}
          style={{ top: fit?.top ?? 0, maxHeight: fit?.maxHeight }}
          className={cn(
            "absolute right-0 z-20 w-60 overflow-y-auto",
            "rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg",
          )}
        >
          {items.map((item, index) => {
            const active = item.id === activeId;
            // ステップの中の見出しは、ステップの題（番号の右）にそろえて字下げする
            let parent: NoteTocItem | undefined;
            for (let i = index - 1; i >= 0 && !parent; i--) {
              if (items[i].level < item.level) parent = items[i];
            }
            const underStep = item.kind !== "step" && parent?.kind === "step";
            return (
              <button
                key={item.id}
                ref={active ? activeRowRef : undefined}
                type="button"
                aria-current={active ? "location" : undefined}
                onClick={() => onSelect(item.id)}
                className={cn(
                  "flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left transition-colors duration-200",
                  "hover:bg-accent hover:text-accent-foreground",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  INDENT[item.level],
                  active ? "font-medium text-primary" : "text-muted-foreground",
                )}
              >
                {item.kind === "step" && (
                  // エディタのステップと同じ番号（無ければアイコン）を、同じ色の丸い札で出す。
                  // 素の数字だと、見出しに自分で付けた番号（「3. 分析」）の続きに見える
                  <span
                    aria-hidden="true"
                    className="inline-grid h-4 min-w-4 flex-none place-items-center rounded-full px-1 text-[10px] font-medium leading-none tabular-nums"
                    style={{ color: STEP_INK, background: STEP_TINT }}
                  >
                    {item.stepNumber != null ? item.stepNumber : <ListChecks size={10} strokeWidth={2.5} />}
                  </span>
                )}
                <span className={cn("min-w-0 truncate", underStep && "pl-2.5")}>{item.text.trim() || untitledLabel}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
