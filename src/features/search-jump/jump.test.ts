// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { findTermBlock, jumpToSearchTerm } from "./jump";

const block = (id: string, text: string) =>
  `<div data-node-type="blockOuter" data-id="${id}"><div class="bn-block-content">${text}</div></div>`;

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
  document.head.innerHTML = "";
});

describe("findTermBlock", () => {
  it("全部の語を含むブロックを先に、無ければ 1 語を含むブロックを返す", () => {
    document.body.innerHTML = block("a", "相対密度の話") + block("b", "相対密度 96%");
    expect(findTermBlock(document.body, "相対密度 96")?.getAttribute("data-id")).toBe("b");
    expect(findTermBlock(document.body, "相対密度 77")?.getAttribute("data-id")).toBe("a");
    expect(findTermBlock(document.body, "無い")).toBeNull();
  });
});

describe("jumpToSearchTerm", () => {
  it("後から描かれた本文を待って移り、色は少しで消える", () => {
    vi.useFakeTimers();
    jumpToSearchTerm("n1", "96");
    document.body.innerHTML = `<div data-note-root="n1">${block("x", "密度 96")}</div>`;
    const scroll = vi.fn();
    document.querySelector('[data-id="x"]')!.scrollIntoView = scroll;
    vi.advanceTimersByTime(300);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.getElementById("search-jump-flash")).not.toBeNull();
    vi.advanceTimersByTime(2000);
    expect(document.getElementById("search-jump-flash")).toBeNull();
  });
});
