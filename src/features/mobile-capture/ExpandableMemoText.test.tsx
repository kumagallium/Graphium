// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { ExpandableMemoText } from "./ExpandableMemoText";

// jsdom はレイアウトを計算しないので、あふれているかどうかを高さの差し替えで作る
function mockHeights(scrollHeight: number, clientHeight: number) {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(scrollHeight);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(clientHeight);
}

function renderText(variant: "card" | "row", onParentClick = vi.fn(), onParentMouseDown = vi.fn()) {
  render(
    <LocaleProvider>
      <div onClick={onParentClick} onMouseDown={onParentMouseDown}>
        <ExpandableMemoText text="long memo text" variant={variant} />
      </div>
    </LocaleProvider>,
  );
  return { onParentClick, onParentMouseDown };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe.each(["card", "row"] as const)("ExpandableMemoText (%s)", (variant) => {
  const clamp = variant === "card" ? "line-clamp-4" : "line-clamp-1";

  it("収まっているメモには開閉のボタンを出さない", () => {
    mockHeights(20, 20);
    renderText(variant);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("long memo text").className).toContain(clamp);
  });

  it("切れているメモは、ボタンでその場で全文に伸び、もう一度押すと戻る", () => {
    mockHeights(200, 20);
    const { onParentClick, onParentMouseDown } = renderText(variant);
    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");

    fireEvent.mouseDown(button);
    fireEvent.click(button);
    expect(screen.getByText("long memo text").className).not.toContain(clamp);
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("long memo text").className).toContain(clamp);

    // カード・行のクリック（詳細を開く）と、行のドラッグ範囲選択を起こさない
    expect(onParentClick).not.toHaveBeenCalled();
    expect(onParentMouseDown).not.toHaveBeenCalled();
  });
});
