// エディタを作り直しても、読んでいた場所を保つ。
// ノートを分けると元のノートのエディタは作り直され、本文の枠のスクロールが先頭に戻る。
// さらに横にノートが開いて本文の幅が変わるので、scrollTop の数値では合わない。
// 画面に見えているブロックを 1 つ目印にし、作り直したあとで同じ高さに合わせる。

import { cssAttrValue } from "./css-attr";

export type ScrollAnchor = {
  blockId: string;
  /** ブロックのどちらの端を合わせるか */
  edge: "top" | "bottom";
  /** 枠の上端から、その端までの距離（px） */
  offset: number;
};

const BLOCK = '[data-node-type="blockOuter"][data-id]';

function blockEl(pane: HTMLElement, blockId: string): HTMLElement | null {
  return pane.querySelector<HTMLElement>(`[data-node-type="blockOuter"][data-id=${cssAttrValue(blockId)}]`);
}

/** 高さのあるブロックだけ（欄にまとめた表は、置き場があっても見えていない） */
const isShown = (el: HTMLElement) => el.getBoundingClientRect().height > 0;

/**
 * 切り口の直前のブロックの下端を目印にする。切り口から下は別のノートへ移るので目印にできない。
 * ステップの下には「続きは…へ」の行が足されるため、ステップ自身ではなく、中の最後のブロックを使う
 */
export function anchorBeforeBlock(pane: HTMLElement, cutBlockId: string): ScrollAnchor | null {
  let prev = blockEl(pane, cutBlockId)?.previousElementSibling as HTMLElement | null | undefined;
  while (prev && !(prev.matches(BLOCK) && isShown(prev))) {
    prev = prev.previousElementSibling as HTMLElement | null;
  }
  if (!prev) return null;
  const inner = [...prev.querySelectorAll<HTMLElement>(BLOCK)].filter(isShown).pop() ?? prev;
  return {
    blockId: inner.dataset.id!,
    edge: "bottom",
    offset: inner.getBoundingClientRect().bottom - pane.getBoundingClientRect().top,
  };
}

/** 枠の中でいちばん上に見えているブロックの上端を目印にする（中のブロックがあれば、そちら） */
export function anchorAtTop(pane: HTMLElement): ScrollAnchor | null {
  const paneTop = pane.getBoundingClientRect().top;
  // 先頭を見ているときは、題などの上の余白ごとそのままにする
  if (pane.scrollTop <= 0) return null;
  for (const el of pane.querySelectorAll<HTMLElement>(BLOCK)) {
    const top = el.getBoundingClientRect().top;
    if (top >= paneTop && isShown(el)) return { blockId: el.dataset.id!, edge: "top", offset: top - paneTop };
  }
  return null;
}

// ── 作り直したエディタへの引き継ぎ ──

/** 引き継ぎを待つ長さ。受け取るエディタが出なかった控えを、あとで開いたときに使わない */
const PENDING_MS = 10_000;
const pending = new Map<string, { anchor: ScrollAnchor; at: number }>();

export function setPendingScroll(noteId: string, anchor: ScrollAnchor | null): void {
  if (anchor) pending.set(noteId, { anchor, at: Date.now() });
  else pending.delete(noteId);
}

export function peekPendingScroll(noteId: string | null | undefined): ScrollAnchor | null {
  const kept = noteId ? pending.get(noteId) : undefined;
  return kept && Date.now() - kept.at < PENDING_MS ? kept.anchor : null;
}

const TICK_MS = 50;
/** 目印のブロックが現れるのを待つ長さ */
const WAIT_MS = 4000;
/** 現れてから合わせ直す長さ（横のノートが開く・表や図の高さが決まるのを待つ） */
const SETTLE_MS = 1200;
const USER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/**
 * 目印が元の高さに来るように合わせ、画面が落ち着くまで合わせ直す。利用者が触ったらすぐやめる。
 * requestAnimationFrame ではなくタイマーで回すのは、背面のタブでも合わせるため
 */
export function holdScroll(pane: HTMLElement, anchor: ScrollAnchor, onEnd?: () => void): () => void {
  const started = Date.now();
  let foundAt = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
    for (const name of USER_EVENTS) window.removeEventListener(name, finish, true);
  };
  const finish = () => {
    if (!timer) return;
    stop();
    onEnd?.();
  };
  const tick = () => {
    const el = blockEl(pane, anchor.blockId);
    if (el && isShown(el)) {
      foundAt ||= Date.now();
      const now = el.getBoundingClientRect()[anchor.edge] - pane.getBoundingClientRect().top;
      if (Math.abs(now - anchor.offset) >= 1) pane.scrollTop += now - anchor.offset;
    }
    if (foundAt ? Date.now() - foundAt >= SETTLE_MS : Date.now() - started >= WAIT_MS) finish();
  };
  timer = setInterval(tick, TICK_MS);
  for (const name of USER_EVENTS) window.addEventListener(name, finish, { capture: true, passive: true });
  tick();
  return stop;
}
