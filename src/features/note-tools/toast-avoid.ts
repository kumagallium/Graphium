// 右下のトーストが、チャットの入力欄・送信ボタンに重ならないようにする
//
// トースト（取り込み・OCR・印刷・ズームなど）はどれも画面の右下に fixed で出る。
// 右のパネルでチャットを開いていると、送信ボタンの真上に乗って押せなくなる。
// 右下の丸（NoteToolsDock）がよけている部品（useDockAvoid を付けた入力欄）を、トーストもよける。
// - 部品の左に十分な幅があれば（PC の右パネル）、トーストを部品の左へずらす
// - 幅が無ければ（スマホの全画面パネル・狭いウィンドウ）、部品の上へ上げる
// ずらす量は CSS 変数に入れ、トースト側は gph-toast のクラスで margin として読む（app.css）

import { useEffect } from "react";
import { getAvoidedElements, subscribeAvoided } from "./NoteToolsDock";

type Box = { left: number; top: number; right: number; bottom: number };

/** トーストが出る右下の範囲（いちばん上に積まれるもの bottom-52 ＋高さ・いちばん広いもの 360px が収まる） */
export const TOAST_ZONE = { width: 400, height: 280 };
/** 部品の左にこれだけ空いていれば、横へずらす（幅 360px のトースト＋左右の余白） */
export const TOAST_MIN_ROOM = 400;

/** 部品の右端が画面の右端からこれ以内なら、右に寄せたパネルとみなす（ノートの右パネルは横にアイコンの列 48px がある） */
export const RIGHT_DOCK_SLACK = 80;

export const SHIFT_RIGHT_VAR = "--gph-toast-shift-right";
export const SHIFT_BOTTOM_VAR = "--gph-toast-shift-bottom";

/** よける部品の箱から、トーストを右端・下端からどれだけ離すかを決める */
export function toastShift(
  boxes: Box[],
  viewport: { width: number; height: number },
): { right: number; bottom: number } {
  let right = 0;
  let bottom = 0;
  for (const box of boxes) {
    // 見えていない部品（閉じたパネル・一覧を見ている間）は無視する
    if (box.right <= box.left || box.bottom <= box.top) continue;
    // 右下の範囲に掛からない部品はよけない（画面の真ん中のチャットなど）
    const inZone =
      box.right > viewport.width - TOAST_ZONE.width && box.bottom > viewport.height - TOAST_ZONE.height;
    if (!inZone) continue;
    // 横へずらすのは、右端に寄せた部品（右パネル）で、左に場所があるときだけ。
    // 真ん中に置いた入力欄（ノートなしのチャット）を横へよけると、トーストが画面の左下まで飛ぶので上へ上げる
    const dockedRight = box.right >= viewport.width - RIGHT_DOCK_SLACK;
    if (dockedRight && box.left >= TOAST_MIN_ROOM) {
      right = Math.max(right, Math.round(viewport.width - box.left));
    } else {
      bottom = Math.max(bottom, Math.round(viewport.height - box.top));
    }
  }
  return { right, bottom };
}

const RECHECK_MS = 400;

/** アプリに 1 つだけ置く。よける部品を見張り、ずらす量を CSS 変数に書く */
export function useToastAvoidance(): void {
  useEffect(() => {
    const root = document.documentElement.style;
    let last = "";
    const update = () => {
      const shift = toastShift(
        getAvoidedElements().map((element) => element.getBoundingClientRect()),
        { width: window.innerWidth, height: window.innerHeight },
      );
      const key = `${shift.right}:${shift.bottom}`;
      if (key === last) return;
      last = key;
      root.setProperty(SHIFT_RIGHT_VAR, `${shift.right}px`);
      root.setProperty(SHIFT_BOTTOM_VAR, `${shift.bottom}px`);
    };
    const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    // 部品は大きさが変わらずに場所だけ動くことがある（パネルが滑り込む・幅を引っ張る）。
    // 部品がある間だけ、ゆっくり確かめ直す
    let recheck: ReturnType<typeof setInterval> | null = null;
    const watch = () => {
      const elements = getAvoidedElements();
      resizeObserver?.disconnect();
      for (const element of elements) resizeObserver?.observe(element);
      if (elements.length > 0 && !recheck) recheck = setInterval(update, RECHECK_MS);
      if (elements.length === 0 && recheck) {
        clearInterval(recheck);
        recheck = null;
      }
      update();
    };
    const unsubscribe = subscribeAvoided(watch);
    watch();
    window.addEventListener("resize", update);
    return () => {
      unsubscribe();
      if (recheck) clearInterval(recheck);
      resizeObserver?.disconnect();
      window.removeEventListener("resize", update);
      root.removeProperty(SHIFT_RIGHT_VAR);
      root.removeProperty(SHIFT_BOTTOM_VAR);
    };
  }, []);
}
