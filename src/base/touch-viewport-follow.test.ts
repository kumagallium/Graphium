// @vitest-environment jsdom
// 触る端末で、キーボードの裏の行を見せることと、スクロールで消えた ＋⠿ を戻すこと
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { SideMenuExtension } from "@blocknote/core/extensions";
import { BAR_GAP, SETTLE_MS, touchViewportFollowExtension } from "./touch-viewport-follow";

class FakeViewport extends EventTarget {
  height = 1024;
  width = 800;
  scale = 1;
  pageTop = 0;
  offsetTop = 0;
  offsetLeft = 0;
}

let viewport: FakeViewport;
let scrollBy: ReturnType<typeof vi.fn>;
// document に付けた聞き手を次のテストへ持ち越さないよう、外す
const mounted: any[] = [];

function setup({ touch = true, caretTop = 700 } = {}) {
  vi.stubGlobal("matchMedia", () => ({ matches: touch }));
  Object.defineProperty(navigator, "maxTouchPoints", { value: touch ? 5 : 0, configurable: true });
  const editor = BlockNoteEditor.create({
    initialContent: [{ id: "x", type: "paragraph", content: "a" }, { id: "y", type: "paragraph", content: "b" }],
    extensions: [touchViewportFollowExtension()],
  } as any) as any;
  const el = document.createElement("div");
  document.body.append(el);
  editor.mount(el);
  mounted.push(editor);
  const view = editor._tiptapEditor.view;
  view.hasFocus = () => true;
  view.coordsAtPos = () => ({ left: 10, right: 10, top: caretTop, bottom: caretTop + 20 });
  return { editor, view, sideMenu: editor.getExtension(SideMenuExtension) };
}

const openKeyboard = () => {
  viewport.height = 526;
  viewport.dispatchEvent(new Event("resize"));
};
const settle = () => vi.advanceTimersByTime(SETTLE_MS * 2 + 10);

beforeEach(() => {
  vi.useFakeTimers();
  viewport = new FakeViewport();
  scrollBy = vi.fn();
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("scrollBy", scrollBy);
  Object.defineProperty(document.documentElement, "scrollHeight", { value: 1024, configurable: true });
  const rect = { x: 0, y: 100, left: 0, top: 100, right: 500, bottom: 124, width: 500, height: 24 };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ ...rect, toJSON: () => rect }) as DOMRect,
  );
});

afterEach(() => {
  for (const editor of mounted.splice(0)) editor.unmount();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("キーボードが出たとき", () => {
  it("カーソルの行が裏に入ったら、見える位置へ送る", () => {
    setup({ caretTop: 700 });
    openKeyboard();
    settle();
    expect(scrollBy).toHaveBeenCalledTimes(1);
    const moved = 700 - scrollBy.mock.calls[0][1];
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(526);
  });

  it("見えている行は動かさない", () => {
    setup({ caretTop: 200 });
    openKeyboard();
    settle();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("出たあとに利用者が画面を動かしても、引き戻さない", () => {
    setup({ caretTop: 200 });
    openKeyboard();
    settle();
    viewport.pageTop = 498;
    viewport.dispatchEvent(new Event("scroll"));
    settle();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("マウスの端末では何もしない", () => {
    setup({ touch: false });
    openKeyboard();
    settle();
    expect(scrollBy).not.toHaveBeenCalled();
  });
});

describe("書式バーに掛かる行", () => {
  /** キーボードの上の書式バー（透明な帯と、その中の見えるバー）を置く */
  function addBar(top = 431, bandBottom = 502) {
    const band = document.body.appendChild(document.createElement("div"));
    band.className = "bn-mobile-formatting-toolbar";
    const bar = band.appendChild(document.createElement("div"));
    const base = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this === bar) return new DOMRect(100, top, 600, 46);
      if (this === band) return new DOMRect(0, top, 800, bandBottom - top);
      return base.call(this);
    });
  }
  const closeKeyboard = () => {
    viewport.height = 1024;
    viewport.dispatchEvent(new Event("resize"));
  };
  const nextFrame = () => vi.advanceTimersByTime(20);

  it("キーボードが出たあと、バーの裏の行をバーの上まで送る", () => {
    setup({ caretTop: 410 });
    addBar();
    openKeyboard();
    settle();
    // 行の下端 430 ＋ 間 8 − バーの上端 431
    expect(scrollBy).toHaveBeenCalledWith(0, 410 + 20 + BAR_GAP - 431);
  });

  it("バーより上に見えている行は動かさない", () => {
    setup({ caretTop: 300 });
    addBar();
    openKeyboard();
    settle();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("カーソルが動いて（改行など）バーに掛かったら送る", () => {
    const { view } = setup({ caretTop: 300 });
    addBar();
    openKeyboard();
    settle();
    expect(scrollBy).not.toHaveBeenCalled();
    view.coordsAtPos = () => ({ left: 10, right: 10, top: 420, bottom: 440 });
    document.dispatchEvent(new Event("selectionchange"));
    nextFrame();
    expect(scrollBy).toHaveBeenCalledWith(0, 440 + BAR_GAP - 431);
  });

  it("キーボードの裏（見えていない）の行には触らない", () => {
    setup({ caretTop: 600 });
    addBar();
    document.dispatchEvent(new Event("selectionchange"));
    nextFrame();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("最後の行で送る余地が無ければ、本文の下に余白を足し、キーボードを閉じたら外す", () => {
    const { view } = setup({ caretTop: 420 });
    addBar();
    // これ以上送れない
    Object.defineProperty(document.documentElement, "scrollHeight", { value: 526, configurable: true });
    openKeyboard();
    settle();
    expect(view.dom.style.paddingBottom).toBe(`${420 + 20 + BAR_GAP - 431}px`);
    closeKeyboard();
    expect(view.dom.style.paddingBottom).toBe("");
  });
});

describe("スクロールで消えた ＋⠿", () => {
  function scrollAway(sideMenu: any) {
    viewport.dispatchEvent(new Event("scroll"));
    sideMenu.hideMenuIfNotFrozen();
  }
  function show(editor: any, sideMenu: any) {
    sideMenu.store.setState({ show: true, referencePos: new DOMRect(), block: editor.getBlock("y") });
  }
  /** 出し直しの mousemove が届いた要素のブロック id */
  function watch() {
    const hit: (string | undefined)[] = [];
    const below = document.querySelector('[data-node-type="blockOuter"][data-id="y"] .bn-block-content')!;
    const menu = document.body.appendChild(document.createElement("div"));
    document.elementsFromPoint = () => [menu, below]; // 「/」メニューが重なっている
    document.addEventListener("mousemove", (e) =>
      hit.push((e.target as Element).closest("[data-node-type=blockOuter]")?.getAttribute("data-id") ?? undefined),
    );
    return hit;
  }

  it("動きが止まったら、出ていた行に戻す", () => {
    const { editor, sideMenu } = setup();
    const hit = watch();
    show(editor, sideMenu);
    scrollAway(sideMenu);
    expect(hit).toEqual([]);
    settle();
    expect(hit).toEqual(["y"]);
  });

  it("出ていなかったとき・打ち始めたあとは戻さない", () => {
    const { editor, view, sideMenu } = setup();
    const hit = watch();
    scrollAway(sideMenu);
    settle();
    show(editor, sideMenu);
    scrollAway(sideMenu);
    view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    settle();
    expect(hit).toEqual([]);
  });
});
