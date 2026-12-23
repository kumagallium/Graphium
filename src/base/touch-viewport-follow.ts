// 触る端末（iPad・スマホ）で、キーボードや画面の移動に本文の操作を追従させる拡張。
//
// ── 1. キーボードの裏に入った行を見せる ─────────────────────────
// 指で本文に触れて出したキーボードなら、カーソルの行は OS が見える位置まで送る。
// 「＋」のようにプログラムからカーソルを置いたときは送られず、行がキーボードの裏に残る。
// 開いた「/」メニューも、行が見えないので hide() に隠される。キーボードが出終わったときに
// 1 回だけ、カーソルが見える範囲の外なら送る。それ以外の移動は利用者の操作なので触らない。
//
// ── 2. カーソルの行を書式バーの上に出す ───────────────────────────
// キーボードの上の書式バーは、本文に重ねて出る。OS はカーソルの行をキーボードのすぐ上まで送るので、
// その行がバーの裏に隠れる（ノートの最後の行では、送る余地も無い）。キーボードが出終わったときと
// カーソルが動いたときに、行がバーに掛かっていればバーの上まで送る。送る余地が足りなければ、
// 本文の下に余白を足す（キーボードを閉じたら外す）。利用者が画面を動かしたときは触らない。
//
// ── 3. 画面を動かして消えた左のボタンを戻す ─────────────────────
// BlockNote はスクロールで ＋⠿ を消し、次の mousemove で出し直す。触る端末では mousemove が
// タップのときしか来ないので、消えたままになる。動きが止まったら、出ていた行に戻す。
import { createExtension } from "@blocknote/core";
import { SideMenuExtension } from "@blocknote/core/extensions";

/** 動きが止まったとみなすまでの時間（ms） */
export const SETTLE_MS = 150;
/** これより縮んだらキーボードが出たとみなす（px。BlockNote の useVirtualKeyboard と同じ） */
const KEYBOARD_MIN_HEIGHT = 150;
/** カーソルを送る先。見える高さに対する割合（下にメニューを出す場所を残す） */
const CARET_TARGET = 0.35;
/** カーソルの行と書式バーの間に空ける幅（px） */
export const BAR_GAP = 8;
/** 見えている書式バー（透明な帯の中の本体） */
const BAR_SELECTOR = ".bn-mobile-formatting-toolbar > *";

function isTouchDevice(): boolean {
  return navigator.maxTouchPoints > 0 && !!window.matchMedia?.("(pointer: coarse)").matches;
}

/** 見えている範囲（getBoundingClientRect の座標）。WebKit とほかで基準が違うのを pageTop で吸収する */
function visibleRange(viewport: VisualViewport): { top: number; bottom: number } {
  const top = viewport.pageTop - window.scrollY;
  const toolbar = document.querySelector(".bn-mobile-formatting-toolbar");
  return { top, bottom: top + viewport.height - (toolbar?.getBoundingClientRect().height ?? 0) };
}

/** 中のスクロール枠から順に送り、足りないぶんは画面ごと送る。送り切れなかった量を返す */
function scrollByFrom(start: Element, delta: number, viewport: VisualViewport): number {
  let rest = delta;
  for (let el = start.parentElement; el && el !== document.body && Math.abs(rest) >= 1; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if (overflow !== "auto" && overflow !== "scroll") continue;
    const before = el.scrollTop;
    el.scrollTop = before + rest;
    rest -= el.scrollTop - before;
  }
  // iOS は端を越えて送れてしまい、あとで跳ね返る。行ける所までにする
  const max = document.documentElement.scrollHeight - viewport.height - window.scrollY;
  const clamped = Math.max(-window.scrollY, Math.min(rest, max));
  if (Math.abs(clamped) >= 1) window.scrollBy(0, clamped);
  return rest - clamped;
}

