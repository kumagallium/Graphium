// @vitest-environment jsdom
// 手書きの欄の道具を指で押したとき、外側の本文にカーソルを移さない。
// iPadOS は touchend を止めないと擬似のマウス操作を出し、本文の先頭へ飛んでキーボードが出る

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { InkBlockView } from "./view";

beforeEach(() => {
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
