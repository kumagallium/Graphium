// @vitest-environment jsdom
// MemoConnectionList の最小のテスト（空・消えたメモ・外す）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { MemoConnectionList, type MemoConnectionListItem } from "./MemoConnectionList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const AT = "2026-01-01T00:00:00.000Z";
const EMPTY = /残したつながりは、まだありません|No kept connections yet/;
const MISSING = /このメモは、もうありません|This memo no longer exists/;
const REMOVE = /^(外す|Remove)$/;

function renderList(items: MemoConnectionListItem[], onRemove = vi.fn()) {
  const utils = render(
    <LocaleProvider>
      <MemoConnectionList items={items} onNoteChange={() => {}} onRemove={onRemove} />
    </LocaleProvider>,
  );
  return { ...utils, onRemove };
}

describe("MemoConnectionList", () => {
  it("0 件なら空の文言を出す", () => {
    const { getByText } = renderList([]);
    expect(getByText(EMPTY)).toBeTruthy();
  });

  it("片方が null の項目は「もうありません」を出す", () => {
    const { getByText } = renderList([
      { key: "a|b", a: { id: "a", text: "残っているメモ", createdAt: AT }, b: null, keptAt: AT },
    ]);
    expect(getByText(MISSING)).toBeTruthy();
  });

  it("「外す」を押すと onRemove がキー付きで呼ばれる", () => {
    const { getByText, onRemove } = renderList([
      { key: "a|b", a: { id: "a", text: "メモ A", createdAt: AT }, b: { id: "b", text: "メモ B", createdAt: AT }, keptAt: AT },
    ]);
    fireEvent.click(getByText(REMOVE));
    expect(onRemove).toHaveBeenCalledWith("a|b");
  });
});
