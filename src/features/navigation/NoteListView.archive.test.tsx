// @vitest-environment jsdom
// 行のアーカイブは、その場で「アーカイブしました　元に戻す」になり、数秒で消える。
// あわせて、「＋ フォルダ」の候補に中身の無いフォルダも出ることを確かめる。
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { folderSuggestions } from "../note-context/context-tags";
import { REMOVAL_DELAY_MS } from "../mobile-capture/inbox/delayed-removal";
import { NoteListView } from "./NoteListView";
import type { NoteIndexEntry } from "./index-file";

const entry = (noteId: string, day: number): NoteIndexEntry => ({
  noteId,
  source: "human",
  title: noteId,
  modifiedAt: `2026-01-0${day}T00:00:00.000Z`,
  createdAt: `2026-01-0${day}T00:00:00.000Z`,
  headings: [],
  labels: [],
  outgoingLinks: [],
});
const NOTES = [entry("三", 3), entry("二", 2), entry("一", 1)];

beforeAll(() => {
  syncLocale("ja");
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const onArchive = vi.fn();
const onRestore = vi.fn();
const onArchived = vi.fn();

function Host() {
  const [hidden, setHidden] = useState<string[]>([]);
  return (
    <LocaleProvider>
      <NoteListView
        noteIndex={{ version: 1, updatedAt: "", notes: NOTES.filter((n) => !hidden.includes(n.noteId)) }}
        onOpenNote={() => {}}
        onBack={() => {}}
        onDeleteNotes={async () => {}}
        onArchiveNotes={async (ids) => {
          onArchive(ids);
          setHidden((h) => [...h, ...ids]);
        }}
        onUnarchiveNote={async (id) => {
          onRestore(id);
          setHidden((h) => h.filter((x) => x !== id));
        }}
        onNoteArchived={onArchived}
      />
    </LocaleProvider>
  );
}

const rows = () => Array.from(document.querySelectorAll("tbody tr")).map((r) => r.textContent ?? "");
const row = (title: string) => screen.getByText(title).closest("tr")!;
const archive = async (title: string) => {
  await act(async () => {
    fireEvent.click(within(row(title)).getByRole("button", { name: "アーカイブ" }));
  });
};
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

async function setup() {
  vi.useFakeTimers();
  onArchive.mockClear();
  onRestore.mockClear();
  onArchived.mockClear();
  const view = render(<Host />);
  await flush();
  return view;
}

describe("行のアーカイブ", () => {
  it("押した時点で保存し、その場が「元に戻す」になって、時間が経つと消える", async () => {
    await setup();
    await archive("二");
    await flush();
    expect(onArchive).toHaveBeenCalledWith(["二"]);
    expect(onArchived).not.toHaveBeenCalled();
    expect(rows()[1]).toContain("アーカイブしました");
    expect(rows()).toHaveLength(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(REMOVAL_DELAY_MS); });
    expect(rows()).toHaveLength(2);
    expect(screen.queryByText("アーカイブしました")).toBeNull();
  });

  it("続けて 2 件アーカイブしても位置は動かず、押した行だけが戻る", async () => {
    await setup();
    await archive("二");
    await archive("三");
    await flush();
    expect(rows().map((r) => r.includes("アーカイブしました"))).toEqual([true, true, false]);
    // 並びは 三・二・一。2 行目（二）を戻す
    await act(async () => {
      fireEvent.click(within(document.querySelectorAll("tbody tr")[1] as HTMLElement).getByText("元に戻す"));
    });
    await flush();
    expect(onRestore.mock.calls).toEqual([["二"]]);
    expect(rows()[0]).toContain("アーカイブしました");
    expect(rows()[1]).toContain("二");
    await act(async () => { await vi.advanceTimersByTimeAsync(REMOVAL_DELAY_MS); });
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toContain("二");
  });

  it("並べ替えても、行は並びの位置に従う。画面を離れても戻さない", async () => {
    const view = await setup();
    await archive("三");
    await flush();
    await act(async () => {
      fireEvent.click(screen.getByRole("columnheader", { name: /^作成日/ }));
    });
    expect(rows()[2]).toContain("アーカイブしました");
    view.unmount();
    await vi.advanceTimersByTimeAsync(REMOVAL_DELAY_MS);
    expect(onRestore).not.toHaveBeenCalled();
  });

  it("行の削除はゴミ箱のアイコン", async () => {
    await setup();
    const button = within(row("二")).getByRole("button", { name: "削除" });
    expect(button.querySelector("svg.lucide-trash-2, svg.lucide-trash2")).not.toBeNull();
    expect(button.textContent).toBe("");
  });
});

describe("folderSuggestions", () => {
  it("中身の無いフォルダを件数 0 で足し、大文字小文字は名寄せする", () => {
    expect(folderSuggestions([{ noteContexts: ["Lab"] }], ["lab", "新しい", " "])).toEqual([
      { value: "Lab", count: 1 },
      { value: "新しい", count: 0 },
    ]);
  });
});

// チェックの付いた行を指で掴むと、選んだ全件を運ぶ（チェック欄の範囲選択はマウス操作なので重ならない）
describe("選んでから長押しドラッグ", () => {
  it("チェックの付いた行を掴むと選択の全件になる", async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      { width: 100, height: 100, left: 0, right: 100, top: 0, bottom: 100 } as DOMRect,
    );
    document.elementFromPoint = () => null;
    const tree = document.createElement("div");
    tree.setAttribute("data-folder-drop-tree", "");
    document.body.appendChild(tree);
    render(
      <LocaleProvider>
        <NoteListView
          noteIndex={{ version: 1, updatedAt: "", notes: NOTES }}
          onOpenNote={() => {}}
          onBack={() => {}}
          onDeleteNotes={async () => {}}
          onDragNotesToFolder
        />
      </LocaleProvider>,
    );
    await flush();
    for (const title of ["三", "一"]) {
      const cell = row(title).querySelector("td")!;
      fireEvent.mouseDown(cell, { button: 0 });
      fireEvent.mouseUp(window);
    }
    fireEvent.pointerDown(row("一").querySelector("td")!, { pointerType: "touch", pointerId: 1, isPrimary: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(document.querySelector('[data-testid="touch-drag-badge"]')?.textContent).toBe("2 件のノート");
    fireEvent.pointerUp(window, { pointerId: 1 });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    // 掴んでもチェックは変わらない
    expect(row("一").getAttribute("aria-selected")).toBe("true");
    expect(row("二").getAttribute("aria-selected")).toBe("false");
    tree.remove();
    spy.mockRestore();
  });
});
