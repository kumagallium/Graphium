// @vitest-environment jsdom
// 手書きを書く画面。キャンバスの描画は記録だけする偽物に差し替えて、
// 「書いている途中の線が消えない」ことを確かめる（iPad の実機で出た不具合の再現）。
// - 書いている途中に画面の大きさが変わって描き直しになっても、書きかけの線を描き直す
// - 大きさが変わらない知らせでは、キャンバスを作り直さない
// - 手のひら（指）が先に触れていても、ペンが来たらペンで書ける。手のひらの線は残さない
// - 指の線を OS が取り消したら、その線は残さない

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { InkPad } from "./InkPad";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let log: string[] = [];
let resizeCallbacks: Array<() => void> = [];
let surfaceSize = { width: 800, height: 600 };

beforeEach(() => {
  log = [];
  resizeCallbacks = [];
  surfaceSize = { width: 800, height: 600 };
  const ctx = {
    fillRect: () => log.push("paper"),
    arc: () => log.push("dot"),
    quadraticCurveTo: () => log.push("segment"),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    fill: () => {},
    setTransform: () => {},
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ left: 0, top: 0, right: surfaceSize.width, bottom: surfaceSize.height, x: 0, y: 0, ...surfaceSize, toJSON: () => ({}) }) as DOMRect,
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open() {
  render(
    <LocaleProvider>
      <InkPad open onClose={() => {}} onDone={() => {}} />
    </LocaleProvider>,
  );
  return screen.getByTestId("ink-canvas");
}

const pen = (x: number, y: number, id = 1) => ({ pointerId: id, pointerType: "pen", clientX: x, clientY: y, pressure: 0.5, button: 0 });
const finger = (x: number, y: number, id = 2) => ({ pointerId: id, pointerType: "touch", clientX: x, clientY: y, pressure: 0, button: 0 });

describe("書いている途中の線", () => {
  it("途中で画面の大きさが変わっても、書きかけの線を描き直す", () => {
    const canvas = open();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    fireEvent.pointerMove(canvas, pen(200, 140));
    // キーボードが引っ込むなどで、書く面が高くなる
    surfaceSize = { width: 800, height: 900 };
    log = [];
    act(() => resizeCallbacks.forEach((cb) => cb()));
    // 紙を塗り直したあとに、書きかけの線（点 1 つ＋区間 2 つ）を描いている
    expect(log).toEqual(["paper", "dot", "segment", "segment"]);
  });

  it("大きさが変わらない知らせでは、キャンバスを作り直さない", () => {
    const canvas = open() as HTMLCanvasElement;
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    const setWidth = vi.spyOn(canvas, "width", "set");
    log = [];
    act(() => resizeCallbacks.forEach((cb) => cb()));
    expect(setWidth).not.toHaveBeenCalled();
    expect(log).toEqual([]);
  });

  it("書き終えた線は、大きさが変わったあとも描き直される", () => {
    const canvas = open();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    fireEvent.pointerUp(canvas, pen(150, 120));
    surfaceSize = { width: 700, height: 600 };
    log = [];
    act(() => resizeCallbacks.forEach((cb) => cb()));
    expect(log).toEqual(["paper", "dot", "segment"]);
  });
});

describe("手のひら", () => {
  it("手のひらが先に触れていても、ペンが来たらペンで書ける。手のひらの線は残さない", () => {
    const canvas = open();
    fireEvent.pointerDown(canvas, finger(400, 500));
    fireEvent.pointerMove(canvas, finger(410, 505));
    log = [];
    fireEvent.pointerDown(canvas, pen(100, 100));
    // 紙を塗り直し（手のひらの線を消し）、ペンの最初の点を打つ
    expect(log).toEqual(["paper", "dot"]);
    fireEvent.pointerMove(canvas, pen(150, 120));
    fireEvent.pointerUp(canvas, pen(150, 120));
    // 残るのはペンの線 1 本だけ（取り消しが 1 回できる = 筆跡が 1 本）
    fireEvent.click(screen.getByLabelText("Undo"));
    expect((screen.getByLabelText("Undo") as HTMLButtonElement).disabled).toBe(true);
  });

  it("ペンで書いたあとの指は無視する", () => {
    const canvas = open();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerUp(canvas, pen(100, 100));
    log = [];
    fireEvent.pointerDown(canvas, finger(400, 500));
    fireEvent.pointerMove(canvas, finger(420, 510));
    expect(log).toEqual([]);
  });

  it("指の線を OS が取り消したら、その線は残さない", () => {
    const canvas = open();
    fireEvent.pointerDown(canvas, finger(400, 500));
    fireEvent.pointerMove(canvas, finger(420, 510));
    fireEvent.pointerCancel(canvas, finger(420, 510));
    expect((screen.getByRole("button", { name: "Insert into note" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("ペンの線は取り消されても、書いたところまで残す", () => {
    const canvas = open();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    fireEvent.pointerCancel(canvas, pen(150, 120));
    expect((screen.getByRole("button", { name: "Insert into note" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("書き味の計測", () => {
  it("題を 3 回押すと出る。ペンの回数・取り消し・無視した手のひらを数える", () => {
    const canvas = open();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    fireEvent.pointerUp(canvas, pen(150, 120));
    fireEvent.pointerDown(canvas, pen(200, 100));
    fireEvent.pointerCancel(canvas, pen(200, 100));
    fireEvent.pointerDown(canvas, finger(400, 500));
    expect(screen.queryByTestId("ink-stats")).toBeNull();
    const title = screen.getByRole("heading");
    fireEvent.click(title);
    fireEvent.click(title);
    fireEvent.click(title);
    expect(screen.getByTestId("ink-stats").textContent).toContain("pen 2 / cancel 1 / palm 1");
  });
});
