// ノートの目次をエディタにつなぐ。本文の枠（スクロールする器）の右上に貼り付き、
// 見出しが 3 つ以上のノートでだけ出る。設定もメニューの入口も持たない。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMediaQuery } from "../../hooks/use-media-query";
import { useT } from "../../i18n";
import { NoteTocRail, type NoteTocItem } from "./NoteTocRail";
import { collectTocItems, revealHeading, sameTocItems, TOC_MIN_HEADINGS } from "./headings";

/** 見出しがこの距離まで枠の上端に近づいたら「今いる節」にする */
const ACTIVE_OFFSET = 32;
/** 移ったとき、見出しの上に残す余白 */
const JUMP_OFFSET = 16;
/** 本文を打っている間の集め直しをまとめる */
const COLLECT_DELAY_MS = 200;
/** 利用者が自分で本文を送った合図 */
const UNPIN_EVENTS = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

type NoteTocProps = {
  editor: any;
  /** 本文をスクロールする器（data-note-root の要素） */
  paneEl: HTMLElement | null;
  /** 出してよい広さ・端末か */
  enabled: boolean;
};

function headingEl(paneEl: HTMLElement, id: string): HTMLElement | null {
  return paneEl.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"][data-node-type="blockOuter"]`);
}

/** いま読んでいる節の見出し。枠の上端を過ぎた最後の見出し（畳まれて見えないものは飛ばす） */
export function findActiveHeading(paneEl: HTMLElement, items: readonly NoteTocItem[]): string | null {
  const paneTop = paneEl.getBoundingClientRect().top;
  const atBottom = paneEl.scrollTop + paneEl.clientHeight >= paneEl.scrollHeight - 2;
  let active: string | null = null;
  let lastVisible: string | null = null;
  // 見出しの要素は 1 回の走査で引く。見出しごとに探すと「見出しの数 × 画面の要素の数」の時間が掛かり、
  // 本文を送るたびに走る（同じ id が 2 つあれば先のものを使う。querySelector と同じ）
  const byId = new Map<string, HTMLElement>();
  for (const el of Array.from(paneEl.querySelectorAll<HTMLElement>('[data-node-type="blockOuter"][data-id]'))) {
    const id = el.getAttribute("data-id");
    if (id !== null && !byId.has(id)) byId.set(id, el);
  }
  for (const item of items) {
    const el = byId.get(item.id);
    if (!el || el.getClientRects().length === 0) continue;
    lastVisible = item.id;
    if (el.getBoundingClientRect().top - paneTop <= ACTIVE_OFFSET) active = item.id;
  }
  // 末尾まで送ったら、上端に届かない最後の節も「今いる節」にする
  if (atBottom && paneEl.scrollTop > 0 && lastVisible) return lastVisible;
  return active;
}

export function NoteToc({ editor, paneEl, enabled: allowed }: NoteTocProps) {
  const t = useT();
  // 載せて開く部品なので、マウスやトラックパッドのある端末だけに出す。
  // iPad は幅では「デスクトップ」に入るが、載せる操作が無く、開いた一覧を閉じる手段も弱い
  const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
  const enabled = allowed && canHover;
  const [items, setItems] = useState<NoteTocItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const pinnedRef = useRef<string | null>(null);

  // 見出しを集める。本文が変わるたびに、少し待ってから集め直す
  useEffect(() => {
    if (!editor || !enabled) {
      setItems([]);
      return;
    }
    const collect = () => {
      const next = collectTocItems(editor);
      setItems((prev) => (sameTocItems(prev, next) ? prev : next));
    };
    collect();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = editor.onChange?.(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(collect, COLLECT_DELAY_MS);
    });
    return () => {
      if (timer) clearTimeout(timer);
      if (typeof off === "function") off();
    };
  }, [editor, enabled]);

  const shown = enabled && items.length >= TOC_MIN_HEADINGS;

  // H2 から始まるノートでも左端から並ぶように、いちばん浅い段を 1 段目として見せる
  const railItems = useMemo(() => {
    const base = items.reduce((min, i) => Math.min(min, i.level), 3);
    return base <= 1 ? items : items.map((i) => ({ ...i, level: (i.level - base + 1) as 1 | 2 | 3 }));
  }, [items]);

  // 今いる節を追う
  useEffect(() => {
    if (!paneEl || !shown) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      // 目次で選んだ直後は、選んだ見出しを今いる節のままにする（末尾の近くでは上端まで届かないため）
      if (pinnedRef.current && items.some((i) => i.id === pinnedRef.current)) {
        setActiveId(pinnedRef.current);
        return;
      }
      setActiveId(findActiveHeading(paneEl, items));
    };
    // 利用者が自分で送ったら、位置から判定し直す
    const unpin = () => {
      pinnedRef.current = null;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    paneEl.addEventListener("scroll", schedule, { passive: true });
    for (const type of UNPIN_EVENTS) paneEl.addEventListener(type, unpin, { passive: true });
    return () => {
      for (const type of UNPIN_EVENTS) paneEl.removeEventListener(type, unpin);
      paneEl.removeEventListener("scroll", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [paneEl, shown, items]);

  const handleSelect = useCallback(
    (id: string) => {
      if (!paneEl) return;
      pinnedRef.current = id;
      setActiveId(id);
      // 畳んだ節の中なら、開いてから移る
      revealHeading(editor, id);
      requestAnimationFrame(() => {
        const el = headingEl(paneEl, id);
        if (!el) return;
        const top = paneEl.scrollTop + el.getBoundingClientRect().top - paneEl.getBoundingClientRect().top - JUMP_OFFSET;
        const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        paneEl.scrollTo({ top: Math.max(0, top), behavior: calm ? "auto" : "smooth" });
      });
    },
    [editor, paneEl],
  );

  if (!shown) return null;

  return (
    // 高さ 0 の sticky の行。器と一緒に流れず、本文の枠の右上に留まる
    <div className="pointer-events-none sticky top-24 z-10 h-0 print:hidden" data-note-toc>
      <div className="pointer-events-auto absolute right-3 top-0">
        <NoteTocRail
          items={railItems}
          activeId={activeId}
          onSelect={handleSelect}
          label={t("noteToc.label")}
          untitledLabel={t("noteToc.untitled")}
        />
      </div>
    </div>
  );
}
