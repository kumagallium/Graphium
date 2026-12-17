// @vitest-environment jsdom
// 画面キーボードで画面がずれた iPad（WebKit）で、fixed のメニューが隠れないこと
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computePosition, hide } from "@floating-ui/dom";
import { fixedFloatingPlatform } from "./fixed-floating-platform";

const rect = (top: number, height: number, left = 0, width = 800) =>
  ({ x: left, y: top, top, left, width, height, right: left + width, bottom: top + height }) as DOMRect;

/** 高さ 1024 の画面に、キーボードで 526 だけ見えている状態を作る */
function setup(offsetTop: number, caretTop: number) {
  vi.stubGlobal("visualViewport", { width: 800, height: 526, offsetTop, offsetLeft: 0 });
  const scroller = document.createElement("div");
  scroller.style.overflow = "auto";
  const line = document.createElement("p");
  scroller.append(line);
  const menu = document.createElement("div");
  menu.style.position = "fixed";
  document.body.append(scroller, menu);
  scroller.getBoundingClientRect = () => rect(45 - offsetTop, 979);
  Object.defineProperties(scroller, {
    clientWidth: { value: 800 },
    clientHeight: { value: 979 },
    offsetWidth: { value: 800 },
    offsetHeight: { value: 979 },
  });
  const reference = { getBoundingClientRect: () => rect(caretTop, 24, 50, 1), contextElement: line };
  const run = async (platform?: typeof fixedFloatingPlatform) =>
    (await computePosition(reference, menu, { strategy: "fixed", platform, middleware: [hide()] }))
      .middlewareData.hide?.referenceHidden;
  return { run };
}

describe("fixedFloatingPlatform", () => {
  beforeEach(() => {
    // floating-ui は WebKit かどうかを最初の 1 回だけ調べて覚えるので、全部のテストで揃える
    vi.stubGlobal("CSS", { supports: (p: string) => p === "-webkit-backdrop-filter" });
  });
  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("画面が 498px ずれていても、見えている行のメニューを隠さない", async () => {
    const { run } = setup(498, 280);
    // 素の floating-ui は隠す。ここが false になったら上流で直ったので、この platform は外せる
    expect(await run()).toBe(true);
    expect(await run(fixedFloatingPlatform)).toBe(false);
  });

  it("キーボードの裏に回った行のメニューは隠したまま", async () => {
    const { run } = setup(498, 560);
    expect(await run(fixedFloatingPlatform)).toBe(true);
  });

  it("ずれが無ければ素の floating-ui と同じ", async () => {
    const { run } = setup(0, 280);
    expect(await run()).toBe(false);
    expect(await run(fixedFloatingPlatform)).toBe(false);
  });
});
