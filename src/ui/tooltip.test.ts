// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HINT_GRADUATE_USES, installTooltips, recordHintUse, shouldShowUsage } from "./tooltip";

// jsdom の PointerEvent は無いことがあるので、pointerType を持つ Event を作って流す
function pointer(
  type: string,
  target: Element,
  init: { pointerType?: string; relatedTarget?: Element | null; clientX?: number; clientY?: number } = {},
) {
  const e = new Event(type, { bubbles: true, cancelable: true }) as Event & {
    pointerType: string;
    relatedTarget: Element | null;
  };
  Object.defineProperty(e, "pointerType", { value: init.pointerType ?? "mouse" });
  Object.defineProperty(e, "relatedTarget", { value: init.relatedTarget ?? null });
  if (init.clientX != null) Object.defineProperty(e, "clientX", { value: init.clientX });
  if (init.clientY != null) Object.defineProperty(e, "clientY", { value: init.clientY });
  target.dispatchEvent(e);
}

function button(attrs: Record<string, string>) {
  const b = document.createElement("button");
  for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
  b.getBoundingClientRect = () => ({ left: 10, top: 10, right: 34, bottom: 34, width: 24, height: 24 }) as DOMRect;
  document.body.appendChild(b);
  return b;
}

const bubbleText = () => document.querySelector("[data-graphium-tooltip]")?.textContent ?? null;

