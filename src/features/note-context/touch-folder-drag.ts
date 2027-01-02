// 触る端末（指・ペン）で、一覧の行を長押ししてフォルダへドラッグする。
//
// PC の HTML5 ドラッグは指では掴みにくく、行の「題の文字」しか掴めないので、
// pointer イベントで別に作る。落とした先の処理は PC と同じ FolderTree の onDropNotes に渡す
// （ここはフォルダの行に CustomEvent を送るだけで、入れる／移すの規則は持たない）。
//
//   - 行のどこでも約 350ms の長押しで掴む。その前に 8px を超えて動いたらスクロールとみなす
//   - 掴んでいる間だけ touchmove を止める（掴んでいないときのスクロールは妨げない）
//   - 左のフォルダ欄が見えていないときは掴まない

import { useCallback, useEffect, useRef } from "react";

export const LONG_PRESS_MS = 350;
export const MOVE_TOLERANCE_PX = 8;
/** 畳んだフォルダに重ねてから開くまで */
export const EXPAND_HOVER_MS = 600;
/** フォルダの欄の端からこの幅に寄せると自動で送る */
const EDGE_PX = 48;
const SCROLL_STEP_PX = 8;
const TICK_MS = 16;

export const TOUCH_FOLDER_DRAG_EVENT = "graphium-touch-folder-drag";
export const FOLDER_TREE_ATTR = "data-folder-drop-tree";
export const FOLDER_PATH_ATTR = "data-folder-drop-path";
/** 「残り N 件を表示」のボタン。重ねると開く */
export const FOLDER_MORE_ATTR = "data-folder-drop-more";

export type TouchFolderDragDetail =
  | { type: "over"; path: string }
  | { type: "leave" }
  | { type: "expand"; path: string | null }
  | { type: "drop"; path: string; ids: string[] };

function isVisible(el: Element): boolean {
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < window.innerWidth;
}

function visibleTree(): Element | null {
  return Array.from(document.querySelectorAll(`[${FOLDER_TREE_ATTR}]`)).find(isVisible) ?? null;
}

/** フォルダの欄を送るための、いちばん近いスクロールする親 */
function scrollParent(el: Element): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

function send(target: Element, detail: TouchFolderDragDetail): void {
  target.dispatchEvent(new CustomEvent(TOUCH_FOLDER_DRAG_EVENT, { bubbles: true, detail }));
}

type Gesture = {
  pointerId: number;
  row: HTMLElement;
  x: number;
  y: number;
  startX: number;
  startY: number;
  ids: string[];
  grabbed: boolean;
  timer: ReturnType<typeof setTimeout>;
  ticker?: ReturnType<typeof setInterval>;
  badge?: HTMLElement;
  over: Element | null;
  overSince: number;
  expanded: boolean;
  cleanup: () => void;
};

export type TouchFolderDragOptions = {
  enabled: boolean;
  /** 掴んだ行の id から、運ぶ id の組を決める（チェックの付いた行なら選択の全件） */
  getIds: (noteId: string) => string[];
  /** 指のそばに出す札の文言 */
  label: (count: number) => string;
  onDraggingChange?: (count: number) => void;
};

