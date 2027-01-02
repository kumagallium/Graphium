// @vitest-environment jsdom
// 手書きの欄の道具を指で押したとき、外側の本文にカーソルを移さない。
// iPadOS は touchend を止めないと擬似のマウス操作を出し、本文の先頭へ飛んでキーボードが出る

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { InkBlockView } from "./view";
import { __resetPenSeenForTest } from "../../features/ink/InkSurface";

beforeEach(() => {
  __resetPenSeenForTest();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("道具を指で押すと、ボタンは動き、擬似のマウス操作は出させない", () => {
  const block = { id: "ink-1", type: "ink", props: { strokes: "", height: 280, zoom: 1 } };
  const editor = { isEditable: true, getBlock: () => block, updateBlock: () => {} };
  const { container } = render(
    <LocaleProvider>
      <InkBlockView block={block as any} editor={editor as any} />
    </LocaleProvider>,
  );
  const red = container.querySelectorAll<HTMLButtonElement>("button.rounded-full")[1];
  expect(red.getAttribute("aria-pressed")).toBe("false");

  fireEvent.pointerDown(red, { pointerType: "touch" });
  fireEvent.pointerUp(red, { pointerType: "touch" });
  const touchEnd = createEvent.touchEnd(red, { cancelable: true });
  fireEvent(red, touchEnd);

  expect(red.getAttribute("aria-pressed")).toBe("true");
  expect(touchEnd.defaultPrevented).toBe(true);
});

function mountBlock() {
  const block = { id: "ink-1", type: "ink", props: { strokes: "", height: 280, zoom: 1 } };
  const editor = { isEditable: true, getBlock: () => block, updateBlock: () => {} };
  return render(
    <LocaleProvider>
      <InkBlockView block={block as any} editor={editor as any} />
    </LocaleProvider>,
  );
}
const penAt = { pointerId: 1, pointerType: "pen", clientX: 10, clientY: 10, pressure: 0.5, button: 0 };

it("「指で書く」は、ペンを使ったことが無い端末には出さない", () => {
  const { container } = mountBlock();
  expect(container.querySelector('[data-test="ink-finger"]')).toBeNull();
});

it("ペンを使うと「指で書く」が出て、入れたあとペンが触れると戻る", () => {
  const { container, getByTestId } = mountBlock();
  const canvas = getByTestId("ink-canvas");
  fireEvent.pointerDown(canvas, penAt);
  fireEvent.pointerUp(canvas, penAt);
  const button = () => container.querySelector<HTMLButtonElement>('[data-test="ink-finger"]');
  expect(button()?.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(button()!);
  expect(button()?.getAttribute("aria-pressed")).toBe("true");
  fireEvent.pointerDown(canvas, penAt);
  fireEvent.pointerUp(canvas, penAt);
  expect(button()?.getAttribute("aria-pressed")).toBe("false");
});

it("取り消しで画像に戻ったブロックには、遅れた書きかけを書かない", () => {
  let current = { id: "ink-1", type: "ink", props: { strokes: "", height: 280, zoom: 1 } };
  const updateBlock = vi.fn();
  const editor = { isEditable: true, getBlock: () => current, updateBlock };
  const { getByTestId, unmount } = render(
    <LocaleProvider>
      <InkBlockView block={current as any} editor={editor as any} />
    </LocaleProvider>,
  );
  const canvas = getByTestId("ink-canvas");
  fireEvent.pointerDown(canvas, penAt);
  fireEvent.pointerUp(canvas, penAt);
  current = { ...current, type: "image" };
  unmount();
  expect(updateBlock).not.toHaveBeenCalled();
});
