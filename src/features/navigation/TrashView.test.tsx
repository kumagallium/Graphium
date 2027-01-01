// @vitest-environment jsdom
// ゴミ箱・アーカイブの行の範囲選択（フック本体の仕様は use-range-select.test.tsx）
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { LocaleProvider, syncLocale, t } from "../../i18n";
import { TrashView } from "./TrashView";
import type { NoteIndexEntry } from "./index-file";
import type { MediaIndexEntry } from "../asset-browser/media-index";
import type { CaptureEntry } from "../mobile-capture/capture-store";

const entry = (flag: "deletedAt" | "archivedAt", i: number): NoteIndexEntry => ({
  noteId: `${flag}-${i}`,
  title: `note ${i}`,
  createdAt: "2026-11-01T00:00:00Z",
  modifiedAt: "2026-11-01T00:00:00Z",
  [flag]: `2026-11-10T09:0${9 - i}:00Z`,
  headings: [],
  labels: [],
  outgoingLinks: [],
});
const list = (flag: "deletedAt" | "archivedAt") => [0, 1, 2, 3, 4].map((i) => entry(flag, i));

function setup() {
  syncLocale("en");
  const props = {
    rawNoteIndex: null,
    trashedNotes: list("deletedAt"),
    archivedNotes: list("archivedAt"),
    onBack: vi.fn(),
    onRestore: vi.fn(async () => {}),
    onPermanentDelete: vi.fn(async () => {}),
    onRestoreArchive: vi.fn(async () => {}),
    onSendArchiveToTrash: vi.fn(async () => {}),
    onOpenNote: vi.fn(),
  };
  const ui = (p: typeof props) => (
    <LocaleProvider>
      <TrashView {...p} />
    </LocaleProvider>
  );
  const { rerender } = render(ui(props));
  return {
    props,
    rerenderWithFreshLists: () => rerender(ui({ ...props, trashedNotes: list("deletedAt") })),
    rerenderWith: (next: Partial<ComponentProps<typeof TrashView>>) => rerender(ui({ ...props, ...next } as typeof props)),
  };
}

const title = (i: number) => screen.getByText(`note ${i}`);
const checks = () =>
  (screen.getAllByRole("checkbox", { name: "Select" }) as HTMLInputElement[]).map((c) => c.checked);
const cell = (i: number) => screen.getAllByRole("checkbox", { name: "Select" })[i].closest("td")!;

function drag(from: number, to: number) {
  fireEvent.mouseDown(title(from), { button: 0, clientX: 0, clientY: 0 });
  fireEvent.mouseMove(window, { clientX: 0, clientY: 20 });
  fireEvent.mouseEnter(title(to).closest("tr")!);
  fireEvent.mouseUp(window);
}

afterEach(cleanup);

describe("TrashView の範囲選択", () => {
  it("ゴミ箱の行をドラッグすると、あいだの行がまとめて選ばれ、その分だけ復元される", () => {
    const { props } = setup();
    drag(1, 3);
    expect(checks()).toEqual([false, true, true, true, false]);
    // 先頭はツールバーの「復元」（行にも同じ名前のボタンがある）
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]);
    expect(props.onRestore).toHaveBeenCalledWith(["deletedAt-1", "deletedAt-2", "deletedAt-3"]);
  });

  it("一覧が作り直されても並びが同じなら Shift+クリックの起点が残る", () => {
    const { rerenderWithFreshLists } = setup();
    fireEvent.mouseDown(cell(0), { button: 0 });
    fireEvent.mouseUp(window);
    rerenderWithFreshLists();
    fireEvent.mouseDown(cell(2), { button: 0, shiftKey: true });
    fireEvent.mouseUp(window);
    expect(checks()).toEqual([true, true, true, false, false]);
  });

  it("アーカイブは題の上からドラッグでき、離しても開かない。ふつうのクリックと Enter では開く", async () => {
    const { props } = setup();
    fireEvent.click(screen.getByRole("button", { name: /^Archive/ }));
    drag(2, 0);
    fireEvent.click(title(2));
    expect(checks()).toEqual([true, true, true, false, false]);
    expect(props.onOpenNote).not.toHaveBeenCalled();
    await new Promise((r) => requestAnimationFrame(r));
    fireEvent.click(title(4));
    expect(props.onOpenNote).toHaveBeenLastCalledWith("archivedAt-4", false);
    fireEvent.keyDown(title(3), { key: "Enter" });
    expect(props.onOpenNote).toHaveBeenLastCalledWith("archivedAt-3", false);
  });

  it("ゴミ箱の行の「復元」はその 1 件だけを戻し、題を押すと開く", () => {
    const { props } = setup();
    // 0 番目はツールバー。行の「復元」は選択が無くても出ている
    const restores = screen.getAllByRole("button", { name: "Restore" });
    fireEvent.click(restores[restores.length - 1]);
    expect(props.onRestore).toHaveBeenCalledWith(["deletedAt-4"]);
    fireEvent.click(title(2));
    expect(props.onOpenNote).toHaveBeenCalledWith("deletedAt-2", false);
    expect(props.onPermanentDelete).not.toHaveBeenCalled();
  });

  it("選んだあとで横の画面などから戻したノートは、完全削除の対象に残らない", async () => {
    const { props, rerenderWith } = setup();
    drag(1, 2);
    rerenderWith({ trashedNotes: list("deletedAt").filter((n) => n.noteId !== "deletedAt-1") });
    // 先頭はツールバー（行にも同じ名前のボタンがある）。確認の画面のボタンは最後に出る
    fireEvent.click(screen.getAllByRole("button", { name: t("trash.permanentDelete") })[0]);
    fireEvent.click(screen.getAllByRole("button", { name: t("trash.permanentDeleteConfirm") }).slice(-1)[0]);
    await waitFor(() => expect(props.onPermanentDelete).toHaveBeenCalledWith(["deletedAt-2"]));
  });

  it("タブの件数は、ノート・素材・メモを合わせた数になる", () => {
    const { rerenderWith } = setup();
    const media = (fileId: string) => ({ fileId, name: fileId, type: "image", usedIn: [] }) as unknown as MediaIndexEntry;
    const memo = (id: string) => ({ id, text: id, createdAt: "2026-11-01T00:00:00Z" }) as unknown as CaptureEntry;
    rerenderWith({
      trashedNotes: [], archivedNotes: [],
      trashedMedia: [media("a")], trashedMemos: [memo("m1"), memo("m2")],
      archivedMedia: [media("b"), media("c")], archivedMemos: [memo("m3")],
    });
    expect(screen.getByRole("button", { name: /^Trash/ }).textContent).toContain("3");
    expect(screen.getByRole("button", { name: /^Archive/ }).textContent).toContain("3");
  });

  it("キーボードの Space（input の change）でも 1 行ずつ選べる", () => {
    setup();
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Select" })[1]);
    expect(checks()).toEqual([false, true, false, false, false]);
  });
});

describe("一覧の見出し", () => {
  it("「← 戻る」と画面名を出し、直前の画面に戻る（「ホーム」という字は使わない）", () => {
    const { props } = setup();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(t("nav.trashAndArchive"));
    expect(screen.queryByText(t("nav.home"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("common.back") }));
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });
});