export function useTouchFolderDrag(options: TouchFolderDragOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const gestureRef = useRef<Gesture | null>(null);

  const end = useCallback((drop: boolean) => {
    const g = gestureRef.current;
    if (!g) return;
    gestureRef.current = null;
    clearTimeout(g.timer);
    clearInterval(g.ticker);
    g.cleanup();
    g.row.style.removeProperty("-webkit-user-select");
    g.row.style.removeProperty("user-select");
    g.row.style.removeProperty("-webkit-touch-callout");
    if (!g.grabbed) return;
    document.body.style.removeProperty("-webkit-user-select");
    document.body.style.removeProperty("user-select");
    g.badge?.remove();
    const target = g.over;
    if (target) {
      const path = target.getAttribute(FOLDER_PATH_ATTR);
      send(target, drop && path ? { type: "drop", path, ids: g.ids } : { type: "leave" });
    }
    optionsRef.current.onDraggingChange?.(0);
    // 離した直後の click でノートが開かないようにする
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("click", swallow, true);
    setTimeout(() => window.removeEventListener("click", swallow, true), 400);
  }, []);

  /** 指の下のフォルダを調べて、光らせる先を切り替える */
  const track = useCallback((g: Gesture) => {
    if (g.badge) g.badge.style.transform = `translate(${g.x + 12}px, ${g.y - 44}px)`;
    const hit = document.elementFromPoint(g.x, g.y);
    const target = hit?.closest(`[${FOLDER_PATH_ATTR}], [${FOLDER_MORE_ATTR}]`) ?? null;
    if (target === g.over) return;
    if (g.over) send(g.over, { type: "leave" });
    g.over = target;
    g.overSince = Date.now();
    g.expanded = false;
    const path = target?.getAttribute(FOLDER_PATH_ATTR);
    if (target && path) send(target, { type: "over", path });
  }, []);

  const grab = useCallback(() => {
    const g = gestureRef.current;
    if (!g) return;
    const tree = visibleTree();
    if (!tree) {
      end(false);
      return;
    }
    g.grabbed = true;
    document.body.style.setProperty("-webkit-user-select", "none");
    document.body.style.setProperty("user-select", "none");
    window.getSelection()?.removeAllRanges();
    const badge = document.createElement("div");
    badge.dataset.testid = "touch-drag-badge";
    badge.className =
      "fixed left-0 top-0 pointer-events-none whitespace-nowrap rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-lg";
    badge.style.zIndex = "9999";
    badge.textContent = optionsRef.current.label(g.ids.length);
    document.body.appendChild(badge);
    g.badge = badge;
    optionsRef.current.onDraggingChange?.(g.ids.length);
    track(g);
    const scroller = scrollParent(tree);
    g.ticker = setInterval(() => {
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        if (g.x >= rect.left && g.x <= rect.right) {
          const step =
            g.y > rect.bottom - EDGE_PX && g.y <= rect.bottom + EDGE_PX
              ? SCROLL_STEP_PX
              : g.y < rect.top + EDGE_PX && g.y >= rect.top - EDGE_PX
                ? -SCROLL_STEP_PX
                : 0;
          if (step !== 0) {
            scroller.scrollTop += step;
            track(g);
          }
        }
      }
      if (g.over && !g.expanded && Date.now() - g.overSince >= EXPAND_HOVER_MS) {
        g.expanded = true;
        send(g.over, { type: "expand", path: g.over.getAttribute(FOLDER_PATH_ATTR) });
      }
    }, TICK_MS);
  }, [end, track]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>, noteId: string) => {
      const row = e.currentTarget;
      const touch = e.pointerType === "touch" || e.pointerType === "pen";
      // 指では HTML5 のドラッグ（題の文字の長押し）がこちらと取り合うので止める。マウスでは今のまま
      const title = row.querySelector<HTMLElement>("[data-no-drag]");
      if (title) title.draggable = !touch;
      if (gestureRef.current) {
        // 2 本目の指が触れたらやめる
        end(false);
        return;
      }
      if (!touch || !optionsRef.current.enabled || e.isPrimary === false) return;
      if ((e.target as Element).closest("button, a, select, textarea")) return;
      if (!visibleTree()) return;

      const onMove = (ev: PointerEvent) => {
        const g = gestureRef.current;
        if (!g || ev.pointerId !== g.pointerId) return;
        g.x = ev.clientX;
        g.y = ev.clientY;
        if (g.grabbed) track(g);
        else if (Math.hypot(g.x - g.startX, g.y - g.startY) > MOVE_TOLERANCE_PX) end(false);
      };
      const onUp = (ev: PointerEvent) => {
        const g = gestureRef.current;
        if (!g || ev.pointerId !== g.pointerId) return;
        if (g.grabbed) {
          g.x = ev.clientX;
          g.y = ev.clientY;
          track(g);
        }
        end(true);
      };
      const onCancel = (ev: PointerEvent) => {
        if (gestureRef.current?.pointerId === ev.pointerId) end(false);
      };
      const abort = () => end(false);
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") end(false);
      };
      // 離した指を「タップ」扱いさせない（touchend は pointerup の後に来るので gesture を直接見る）
      const blockEnd = (ev: Event) => {
        if (gesture.grabbed && ev.cancelable) ev.preventDefault();
      };
      const blockMenu = (ev: Event) => ev.preventDefault();
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("blur", abort);
      window.addEventListener("keydown", onKey);
      document.addEventListener("visibilitychange", abort);
      document.addEventListener("touchend", blockEnd, { passive: false });
      document.addEventListener("contextmenu", blockMenu, true);
      document.addEventListener("dragstart", blockMenu, true);

      row.style.setProperty("-webkit-user-select", "none");
      row.style.setProperty("user-select", "none");
      row.style.setProperty("-webkit-touch-callout", "none");

      const gesture: Gesture = {
        pointerId: e.pointerId,
        row,
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        ids: optionsRef.current.getIds(noteId),
        grabbed: false,
        timer: setTimeout(grab, LONG_PRESS_MS),
        over: null,
        overSince: 0,
        expanded: false,
        cleanup: () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onCancel);
          window.removeEventListener("blur", abort);
          window.removeEventListener("keydown", onKey);
          document.removeEventListener("visibilitychange", abort);
          // touchend は pointerup の後に来るので、1 拍おいて外す
          setTimeout(() => document.removeEventListener("touchend", blockEnd), 0);
          document.removeEventListener("contextmenu", blockMenu, true);
          document.removeEventListener("dragstart", blockMenu, true);
        },
      };
      gestureRef.current = gesture;
    },
    [end, grab, track],
  );

  // 掴んでいる間だけスクロールを止める。WebKit は指が触れたあとに足した listener の
  // preventDefault を効かせないことがあるので、一覧がある間は置いたままにする
  useEffect(() => {
    if (!options.enabled) return;
    const block = (ev: Event) => {
      if (gestureRef.current?.grabbed && ev.cancelable) ev.preventDefault();
    };
    document.addEventListener("touchmove", block, { passive: false });
    return () => document.removeEventListener("touchmove", block);
  }, [options.enabled]);

  // 画面の切り替え・アンマウントで必ず片付ける
  useEffect(() => () => end(false), [end]);

  return { onPointerDown };
}
