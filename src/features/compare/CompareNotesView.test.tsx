// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "../../i18n";
import { CompareNotesView, type CompareIndexNote } from "./CompareNotesView";
import { collectNoteValues } from "./compare-notes";
import { plainDoc, sampleDoc, sinterDoc } from "./sample";

// 本文の表示はブロック一式を読み込む。jsdom では pdf.js が動かないので差し替える
vi.mock("react-pdf", () => ({ Document: () => null, Page: () => null, pdfjs: { GlobalWorkerOptions: {} } }));

afterEach(cleanup);

const entry = (noteId: string, createdAt: string, modifiedAt = createdAt): CompareIndexNote => ({
  noteId,
  title: noteId,
  createdAt,
  modifiedAt,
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
    ["250 °C", "No value here"],
  ]);
  expect(screen.getByTestId("compare-same").textContent).toContain("40 min");
});

const plainDocs: Record<string, any> = {
  first: plainDoc("first", "こね上げ 24 ℃ だった"),
  second: plainDoc("second", "一次発酵を冷蔵にした"),
};

it("値が無ければ本文を並べ、切り替えは出さない", async () => {
  const { props } = show(["second", "first"], { loadDoc: async (id) => plainDocs[id] ?? null });
  await screen.findByTestId("compare-bodies");
  expect(screen.getByText(/so the text of the notes is shown/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Conditions table" })).toBeNull();
  expect(screen.queryByTestId("compare-table")).toBeNull();
  await screen.findByText("こね上げ 24 ℃ だった");
  expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["first", "second"]);
  expect(screen.queryByLabelText(/^Remove/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "second" }));
  expect(props.onOpenNote).toHaveBeenCalledWith("second");
});

it("値が 2 件以上なら表が先で、本文に切り替えられる", async () => {
  const { props } = show(["first", "second", "third"]);
  await screen.findByTestId("compare-table");
  expect(screen.queryByTestId("compare-bodies")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Text" }));
  expect(screen.getByTestId("compare-bodies")).toBeTruthy();
  expect(screen.queryByText(/so the text of the notes is shown/)).toBeNull();
  expect(screen.getAllByRole("region")).toHaveLength(3);
  fireEvent.click(screen.getByLabelText("Remove “second”"));
  expect(props.onChangeNoteIds).toHaveBeenCalledWith(["first", "third"]);
  fireEvent.click(screen.getByRole("button", { name: "Conditions table" }));
  expect(screen.getByTestId("compare-table")).toBeTruthy();
});

it("値のあるノートが 1 件だけなら本文を並べる", async () => {
  show(["first", "second"], { loadDoc: async (id) => (id === "first" ? docs.first : plainDocs.second) });
  await screen.findByTestId("compare-bodies");
  expect(screen.queryByTestId("compare-table")).toBeNull();
  await screen.findByText("一次発酵を冷蔵にした");
});

it("ステップの無いノートも足せる", async () => {
  const { props } = show(["first", "second"]);
  await screen.findByTestId("compare-table");
  fireEvent.click(screen.getByText("Add a note"));
  fireEvent.click(await screen.findByText("third"));
  expect(props.onChangeNoteIds).toHaveBeenCalledWith(["first", "second", "third"]);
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

it("ステップの値が同じなら、比べた範囲も示す", async () => {
  showSinter(["same1", "same2"]);
  await screen.findByTestId("compare-table");
  expect(screen.getByText("The values compared in steps are the same.")).toBeTruthy();
  expect(screen.getByText(/This table compares values in step fields/)).toBeTruthy();
});

it("空欄を飛ばして比べ、強調した値に比べた元を添え、値を押すとステップを開く", async () => {
  const { props } = showSinter(["gap1", "gap2", "gap3"]);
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
