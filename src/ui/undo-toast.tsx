// 右下の「〜しました　元に戻す」。1 件だけ出し、次の操作で入れ替わり、数秒で消える。
// 見え方はほかの右下の知らせと同じ。.gph-toast が入力欄をよけ、ほかの知らせが出ていれば
// その上に積む（相手の停止・閉じるボタンを塞がない）。
// どの画面の削除からでも showUndoNotice で出す。置き場所（UndoToastHost）はルートに 1 つ。

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "../i18n";
import { stackLift } from "./toast-stack";

export const UNDO_TOAST_MS = 6000;
/** ほかの知らせは後から出たり大きさが変わったりするので、出ている間は置き直す */
const RESTACK_MS = 200;

export type UndoNotice = { message: string; onUndo: () => void };

// id は同じ文言が続いたときにもタイマーを掛け直すための通し番号
type Current = UndoNotice & { id: number };

let current: Current | null = null;
let lastId = 0;
const listeners = new Set<() => void>();

function set(next: Current | null) {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function showUndoNotice(notice: UndoNotice): void {
  set({ ...notice, id: ++lastId });
}

export function dismissUndoNotice(): void {
  set(null);
}

export function UndoToastHost({ durationMs = UNDO_TOAST_MS }: { durationMs?: number }) {
  const notice = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(dismissUndoNotice, durationMs);
    return () => window.clearTimeout(timer);
  }, [notice, durationMs]);
  if (!notice) return null;
  return <UndoToast key={notice.id} {...notice} onDone={dismissUndoNotice} />;
}

/** ほかの知らせと、よけてほしい部品（data-toast-avoid。スマホの下の帯など）に重ならない高さまで持ち上げる量 */
function useStackLift(ref: React.RefObject<HTMLDivElement | null>): number {
  const [lift, setLift] = useState(0);
  const liftRef = useRef(0);
  useLayoutEffect(() => {
    const update = () => {
      const self = ref.current;
      if (!self) return;
      const rect = self.getBoundingClientRect();
      // いまの持ち上げを戻した位置（素の置き場所）から数え直す
      const base = {
        left: rect.left,
        right: rect.right,
        top: rect.top + liftRef.current,
        bottom: rect.bottom + liftRef.current,
      };
      const others = [...document.querySelectorAll(".gph-toast, [data-toast-avoid]")]
        .filter((el) => el !== self)
        // 入れ物（複数の知らせを縦に積むもの）も 1 つの箱として扱う
        .map((el) => el.getBoundingClientRect());
      const next = Math.max(0, Math.min(stackLift(base, others), base.top - 8));
      if (next === liftRef.current) return;
      liftRef.current = next;
      setLift(next);
    };
    update();
    const timer = window.setInterval(update, RESTACK_MS);
    return () => window.clearInterval(timer);
  }, [ref]);
  return lift;
}

export function UndoToast({
  message,
  onUndo,
  onDone,
}: UndoNotice & { onDone?: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const lift = useStackLift(ref);
  return (
    <div
      ref={ref}
      role="status"
      data-testid="undo-toast"
      // モーダル（z-[9999]）の上、確認ダイアログ（CONFIRM_LAYER）の下
      className="gph-toast pointer-events-auto fixed right-6 z-[10000] flex max-w-[min(420px,calc(100vw-48px))] items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground shadow-md bottom-6"
      // bottom-6 のクラスは、右下の道具のまとまりをよける指定（app.css）に当てるために残す
      style={{ bottom: 24 + lift }}
    >
      <span className="min-w-0 flex-1 truncate">{message}</span>
      <button
        type="button"
        onClick={() => {
          // 先に閉じる（onUndo が次の知らせを出しても消さないように）
          onDone?.();
          onUndo();
        }}
        className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-muted [@media(hover:none)]:px-3 [@media(hover:none)]:py-2 [@media(hover:none)]:-my-1.5"
      >
        {t("common.undo")}
      </button>
    </div>
  );
}
