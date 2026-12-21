// 触る端末で、1 回目のタップが「押した」にならない問題を防ぐ。
//
// iPad / iPhone の画面は、タップのとき、先にマウスが乗ったことにする（mousemove / mouseover）。
// そこで画面の中身が変わると（ブロックの横のメニューが現れる、など）、「乗っただけ」として扱い、
// click もフォーカスも起こさない。利用者には、本文をタップしてもキーボードが出ない・
// ボタンを何回か押さないと反応しない、と見える（2026-12-21 シミュレーターで再現）。
//
// タッチに続く「乗った」の知らせを画面の部品に渡さず、click が済んでから 1 回だけ渡し直す。
// 横のメニューは、タップのあとに現れる。マウス・トラックパッドの動きには何もしない。

const AFTER_TOUCH_MS = 700;
const REPLAY_FALLBACK_MS = 450;
const HOVER_EVENTS = ["mousemove", "mouseover", "mouseenter"] as const;

/** タッチの直後に来た「乗った」の知らせか（渡さずに止める対象か） */
export function isTouchHover(event: { isTrusted: boolean; timeStamp: number }, lastTouchAt: number): boolean {
  return event.isTrusted && lastTouchAt > 0 && event.timeStamp - lastTouchAt < AFTER_TOUCH_MS;
}

/** 取り付ける。返り値で取り外す */
export function installTouchHoverGuard(target: Window = window): () => void {
  let lastTouchAt = 0;
  let held: { node: EventTarget; x: number; y: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const replay = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const pending = held;
    held = null;
    if (!pending || !(pending.node instanceof Node) || !pending.node.isConnected) return;
    pending.node.dispatchEvent(
      new MouseEvent("mousemove", { bubbles: true, cancelable: true, clientX: pending.x, clientY: pending.y, view: window }),
    );
  };

  const onTouch = (event: Event) => {
    lastTouchAt = event.timeStamp;
  };
  const onHover = (event: Event) => {
    if (!isTouchHover(event, lastTouchAt)) return;
    event.stopImmediatePropagation();
    if (event.type !== "mousemove" || !event.target) return;
    const mouse = event as MouseEvent;
    held = { node: event.target, x: mouse.clientX, y: mouse.clientY };
    if (timer) clearTimeout(timer);
    // click が来なかったとき（長押しなど）も、渡し直して終える
    timer = setTimeout(replay, REPLAY_FALLBACK_MS);
  };
  const onClick = (event: Event) => {
    if (!event.isTrusted || !held) return;
    // click の受け手が動き終えてから渡す
    if (timer) clearTimeout(timer);
    timer = setTimeout(replay, 0);
  };

  const capture = { capture: true, passive: true } as const;
  target.addEventListener("touchstart", onTouch, capture);
  target.addEventListener("touchend", onTouch, capture);
  for (const name of HOVER_EVENTS) target.addEventListener(name, onHover, true);
  target.addEventListener("click", onClick, true);
  return () => {
    if (timer) clearTimeout(timer);
    target.removeEventListener("touchstart", onTouch, capture);
    target.removeEventListener("touchend", onTouch, capture);
    for (const name of HOVER_EVENTS) target.removeEventListener(name, onHover, true);
    target.removeEventListener("click", onClick, true);
  };
}
