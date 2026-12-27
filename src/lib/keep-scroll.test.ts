// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anchorAtTop, anchorBeforeBlock, holdScroll, peekPendingScroll, setPendingScroll } from "./keep-scroll";

/** 枠（上端 100）の中に、文書の先頭から数えた位置 [上, 下] のブロックを並べる */
function layout(html: string, at: Record<string, [number, number]>) {
  document.body.innerHTML = `<div id="pane">${html}</div>`;
  const pane = document.getElementById("pane")!;
  pane.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
  for (const el of pane.querySelectorAll<HTMLElement>("[data-id]")) {
    el.getBoundingClientRect = () => {
      const [top, bottom] = at[el.dataset.id!];
      const y = 100 - pane.scrollTop;
      return { top: top + y, bottom: bottom + y, height: bottom - top } as DOMRect;
    };
  }
  return pane;
}
const b = (id: string, inner = "") => `<div data-node-type="blockOuter" data-id="${id}">${inner}</div>`;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  setPendingScroll("n", null);
});

describe("目印の選び方", () => {
  it("切り口の直前のステップの、見えている最後のブロックの下端を使う", () => {
    const pane = layout(b("s1", b("text") + b("table")) + b("s2"), {
      s1: [0, 900],
      text: [800, 850],
      table: [850, 850], // 欄にまとめられて見えない表
      s2: [900, 1200],
    });
    pane.scrollTop = 500;
    expect(anchorBeforeBlock(pane, "s2")).toEqual({ blockId: "text", edge: "bottom", offset: 350 });
    expect(anchorBeforeBlock(pane, "s1")).toBeNull();
    expect(anchorBeforeBlock(pane, "none")).toBeNull();
  });

  it("id に引用符や改行があっても、そのブロックを見つける", () => {
    const odd = 'x"]\n';
    const pane = layout(b("s1") + b("s2"), { s1: [0, 400], [odd]: [400, 900] });
    pane.querySelectorAll<HTMLElement>("[data-id]")[1].dataset.id = odd;
    expect(anchorBeforeBlock(pane, odd)).toEqual({ blockId: "s1", edge: "bottom", offset: 400 });
  });

  it("上端に見えている最初のブロックを使う。先頭にいるときは無し", () => {
    const pane = layout(b("a") + b("b"), { a: [0, 500], b: [500, 900] });
    expect(anchorAtTop(pane)).toBeNull();
    pane.scrollTop = 480;
    expect(anchorAtTop(pane)).toEqual({ blockId: "b", edge: "top", offset: 20 });
  });
});

describe("作り直したあとに合わせる", () => {
  it("ブロックがあとから現れても、幅が変わって位置がずれても、同じ高さに合わせる", () => {
    const at: Record<string, [number, number]> = { a: [800, 850] };
    const pane = layout("", at);
    const onEnd = vi.fn();
    holdScroll(pane, { blockId: "a", edge: "bottom", offset: 350 }, onEnd);
    expect(pane.scrollTop).toBe(0);
    const el = document.createElement("div");
    el.dataset.id = "a";
    el.dataset.nodeType = "blockOuter";
    el.getBoundingClientRect = () =>
      ({ bottom: at.a[1] + 100 - pane.scrollTop, height: 50 }) as DOMRect;
    pane.append(el);
    vi.advanceTimersByTime(60);
    expect(pane.scrollTop).toBe(500);
    at.a = [1000, 1050];
    vi.advanceTimersByTime(60);
    expect(pane.scrollTop).toBe(700);
    vi.advanceTimersByTime(2000);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("利用者が触ったら、そこでやめる", () => {
    const at: Record<string, [number, number]> = { a: [800, 850] };
    const pane = layout(b("a"), at);
    const onEnd = vi.fn();
    holdScroll(pane, { blockId: "a", edge: "bottom", offset: 350 }, onEnd);
    expect(pane.scrollTop).toBe(500);
    window.dispatchEvent(new Event("wheel"));
    pane.scrollTop = 120;
    vi.advanceTimersByTime(500);
    expect(pane.scrollTop).toBe(120);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("目印が現れなければ、待つのをやめる", () => {
    const onEnd = vi.fn();
    holdScroll(layout("", {}), { blockId: "a", edge: "top", offset: 0 }, onEnd);
    vi.advanceTimersByTime(5000);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

it("引き継ぎの控えは、時間がたったら使わない", () => {
  const anchor = { blockId: "a", edge: "top", offset: 0 } as const;
  setPendingScroll("n", anchor);
  expect(peekPendingScroll("n")).toEqual(anchor);
  vi.advanceTimersByTime(11_000);
  expect(peekPendingScroll("n")).toBeNull();
});
