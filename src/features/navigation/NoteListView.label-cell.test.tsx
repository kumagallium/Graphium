// @vitest-environment jsdom
// 一覧のラベル列: 札 1 つと「+N」で 1 行に収める。「+N」を押すと残りが出て、ノートは開かない
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, getDisplayLabelName } from "../../i18n";
import { NoteListView } from "./NoteListView";
import type { GraphiumIndex } from "./index-file";

afterEach(cleanup);

// jsdom には matchMedia が無い。広い画面として描く
beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

const at = new Date().toISOString();
const label = (name: string) => ({ blockId: name, label: name, preview: "" });
const index: GraphiumIndex = {
  version: 1,
  updatedAt: at,
  notes: [
    { noteId: "s", title: "焼成 1 回目", modifiedAt: at, createdAt: at, headings: [], outgoingLinks: [], labels: ["material", "attribute", "procedure"].map(label) },
    { noteId: "m", title: "材料のメモ", modifiedAt: at, createdAt: at, headings: [], outgoingLinks: [], labels: [label("material")] },
  ],
};

describe("一覧のラベル列", () => {
  it("ステップの札と残りの数だけを出し、押すと残りが出る", async () => {
    const onOpenNote = vi.fn();
    render(<LocaleProvider><NoteListView noteIndex={index} onOpenNote={onOpenNote} onBack={() => {}} /></LocaleProvider>);
    const row = (await screen.findByText("焼成 1 回目")).closest("tr")!;
    const name = getDisplayLabelName;
    expect(row.textContent).toContain(name("procedure"));
    expect(row.textContent).not.toContain(name("material"));
    const more = [...row.querySelectorAll("button")].find((b) => b.textContent === "+2")!;
    expect(more.getAttribute("data-tooltip")).toBe(`${name("material")} · ${name("attribute")}`);

    fireEvent.click(more);
    expect(row.textContent).toContain(name("material"));
    expect(row.textContent).toContain(name("attribute"));

    fireEvent.click(more);
    expect(row.textContent).not.toContain(name("material"));
    expect(onOpenNote).not.toHaveBeenCalled();
  });

  it("ラベルが 1 つなら、数は出さない", async () => {
    render(<LocaleProvider><NoteListView noteIndex={index} onOpenNote={() => {}} onBack={() => {}} /></LocaleProvider>);
    const row = (await screen.findByText("材料のメモ")).closest("tr")!;
    expect(row.textContent).toContain(getDisplayLabelName("material"));
    expect(row.textContent).not.toContain("+1");
  });
});
