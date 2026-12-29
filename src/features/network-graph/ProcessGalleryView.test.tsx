// @vitest-environment jsdom
// 狭い幅では一覧だけを出し、行を押すと図に切り替わる。広い幅では並べる

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("./step-flow-view", () => ({ StepFlowView: () => <div data-testid="flow" /> }));

import { LocaleProvider, t } from "../../i18n";
import { ProcessGalleryView, SPLIT_MIN_WIDTH } from "./ProcessGalleryView";
import type { ProcessIndex, ProcessIndexEntry } from "./process-index";

const entry = (noteId: string, title: string, modified: string): ProcessIndexEntry =>
  ({
    noteId,
    title,
    sourceModifiedAt: modified,
    summary: { stepCount: 1, materialCount: 0, toolCount: 0, attributeCount: 0, outputCount: 0, branching: false },
    graph: { steps: [{ id: `${noteId}-s`, name: "Mix" }], entities: [], edges: [] },
  }) as unknown as ProcessIndexEntry;

const INDEX = {
  version: 1,
  updatedAt: "2026-01-02T00:00:00Z",
  processes: [entry("a", "Note A", "2026-01-02T00:00:00Z"), entry("b", "Note B", "2026-01-01T00:00:00Z")],
} as unknown as ProcessIndex;

let width = 0;
let resized: () => void = () => {};
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, width, 600));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const view = (index: ProcessIndex = INDEX) => (
  <LocaleProvider>
    <ProcessGalleryView
      processIndex={index}
      onBack={() => {}}
      onNavigateNote={() => {}}
      onForkProcess={async () => "x"}
      hideHeader
    />
  </LocaleProvider>
);
const row = (title: string) => screen.getAllByText(title).map((el) => el.closest("button")).find(Boolean)!;
const listHidden = () => !!row("Note B").closest(".hidden");

describe("ProcessGalleryView の幅", () => {
  it("狭い幅では一覧だけを出し、押すと図、戻ると一覧。検索の文字は残る", () => {
    width = SPLIT_MIN_WIDTH - 1;
    render(view());
    expect(screen.queryByTestId("flow")).toBeNull();
    expect(row("Note A").getAttribute("aria-current")).toBe("false");

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Note" } });
    fireEvent.click(row("Note B"));
    expect(screen.queryByTestId("flow")).not.toBeNull();
    expect(listHidden()).toBe(true);
    expect(screen.getByText(t("process.openNote"))).toBeTruthy();

    fireEvent.click(screen.getByText(t("process.backToList")));
    expect(screen.queryByTestId("flow")).toBeNull();
    expect(listHidden()).toBe(false);
    expect(row("Note B").getAttribute("aria-current")).toBe("true");
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Note");
  });

  it("広い幅では先頭の図を並べて出し、戻るボタンは出さない。幅が変われば切り替わる", () => {
    width = SPLIT_MIN_WIDTH;
    render(view());
    expect(screen.queryByTestId("flow")).not.toBeNull();
    expect(listHidden()).toBe(false);
    expect(screen.queryByText(t("process.backToList"))).toBeNull();

    width = 390;
    act(() => resized());
    expect(screen.queryByTestId("flow")).toBeNull();
    expect(listHidden()).toBe(false);
  });

  it("図を開いているノートが無くなったら、一覧に戻る", () => {
    width = 390;
    const { rerender } = render(view());
    fireEvent.click(row("Note B"));
    rerender(view({ ...INDEX, processes: [INDEX.processes[0]] }));
    expect(screen.queryByTestId("flow")).toBeNull();
    expect(row("Note A").closest(".hidden")).toBeNull();
  });
});