export const touchViewportFollowExtension = createExtension(({ editor }) => ({
  key: "graphiumTouchViewportFollow",
  mount({ dom, signal }: { dom: HTMLElement; signal: AbortSignal }) {
    const viewport = window.visualViewport;
    if (!viewport || !isTouchDevice()) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let height = viewport.height * viewport.scale;
    let keyboardOpened = false;
    let hiddenFrom: string | undefined;

    const revealCaret = () => {
      const view = editor.prosemirrorView;
      if (!view?.hasFocus()) return;
      const caret = view.coordsAtPos(view.state.selection.head);
      const { top, bottom } = visibleRange(viewport);
      if (caret.top >= top && caret.bottom <= bottom) return;
      scrollByFrom(view.dom, caret.top - (top + (bottom - top) * CARET_TARGET), viewport);
    };

    // 本文の下に足した余白（px）。キーボードを閉じたら外す
    let room = 0;
    const setRoom = (px: number) => {
      room = px;
      // dom は本文の要素（view.dom）。外すときは view が先に無くなっていることがある
      dom.style.paddingBottom = px > 0 ? `${px}px` : "";
    };

    const keepAboveBar = () => {
      const view = editor.prosemirrorView;
      if (!view?.hasFocus()) return;
      const bar = document.querySelector(BAR_SELECTOR);
      if (!bar) return;
      const barRect = bar.getBoundingClientRect();
      // 透明な帯の下端＝キーボードの上端
      const band = bar.parentElement?.getBoundingClientRect() ?? barRect;
      const caret = view.coordsAtPos(view.state.selection.head);
      // バーより上に見えているか、キーボードの裏（見えていない）なら触らない
      if (caret.bottom + BAR_GAP <= barRect.top || caret.top >= band.bottom) return;
      const left = scrollByFrom(view.dom, caret.bottom + BAR_GAP - barRect.top, viewport);
      if (left >= 1) {
        // 最後の行など、送る余地が無い。本文の下に余白を足してから送り直す
        setRoom(room + Math.ceil(left));
        scrollByFrom(view.dom, left, viewport);
      }
    };

    const restoreSideMenu = (blockId: string) => {
      const sideMenu = editor.getExtension(SideMenuExtension);
      if (!sideMenu || sideMenu.store.state?.show) return;
      const content = dom
        .querySelector(`[data-node-type="blockOuter"][data-id=${JSON.stringify(blockId)}]`)
        ?.querySelector(".bn-block-content");
      if (!content) return;
      const rect = content.getBoundingClientRect();
      const y = rect.top + Math.min(rect.height, 24) / 2;
      const { top, bottom } = visibleRange(viewport);
      if (y < top || y > bottom) return;
      // BlockNote の出し方に乗る（タップのときに iOS が送る mousemove と同じもの）。
      // 開いた「/」メニューや消えかけのボタンが重なることがあるので、その下の本文の要素に送る
      const x = rect.left + 1;
      document
        .elementsFromPoint(x, y)
        .find((el) => dom.contains(el))
        ?.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, bubbles: true }));
    };

    // キーボードが出たあと、OS の送りが止まるまでバーとの重なりを見る
    let checkBar = false;
    const settle = () => {
      if (checkBar) {
        checkBar = false;
        keepAboveBar();
      }
      if (keyboardOpened) {
        keyboardOpened = false;
        revealCaret();
        checkBar = true;
        // 送ったぶんの scroll が続くので、左のボタンはそれが止まってから戻す
        schedule();
        return;
      }
      const blockId = hiddenFrom;
      hiddenFrom = undefined;
      if (blockId) restoreSideMenu(blockId);
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(settle, SETTLE_MS);
    };
    const onMove = () => {
      // BlockNote が消すより先に、どの行に出ていたかを覚える（capture ＋ 先に登録）
      const state = editor.getExtension(SideMenuExtension)?.store.state;
      if (state?.show) hiddenFrom = state.block.id;
      if (hiddenFrom || keyboardOpened || checkBar) schedule();
    };
    const onResize = () => {
      const next = viewport.height * viewport.scale;
      if (height - next > KEYBOARD_MIN_HEIGHT) keyboardOpened = true;
      else if (next > height) {
        keyboardOpened = false;
        checkBar = false;
        if (room > 0) setRoom(0);
      }
      height = next;
      onMove();
    };

    // カーソルが動いたら（打つ・改行・別の行に触れる）、描き終わってから重なりを見る
    let frame = 0;
    document.addEventListener(
      "selectionchange",
      () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(keepAboveBar);
      },
      { signal },
    );
    viewport.addEventListener("resize", onResize, { signal });
    viewport.addEventListener("scroll", onMove, { signal });
    window.addEventListener("scroll", onMove, { signal, capture: true });
    // 打ち始めたら BlockNote がボタンを消す。それは戻さない
    dom.addEventListener("keydown", () => (hiddenFrom = undefined), { signal, capture: true });
    // 別の行に触れたら、そちらのボタンが出る
    dom.addEventListener("pointerdown", () => (hiddenFrom = undefined), { signal, capture: true });
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      if (room > 0) setRoom(0);
    });
  },
}));
