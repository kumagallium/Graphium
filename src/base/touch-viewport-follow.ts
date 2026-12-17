// 触る端末（iPad・スマホ）で、キーボードや画面の移動に本文の操作を追従させる拡張。
//
// ── 1. キーボードの裏に入った行を見せる ─────────────────────────
// 指で本文に触れて出したキーボードなら、カーソルの行は OS が見える位置まで送る。
// 「＋」のようにプログラムからカーソルを置いたときは送られず、行がキーボードの裏に残る。
// 開いた「/」メニューも、行が見えないので hide() に隠される。キーボードが出終わったときに
// 1 回だけ、カーソルが見える範囲の外なら送る。それ以外の移動は利用者の操作なので触らない。
//
// ── 2. 画面を動かして消えた左のボタンを戻す ─────────────────────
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

function isTouchDevice(): boolean {
  return navigator.maxTouchPoints > 0 && !!window.matchMedia?.("(pointer: coarse)").matches;
}

/** 見えている範囲（getBoundingClientRect の座標）。WebKit とほかで基準が違うのを pageTop で吸収する */
function visibleRange(viewport: VisualViewport): { top: number; bottom: number } {
  const top = viewport.pageTop - window.scrollY;
  const toolbar = document.querySelector(".bn-mobile-formatting-toolbar");
  return { top, bottom: top + viewport.height - (toolbar?.getBoundingClientRect().height ?? 0) };
}

/** 中のスクロール枠から順に送り、足りないぶんは画面ごと送る */
function scrollByFrom(start: Element, delta: number, viewport: VisualViewport): void {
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
  rest = Math.max(-window.scrollY, Math.min(rest, max));
  if (Math.abs(rest) >= 1) window.scrollBy(0, rest);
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

    const settle = () => {
      if (keyboardOpened) {
        keyboardOpened = false;
        revealCaret();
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
      if (hiddenFrom || keyboardOpened) schedule();
    };
    const onResize = () => {
      const next = viewport.height * viewport.scale;
      if (height - next > KEYBOARD_MIN_HEIGHT) keyboardOpened = true;
      else if (next > height) keyboardOpened = false;
      height = next;
      onMove();
    };

    viewport.addEventListener("resize", onResize, { signal });
    viewport.addEventListener("scroll", onMove, { signal });
    window.addEventListener("scroll", onMove, { signal, capture: true });
    // 打ち始めたら BlockNote がボタンを消す。それは戻さない
    dom.addEventListener("keydown", () => (hiddenFrom = undefined), { signal, capture: true });
    // 別の行に触れたら、そちらのボタンが出る
    dom.addEventListener("pointerdown", () => (hiddenFrom = undefined), { signal, capture: true });
    signal.addEventListener("abort", () => clearTimeout(timer));
  },
}));
