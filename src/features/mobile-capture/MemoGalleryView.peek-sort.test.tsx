// @vitest-environment jsdom
// メモ一覧の並び替えと、メモのサイドピークのテスト。文言は既定の en で照合する。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("../reactions/reaction-store", async (load) => ({
  ...(await load<typeof import("../reactions/reaction-store")>()),
  reactionsAvailable: () => true,
}));

import { LocaleProvider } from "../../i18n";
import { MemoGalleryView } from "./MemoGalleryView";
import type { CaptureIndex } from "./capture-store";

window.matchMedia = ((query: string) => ({
  matches: true,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
class NoopObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopObserver;

// 索引の並びは日付順とは限らない
const INDEX: CaptureIndex = {
  version: 1,
  updatedAt: "",
  captures: [
    { id: "m2", text: "Beta", createdAt: "2026-01-02T00:00:00.000Z" },
    { id: "m3", text: "Alpha", createdAt: "2026-01-03T00:00:00.000Z" },
    { id: "m1", text: "Gamma", createdAt: "2026-01-01T00:00:00.000Z" },
  ],
};

function view(props: Partial<Parameters<typeof MemoGalleryView>[0]> = {}) {
  return (
    <LocaleProvider>
      <MemoGalleryView captureIndex={INDEX} loading={false} onBack={() => {}} {...props} />
    </LocaleProvider>
  );
}
const rows = () =>
  Array.from(document.querySelectorAll("tbody tr")).map((r) => /Alpha|Beta|Gamma/.exec(r.textContent ?? "")?.[0]);
const peek = () => document.querySelector<HTMLElement>("[data-test=memoSidePeek]");

beforeEach(() => localStorage.setItem("graphium:memoViewMode", "list"));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("メモ一覧の並び替え", () => {
  it("既定は作成日の新しい順。見出しを押すと向きが変わる", () => {
    render(view());
    expect(rows()).toEqual(["Alpha", "Beta", "Gamma"]);
    fireEvent.click(screen.getByRole("columnheader", { name: /↓/ }));
    expect(rows()).toEqual(["Gamma", "Beta", "Alpha"]);
  });
});

describe("メモのサイドピーク", () => {
  it("リアクションのボタンがあり、開いたまま次のメモへ移れて、Esc で閉じる", () => {
    render(view());
    fireEvent.click(screen.getByText("Alpha"));
    expect(peek()!.textContent).toContain("Alpha");
    expect(within(peek()!).getByRole("group")).toBeTruthy();
    fireEvent.click(screen.getByText("Beta"));
    expect(peek()!.textContent).toContain("Beta");
    expect(peek()!.textContent).not.toContain("Alpha");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(peek()).toBeNull();
  });

  it("書き直しの保存に失敗したら、書きかけを残して知らせる", async () => {
    render(view({ onEditMemo: () => Promise.reject(new Error("x")) }));
    fireEvent.click(screen.getByText("Alpha"));
    fireEvent.click(within(peek()!).getByRole("button", { name: "Edit memo" }));
    const box = within(peek()!).getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Alpha 2" } });
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await waitFor(() => expect(within(peek()!).getByRole("alert")).toBeTruthy());
    expect(box.value).toBe("Alpha 2");
  });

  it("索引の本文が変わると、開いているピークにも映る。削除されたら閉じる", () => {
    const { rerender } = render(view());
    fireEvent.click(screen.getByText("Alpha"));
    const change = (patch: object) => ({
      ...INDEX,
      captures: INDEX.captures.map((c) => (c.id === "m3" ? { ...c, ...patch } : c)),
    });
    rerender(view({ captureIndex: change({ text: "Alpha new" }) }));
    expect(peek()!.textContent).toContain("Alpha new");
    rerender(view({ captureIndex: change({ deletedAt: "2026-01-04T00:00:00.000Z" }) }));
    expect(peek()).toBeNull();
  });
});
