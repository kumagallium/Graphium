// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import { CompareNotesView, type CompareIndexNote } from "./CompareNotesView";
import { collectNoteValues } from "./compare-notes";
import { sampleDoc, sinterDoc } from "./sample";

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

const sinter: Record<string, any> = {
  same1: sinterDoc("same1", "920 ℃", "Relative density 73%"),
  same2: sinterDoc("same2", "920 ℃", "Relative density 71%"),
  gap1: sinterDoc("gap1", "750 ℃"),
  gap2: sinterDoc("gap2", ""),
  gap3: sinterDoc("gap3", "800 ℃"),
};
const showSinter = (ids: string[], over: Partial<Parameters<typeof CompareNotesView>[0]> = {}) =>
  show(ids, {
    notes: ids.map((id, i) => ({ ...entry(id, `2026-0${i + 1}`), title: `Sample ${i + 1}` })),
    loadDoc: async (id) => sinter[id],
    ...over,
  });

it("既定では今までと同じ文言と読み上げで、範囲の行も tooltip も出さない", async () => {
  const { unmount } = showSinter(["same1", "same2"]);
  await screen.findByTestId("compare-table");
  expect(screen.getByText("No values differ.")).toBeTruthy();
  expect(screen.queryByText(/This table compares/)).toBeNull();
  unmount();
  showSinter(["gap1", "gap2", "gap3"]);
  const changed = await screen.findByRole("button", { name: "800 ℃ (changed from the note above)" });
  expect(changed.getAttribute("data-tooltip")).toBeNull();
  expect(screen.getByText("Not written")).toBeTruthy();
  expect(screen.getByText("Highlighted values changed from the note above")).toBeTruthy();
});

it("改善案: ステップの値が同じなら、比べた範囲も示す", async () => {
  showSinter(["same1", "same2"], { explain: "proposed" });
  await screen.findByTestId("compare-table");
  expect(screen.getByText("The values compared in steps are the same.")).toBeTruthy();
  expect(screen.getByText(/This table compares values in step fields/)).toBeTruthy();
  expect(screen.queryByText("No values differ.")).toBeNull();
});

it("改善案: 強調した値に比べた元を添え、空欄の文言を変え、値を押すとステップを開く", async () => {
  const { props } = showSinter(["gap1", "gap2", "gap3"], { explain: "proposed" });
  const label = "800 ℃ (differs from 750 ℃ in “Sample 1”)";
  const changed = await screen.findByRole("button", { name: label });
  expect(changed.getAttribute("data-tooltip")).toBe(label);
  expect(screen.getByText("No value here")).toBeTruthy();
  expect(screen.getByText(/differ from the nearest value above/)).toBeTruthy();
  expect(screen.getByText(/This table compares/)).toBeTruthy();
  fireEvent.click(changed);
  expect(props.onOpenStep).toHaveBeenCalledWith("gap3", "gap3-sinter");
});

it("ステップの外の印の値は比べない（範囲の説明の根拠）", () => {
  const marked = (id: string) => ({
    id,
    type: "paragraph",
    props: {},
    content: [{ type: "text", text: "温度: 900 ℃", styles: { inlineAttribute: `${id}-v` } }],
    children: [],
  });
  const page = (blocks: any[]) => ({ noteId: "n", title: "n", page: { blocks, labels: {} } });
  expect(collectNoteValues(page([marked("out")]))).toEqual([]);
  const step = { id: "s", type: "step", props: {}, content: [], children: [marked("in")] };
  expect(collectNoteValues(page([marked("out"), step])).map((v) => v.value)).toEqual(["900 ℃"]);
});
