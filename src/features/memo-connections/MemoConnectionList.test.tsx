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
const EMPTY = /つなげたメモは、まだありません|No connected memos yet/;
const MISSING = /もうありません|No longer exists/;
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

  it("リアクションは軸と相手のメモに出し、ノートと消えたメモには出さない", () => {
    const asked: string[] = [];
    render(
      <LocaleProvider>
        <MemoConnectionList
          items={[
            { key: "a|b", a: { id: "a", text: "軸", createdAt: AT }, b: { id: "b", text: "相手", createdAt: AT }, keptAt: AT },
            { key: "a|n", a: { id: "a", text: "軸", createdAt: AT }, b: { id: "n", kind: "note", text: "ノート", createdAt: AT }, keptAt: AT },
            { key: "a|x", a: { id: "a", text: "軸", createdAt: AT }, b: null, keptAt: AT },
          ]}
          onNoteChange={() => {}}
          onRemove={() => {}}
          renderReactions={(id) => {
            asked.push(id);
            return null;
          }}
        />
      </LocaleProvider>,
    );
    expect([...new Set(asked)].sort()).toEqual(["a", "b"]);
  });
});
