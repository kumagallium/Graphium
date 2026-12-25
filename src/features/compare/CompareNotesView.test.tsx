// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import { CompareNotesView, type CompareIndexNote } from "./CompareNotesView";
import { sampleDoc } from "./sample";

afterEach(cleanup);

const entry = (noteId: string, createdAt: string, modifiedAt = createdAt): CompareIndexNote => ({
  noteId,
  title: noteId,
  createdAt,
  modifiedAt,
  steps: [{}],
});
const docs: Record<string, any> = {
  first: sampleDoc("first", "230 °C", "7.2 cm"),
  second: sampleDoc("second", "250 °C", "8.1 cm"),
  third: sampleDoc("third", "250 °C", null),
};
const notes = [entry("third", "2026-03"), entry("second", "2026-02"), entry("first", "2026-01")];

function show(noteIds: string[], over: Partial<Parameters<typeof CompareNotesView>[0]> = {}) {
  const props = {
    noteIds,
    notes,
    loadDoc: async (id: string) => docs[id] ?? null,
    onBack: vi.fn(),
    onChangeNoteIds: vi.fn(),
    onOpenNote: vi.fn(),
    onOpenStep: vi.fn(),
    ...over,
  };
  return { props, ...render(<CompareNotesView {...props} />, { wrapper: LocaleProvider }) };
}

it("古い順に並べ、上から変わった値だけに印を付ける", async () => {
  const { container } = show(["third", "first", "second"]);
  await screen.findByTestId("compare-table");
  const cells = [...container.querySelectorAll("tbody tr")].map((tr) =>
    [...tr.querySelectorAll("td")].map((td) => `${td.textContent}${td.dataset.changed ? "*" : ""}`),
  );
  expect(cells).toEqual([
    ["230 °C", "7.2 cm"],
    ["250 °C*", "8.1 cm*"],
    ["250 °C", "Not written"],
  ]);
  expect(screen.getByTestId("compare-same").textContent).toContain("40 min");
});

it("値を押すと、その値のあるステップを開く", async () => {
  const { props } = show(["first", "second"]);
  fireEvent.click(await screen.findByText("250 °C"));
  expect(props.onOpenStep).toHaveBeenCalledWith("second", "second-bake");
});

it("ノートを足せて、3 件以上なら外せる", async () => {
  const { props, unmount } = show(["first", "second"]);
  await screen.findByTestId("compare-table");
  expect(screen.queryByLabelText(/^Remove/)).toBeNull();
  fireEvent.click(screen.getByText("Add a note"));
  fireEvent.click(await screen.findByText("third"));
  expect(props.onChangeNoteIds).toHaveBeenCalledWith(["first", "second", "third"]);
  unmount();
  const three = show(["first", "second", "third"]);
  fireEvent.click(await screen.findByLabelText("Remove “second”"));
  expect(three.props.onChangeNoteIds).toHaveBeenCalledWith(["first", "third"]);
});

it("読めないノートは名前を出し、残りで比べる", async () => {
  show(["first", "second", "third"], { loadDoc: async (id) => (id === "third" ? Promise.reject(new Error("x")) : docs[id]) });
  expect((await screen.findByRole("status")).textContent).toContain("third");
  expect(screen.getByTestId("compare-table")).toBeTruthy();
});

it("ノートが保存されたら読み直す", async () => {
  const loadDoc = vi.fn(async (id: string) => docs[id]);
  const { props, rerender } = show(["first", "second"], { loadDoc });
  await screen.findByTestId("compare-table");
  loadDoc.mockImplementation(async (id) => (id === "second" ? sampleDoc("second", "260 °C", "8.1 cm") : docs[id]));
  rerender(<CompareNotesView {...props} notes={[entry("first", "2026-01"), entry("second", "2026-02", "2026-04")]} />);
  await waitFor(() => expect(screen.getByText("260 °C")).toBeTruthy());
});

it("値の無いノートは表に入れずに名前を出し、同じ値は下にまとめたままにする", async () => {
  const plain = { version: 6, title: "plain", pages: [{ id: "main", title: "plain", blocks: [], labels: {} }] } as any;
  const { container } = show(["first", "second", "plain"], {
    notes: [...notes, entry("plain", "2026-01-15")],
    loadDoc: async (id) => (id === "plain" ? plain : docs[id]),
  });
  await screen.findByTestId("compare-table");
  expect(container.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(container.querySelectorAll("tbody tr:first-child td")).toHaveLength(2);
  expect(screen.getByRole("status").textContent).toContain("plain");
  expect(screen.getByTestId("compare-same").textContent).toContain("40 min");
});