describe("共通ツールチップ", () => {
  let ctl: ReturnType<typeof installTooltips>;
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    ctl = installTooltips();
  });
  afterEach(() => {
    ctl.uninstall();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("マウスで乗せて 0.5 秒待つと出る（通過しただけでは出ない）", () => {
    const b = button({ "data-tooltip": "閉じる" });
    pointer("pointerover", b);
    expect(bubbleText()).toBeNull();
    vi.advanceTimersByTime(600);
    expect(bubbleText()).toBe("閉じる");
    pointer("pointerout", b, { relatedTarget: document.body });
    expect(bubbleText()).toBeNull();
  });

  it("直前に別のヒントを見ていたら待たずに出す", () => {
    const a = button({ "data-tooltip": "A" });
    const b = button({ "data-tooltip": "B" });
    pointer("pointerover", a);
    vi.advanceTimersByTime(600);
    pointer("pointerout", a, { relatedTarget: b });
    pointer("pointerover", b);
    expect(bubbleText()).toBe("B");
  });

  it("中の子要素へ移っても消えない", () => {
    const b = button({ "data-tooltip": "閉じる" });
    const icon = document.createElement("svg");
    b.appendChild(icon);
    pointer("pointerover", b);
    vi.advanceTimersByTime(600);
    pointer("pointerout", b, { relatedTarget: icon });
    pointer("pointerover", icon);
    expect(bubbleText()).toBe("閉じる");
  });

  it("タッチでは出さない", () => {
    const b = button({ "data-tooltip": "閉じる" });
    pointer("pointerover", b, { pointerType: "touch" });
    vi.advanceTimersByTime(600);
    expect(bubbleText()).toBeNull();
  });

  it("押すと消え、卒業キーの要素は 1 回の押下を 1 回と数える", () => {
    const b = button({ "data-tooltip": "ブロックの操作", "data-tooltip-usage": "ドラッグで移動", "data-tooltip-graduate": "drag" });
    pointer("pointerover", b);
    vi.advanceTimersByTime(600);
    expect(bubbleText()).toBe("ブロックの操作ドラッグで移動");
    pointer("pointerdown", b);
    pointer("pointerdown", b); // 同じ押下で 2 度届いても 1 回
    expect(bubbleText()).toBeNull();
    expect(JSON.parse(localStorage.getItem("graphium.sideMenuHintUses")!)).toEqual({ drag: 1 });
  });

  it("卒業したら使い方の行を出さない", () => {
    for (let i = 0; i < HINT_GRADUATE_USES; i++) recordHintUse("drag");
    expect(shouldShowUsage("drag")).toBe(false);
    expect(shouldShowUsage("add")).toBe(true);
    const b = button({ "data-tooltip": "ブロックの操作", "data-tooltip-usage": "ドラッグで移動", "data-tooltip-graduate": "drag" });
    pointer("pointerover", b);
    vi.advanceTimersByTime(600);
    expect(bubbleText()).toBe("ブロックの操作");
  });

  it("壊れた保存値でも落ちずに使い方を出す", () => {
    localStorage.setItem("graphium.sideMenuHintUses", "{broken");
    expect(shouldShowUsage("add")).toBe(true);
  });

  it("display: contents の包みは最初の子の位置に出す", () => {
    const wrap = document.createElement("span");
    wrap.setAttribute("data-tooltip", "ブロックを追加");
    wrap.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
    const inner = document.createElement("button");
    inner.getBoundingClientRect = () => ({ left: 100, top: 50, right: 124, bottom: 74, width: 24, height: 24 }) as DOMRect;
    wrap.appendChild(inner);
    document.body.appendChild(wrap);
    pointer("pointerover", inner);
    vi.advanceTimersByTime(600);
    expect(bubbleText()).toBe("ブロックを追加");
  });

  it("data-tooltip-at=pointer なら、細長い帯の端ではなくマウスの真下に出す", () => {
    // 窓の高さいっぱいの縦の帯（パネル幅のハンドル）
    const strip = document.createElement("div");
    strip.setAttribute("data-tooltip", "ドラッグで幅を変更");
    strip.setAttribute("data-tooltip-at", "pointer");
    strip.getBoundingClientRect = () => ({ left: 250, top: 0, right: 257, bottom: 800, width: 7, height: 800 }) as DOMRect;
    document.body.appendChild(strip);
    pointer("pointerover", strip, { clientX: 253, clientY: 400 });
    vi.advanceTimersByTime(600);
    const layer = document.querySelector<HTMLElement>("[data-graphium-tooltip]");
    expect(layer).not.toBeNull();
    // 帯の上端（0）でも下端（800）でもなく、マウスの少し下
    expect(parseFloat(layer!.style.top)).toBeGreaterThan(400);
    expect(parseFloat(layer!.style.top)).toBeLessThan(440);
  });

  it("data-tooltip-at が無ければ、これまでどおり要素の真下に出す", () => {
    const b = button({ "data-tooltip": "閉じる" });
    pointer("pointerover", b, { clientX: 20, clientY: 20 });
    vi.advanceTimersByTime(600);
    const layer = document.querySelector<HTMLElement>("[data-graphium-tooltip]");
    expect(parseFloat(layer!.style.top)).toBeGreaterThanOrEqual(34);
  });

  it("Esc・スクロールで消える", () => {
    const b = button({ "data-tooltip": "閉じる" });
    pointer("pointerover", b);
    vi.advanceTimersByTime(600);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(bubbleText()).toBeNull();
    pointer("pointerout", b, { relatedTarget: document.body });
    pointer("pointerover", b);
    vi.advanceTimersByTime(600);
    document.dispatchEvent(new Event("scroll"));
    expect(bubbleText()).toBeNull();
  });

  it("押せないボタンは位置から見つけて出し、外へ出たら消す", () => {
    const b = button({ "data-tooltip": "戻る（戻る先がありません）" });
    (b as HTMLButtonElement).disabled = true;
    const move = (x: number, y: number) => {
      const e = new Event("pointermove", { bubbles: true }) as Event & Record<string, unknown>;
      Object.assign(e, {});
      Object.defineProperty(e, "pointerType", { value: "mouse" });
      Object.defineProperty(e, "clientX", { value: x });
      Object.defineProperty(e, "clientY", { value: y });
      document.body.dispatchEvent(e);
      vi.advanceTimersByTime(20); // requestAnimationFrame
    };
    move(20, 20);
    vi.advanceTimersByTime(600);
    expect(bubbleText()).toBe("戻る（戻る先がありません）");
    // 外側の要素の pointerover では消さない
    pointer("pointerover", document.body);
    expect(bubbleText()).toBe("戻る（戻る先がありません）");
    move(200, 200);
    expect(bubbleText()).toBeNull();
  });

  it("外側の要素にもヒントがあるとき、押せないボタンの上では内側を優先する", () => {
    const outer = document.createElement("div");
    outer.setAttribute("data-tooltip", "外側");
    outer.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 100, width: 300, height: 100 }) as DOMRect;
    const b = document.createElement("button");
    b.setAttribute("data-tooltip", "押せない理由");
    b.disabled = true;
    b.getBoundingClientRect = () => ({ left: 10, top: 10, right: 34, bottom: 34, width: 24, height: 24 }) as DOMRect;
    outer.appendChild(b);
    document.body.appendChild(outer);
    const at = (type: string, x: number, y: number) => {
      const e = new Event(type, { bubbles: true }) as Event;
      Object.defineProperty(e, "pointerType", { value: "mouse" });
      Object.defineProperty(e, "clientX", { value: x });
      Object.defineProperty(e, "clientY", { value: y });
      outer.dispatchEvent(e); // 押せない要素の上の通知は外側に届く
      vi.advanceTimersByTime(20);
    };
    at("pointerover", 20, 20);
    at("pointermove", 20, 20);
    vi.advanceTimersByTime(600);
    expect(bubbleText()).toBe("押せない理由");
    // 押せないボタンから外側の空いた所へ出たら、外側のヒントに切り替える
    at("pointermove", 200, 50);
    vi.advanceTimersByTime(600);
    expect(bubbleText()).toBe("外側");
  });

  it("空の data-tooltip では出さない", () => {
    const b = button({ "data-tooltip": "  " });
    pointer("pointerover", b);
    vi.advanceTimersByTime(600);
    expect(bubbleText()).toBeNull();
  });
});
