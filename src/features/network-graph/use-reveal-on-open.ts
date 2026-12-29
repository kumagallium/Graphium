// 表が開いて選んだ箱が隠れたときに、視点を寄せる「きっかけ」を決める
//
// きっかけは「表が閉じた状態から、ドラッグでない押し方（クリック・キー・外からの選択）で
// 開いた」の 1 回だけ。枠の寸法の変化をきっかけにすると、箱を掴んで動かしている最中に
// 視点が動いて箱が飛んだり、別の場所を見ているのに引き戻されたりする

import { useCallback, useEffect, useRef } from "react";

/** これより大きく押したまま動いたら、クリックではなくドラッグ（px） */
const DRAG_DISTANCE = 4;

/**
 * openedId は表を開いている箱の id（閉じていれば null）。reveal は、表が開いて枠の寸法が
 * 決まった後に 1 回だけ呼ぶ。戻り値は、待っている間に利用者が図を動かしたときの取りやめ
 */
export function useRevealOnOpen(openedId: string | null, reveal: (id: string) => void): () => void {
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  const wasOpenRef = useRef<string | null>(null);
  /** 寄せるのを待っている箱 */
  const pendingRef = useRef<string | null>(null);
  const downRef = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const frameRef = useRef<number | null>(null);

  const cancel = useCallback(() => {
    pendingRef.current = null;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
  }, []);

  // 1 フレーム目の後で React Flow が枠の寸法を測り直すので、2 フレーム目で計算する
  const schedule = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        const id = pendingRef.current;
        // 押している間は、ドラッグになるかもしれないので待つ（離したときに続ける）
        if (!id || downRef.current) return;
        pendingRef.current = null;
        revealRef.current(id);
      });
    });
  }, []);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      downRef.current = { x: e.clientX, y: e.clientY, dragged: false };
    };
    const move = (e: PointerEvent) => {
      const from = downRef.current;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) <= DRAG_DISTANCE) return;
      from.dragged = true;
      cancel();
    };
    const up = () => {
      downRef.current = null;
      if (pendingRef.current) schedule();
    };
    const events = [["pointerdown", down], ["pointermove", move], ["pointerup", up], ["pointercancel", up]] as const;
    // 図の部品がイベントを止めても拾えるように、capture で聞く
    for (const [type, handler] of events) window.addEventListener(type, handler, true);
    return () => {
      for (const [type, handler] of events) window.removeEventListener(type, handler, true);
      cancel();
    };
  }, [cancel, schedule]);

  useEffect(() => {
    const opened = wasOpenRef.current === null && openedId !== null;
    wasOpenRef.current = openedId;
    if (openedId === null) return cancel();
    // ドラッグで選ばれたとき（掴んだ時点で選択される）は寄せない
    if (!opened || downRef.current?.dragged) return;
    pendingRef.current = openedId;
    schedule();
  }, [openedId, cancel, schedule]);

  return cancel;
}
