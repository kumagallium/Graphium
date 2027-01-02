// @vitest-environment jsdom
// 指・ペンの長押しでノートをフォルダへ落とす（FolderTree と組み合わせて確かめる）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { FolderTree } from "./FolderTree";
import { EXPAND_HOVER_MS, LONG_PRESS_MS, useTouchFolderDrag } from "./touch-folder-drag";

const onDrop = vi.fn();
const onOpen = vi.fn();
let pointed: Element | null = null;
let treeVisible = true;

function Row({ ids }: { ids: string[] }) {
  const drag = useTouchFolderDrag({ enabled: true, getIds: () => ids, label: (n) => `${n}件` });
  return (
    <div data-testid="row" onPointerDown={(e) => drag.onPointerDown(e, ids[0])} onClick={onOpen}>
      行
    </div>
  );
}

function setup(ids = ["a", "b"]) {
  return render(
    <LocaleProvider>
      <FolderTree folders={[{ value: "親", count: 1 }, { value: "親/子", count: 1 }]} onDropNotes={onDrop} />
      <Row ids={ids} />
    </LocaleProvider>,
  );
}

const down = (pointerType = "touch") =>
  fireEvent.pointerDown(screen.getByTestId("row"), { pointerType, pointerId: 1, isPrimary: true, clientX: 300, clientY: 300 });
const move = (clientX: number, clientY: number) =>
  fireEvent.pointerMove(window, { pointerId: 1, clientX, clientY });
const up = () => fireEvent.pointerUp(window, { pointerId: 1, clientX: 10, clientY: 10 });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const folder = (name: string) => screen.getByText(name).closest("[data-folder-drop-path]")!;
const badge = () => document.querySelector('[data-testid="touch-drag-badge"]');

beforeEach(() => {
  syncLocale("ja");
  vi.useFakeTimers();
  pointed = null;
  treeVisible = true;
  document.elementFromPoint = () => pointed;
  // jsdom は大きさを持たないので、フォルダ欄が見えているかをここで決める
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => (treeVisible
      ? { width: 200, height: 400, left: 0, right: 200, top: 0, bottom: 400 }
      : { width: 0, height: 0, left: 0, right: 0, top: 0, bottom: 0 }) as DOMRect,
  );
});
afterEach(() => {
  cleanup();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  onDrop.mockClear();
  onOpen.mockClear();
});

describe("指の長押しでフォルダへ", () => {
  it("長押しで掴み、フォルダが光り、離すと入る。直後の click は捨てる", () => {
    setup();
    down();
    wait(LONG_PRESS_MS);
    expect(badge()?.textContent).toBe("2件");
    pointed = screen.getByText("親");
    move(50, 50);
    expect(folder("親").className).toContain("ring-2");
    up();
    expect(onDrop).toHaveBeenCalledWith("親", ["a", "b"], false);
    expect(badge()).toBeNull();
    expect(folder("親").className).not.toContain("ring-2");
    fireEvent.click(screen.getByTestId("row"));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("掴んでいる間だけ touchmove を止める", () => {
    setup();
    expect(fireEvent.touchMove(document.body, { cancelable: true })).toBe(true);
    down();
    expect(fireEvent.touchMove(document.body, { cancelable: true })).toBe(true);
    wait(LONG_PRESS_MS);
    expect(fireEvent.touchMove(document.body, { cancelable: true })).toBe(false);
    up();
    expect(fireEvent.touchMove(document.body, { cancelable: true })).toBe(true);
  });

  it("長押しの前に 8px を超えて動いたらスクロールとみなす", () => {
    setup();
    down();
    move(300, 320);
    wait(LONG_PRESS_MS);
    expect(badge()).toBeNull();
    up();
    expect(onDrop).not.toHaveBeenCalled();
  });

  it("マウス・フォルダ欄が見えないときは掴まない", () => {
    setup();
    down("mouse");
    wait(LONG_PRESS_MS);
    expect(badge()).toBeNull();
    up();
    treeVisible = false;
    down();
    wait(LONG_PRESS_MS);
    expect(badge()).toBeNull();
  });

  it("フォルダ以外で離したら何もしない。pointercancel とアンマウントで片付く", () => {
    const view = setup();
    down("pen");
    wait(LONG_PRESS_MS);
    up();
    expect(onDrop).not.toHaveBeenCalled();
    down();
    wait(LONG_PRESS_MS);
    pointed = screen.getByText("親");
    move(50, 50);
    fireEvent.pointerCancel(window, { pointerId: 1 });
    expect(badge()).toBeNull();
    expect(folder("親").className).not.toContain("ring-2");
    down();
    wait(LONG_PRESS_MS);
    view.unmount();
    expect(badge()).toBeNull();
    expect(onDrop).not.toHaveBeenCalled();
  });

  it("畳んだフォルダに重ねると開いて、子へ落とせる", () => {
    setup(["a"]);
    expect(screen.queryByText("子")).toBeNull();
    down();
    wait(LONG_PRESS_MS);
    pointed = screen.getByText("親");
    move(50, 50);
    wait(EXPAND_HOVER_MS + 50);
    pointed = screen.getByText("子");
    move(50, 80);
    up();
    expect(onDrop).toHaveBeenCalledWith("親/子", ["a"], false);
  });
});
