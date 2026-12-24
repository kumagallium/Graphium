// @vitest-environment jsdom
// 手書きの紙。キャンバスの描画は記録だけする偽物に差し替えて確かめる。
// - 書いている途中に紙の大きさが変わっても、書きかけの線を描き直す（iPad の実機で出た不具合）
// - 大きさが変わらない知らせでは、キャンバスを作り直さない
// - ペンを使ったことがある端末では、紙の上の指は書かずにノートを送る
// - 手（指）が先に触れていても、ペンが来たらペンで書ける
// - 指の線を OS が取り消したら、その線は残さない。ペンの線は書いたところまで残す

import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  InkSurface,
  __resetPenSeenForTest,
  formatInkStats,
  newInkStats,
  usePenSeen,
  type InkSurfaceHandle,
  type InkSurfaceState,
} from "./InkSurface";
import type { InkStroke } from "./ink-model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let log: string[] = [];
let resizeCallbacks: Array<() => void> = [];
let surfaceWidth = 800;

beforeEach(() => {
  log = [];
  resizeCallbacks = [];
  surfaceWidth = 800;
  __resetPenSeenForTest();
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
    () => ({ left: 0, top: 0, right: surfaceWidth, bottom: 300, x: 0, y: 0, width: surfaceWidth, height: 300, toJSON: () => ({}) }) as DOMRect,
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

function mount(options: { strokes?: readonly InkStroke[]; readOnly?: boolean; height?: number } = {}) {
  const states: InkSurfaceState[] = [];
  const ref = createRef<InkSurfaceHandle>();
  const initial = options.strokes ?? [];
  const view = render(
    <div data-testid="scroller" style={{ overflowY: "auto" }}>
      <InkSurface
        ref={ref}
        strokes={initial}
        height={options.height ?? 300}
        tool="pen"
        color="#1f2328"
        penWidth={2.2}
        readOnly={options.readOnly}
        onChange={(state) => states.push(state)}
      />
    </div>,
  );
  return { canvas: screen.getByTestId("ink-canvas"), states, ref, view, initial };
}

const last = <T,>(items: T[]): T | undefined => items[items.length - 1];
const pen = (x: number, y: number, id = 1) => ({ pointerId: id, pointerType: "pen", clientX: x, clientY: y, pressure: 0.5, button: 0 });
const finger = (x: number, y: number, id = 2) => ({ pointerId: id, pointerType: "touch", clientX: x, clientY: y, pressure: 0, button: 0 });

describe("書いている途中の線", () => {
  it("途中で紙の大きさが変わっても、書きかけの線を描き直す", () => {
    const { canvas } = mount();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    fireEvent.pointerMove(canvas, pen(200, 140));
    surfaceWidth = 600;
    log = [];
    act(() => resizeCallbacks.forEach((cb) => cb()));
    expect(log).toEqual(["paper", "dot", "segment", "segment"]);
  });

  it("大きさが変わらない知らせでは、キャンバスを作り直さない", () => {
    const { canvas } = mount();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    log = [];
    act(() => resizeCallbacks.forEach((cb) => cb()));
    expect(log).toEqual([]);
  });

  it("1 画書くと、筆跡と「取り消せる」を知らせる", () => {
    const { canvas, states } = mount();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    expect(states).toHaveLength(0);
    fireEvent.pointerUp(canvas, pen(150, 120));
    expect(states).toHaveLength(1);
    expect(states[0].strokes).toHaveLength(1);
    expect(states[0].strokes[0].points).toHaveLength(2);
    expect(states[0]).toMatchObject({ canUndo: true, canRedo: false });
  });
});

describe("取り消し・やり直し", () => {
  it("取り消すと筆跡が戻り、やり直すと元に戻る", () => {
    const { canvas, states, ref } = mount();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerUp(canvas, pen(100, 100));
    act(() => ref.current?.undo());
    expect(last(states)).toMatchObject({ strokes: [], canUndo: false, canRedo: true });
    act(() => ref.current?.redo());
    expect(last(states)?.strokes).toHaveLength(1);
    expect(last(states)).toMatchObject({ canUndo: true, canRedo: false });
  });
});

describe("指と手のひら", () => {
  it("ペンを使ったことが無い端末では、指で書ける", () => {
    const { canvas, states } = mount();
    fireEvent.pointerDown(canvas, finger(100, 100));
    fireEvent.pointerMove(canvas, finger(150, 120));
    fireEvent.pointerUp(canvas, finger(150, 120));
    expect(last(states)?.strokes).toHaveLength(1);
  });

  it("ペンで書くと、「ペンを使った」を聞いている側が描き直される（右下の道具がペンを出す）", () => {
    function Probe() {
      return <span data-testid="pen-seen">{usePenSeen() ? "yes" : "no"}</span>;
    }
    render(<Probe />);
    const { canvas } = mount();
    expect(screen.getByTestId("pen-seen").textContent).toBe("no");
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerUp(canvas, pen(100, 100));
    expect(screen.getByTestId("pen-seen").textContent).toBe("yes");
  });

  it("ペンを使ったあとの指は、書かずにノートを送る", () => {
    const { canvas, states } = mount();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerUp(canvas, pen(100, 100));
    const scroller = screen.getByTestId("scroller");
    Object.defineProperty(scroller, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 500, configurable: true });
    scroller.scrollTop = 300;
    log = [];
    fireEvent.pointerDown(canvas, finger(400, 250));
    fireEvent.pointerMove(canvas, finger(400, 190));
    fireEvent.pointerUp(canvas, finger(400, 190));
    // 指を 60px 上へ動かすと、ノートは 60px 下へ進む
    expect(scroller.scrollTop).toBe(360);
    expect(log).toEqual([]);
    expect(states).toHaveLength(1);
  });

  it("送っている手が先に触れていても、ペンが来たらペンで書ける", () => {
    const { canvas, states } = mount();
    fireEvent.pointerDown(canvas, pen(10, 10));
    fireEvent.pointerUp(canvas, pen(10, 10));
    fireEvent.pointerDown(canvas, finger(400, 250));
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    fireEvent.pointerUp(canvas, pen(150, 120));
    expect(last(states)?.strokes).toHaveLength(2);
  });

  it("指の線を OS が取り消したら、その線は残さない", () => {
    const { canvas, states } = mount();
    fireEvent.pointerDown(canvas, finger(400, 250));
    fireEvent.pointerMove(canvas, finger(420, 260));
    fireEvent.pointerCancel(canvas, finger(420, 260));
    expect(states).toHaveLength(0);
  });

  it("ペンの線は取り消されても、書いたところまで残す", () => {
    const { canvas, states } = mount();
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    fireEvent.pointerCancel(canvas, pen(150, 120));
    expect(last(states)?.strokes).toHaveLength(1);
  });
});

describe("指で書く（ペンを使ったことがある端末）", () => {
  const usePen = (canvas: HTMLElement) => {
    fireEvent.pointerDown(canvas, pen(10, 10));
    fireEvent.pointerUp(canvas, pen(10, 10));
  };

  it("入れると、ペンを使ったあとでも指で書ける", () => {
    const onChange = vi.fn();
    const view = render(
      <InkSurface strokes={[]} height={300} tool="pen" color="#000" penWidth={2} onChange={onChange} fingerDraws />,
    );
    const canvas = view.getByTestId("ink-canvas");
    usePen(canvas);
    fireEvent.pointerDown(canvas, finger(100, 100));
    fireEvent.pointerMove(canvas, finger(150, 120));
    fireEvent.pointerUp(canvas, finger(150, 120));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1][0].strokes).toHaveLength(2);
  });

  it("入れている間は、2 本の指でノートを送れる。指の線は残らない", () => {
    const onChange = vi.fn();
    const view = render(
      <div data-testid="scroller" style={{ overflowY: "auto" }}>
        <InkSurface strokes={[]} height={300} zoom={1} onZoom={() => {}} tool="pen" color="#000" penWidth={2} onChange={onChange} fingerDraws />
      </div>,
    );
    const canvas = view.getByTestId("ink-canvas");
    const scroller = view.getByTestId("scroller");
    Object.defineProperty(scroller, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 500, configurable: true });
    scroller.scrollTop = 300;
    fireEvent.pointerDown(canvas, { ...finger(100, 200), pointerId: 11 });
    fireEvent.pointerDown(canvas, { ...finger(300, 200), pointerId: 12 });
    // 2 本とも 60px 上へ（指の間の長さは同じ）
    fireEvent.pointerMove(canvas, { ...finger(100, 140), pointerId: 11 });
    fireEvent.pointerMove(canvas, { ...finger(300, 140), pointerId: 12 });
    fireEvent.pointerUp(canvas, { ...finger(300, 140), pointerId: 12 });
    fireEvent.pointerUp(canvas, { ...finger(100, 140), pointerId: 11 });
    expect(scroller.scrollTop).toBe(360);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("入れていなければ、2 本の指はつまむだけで、ノートは送らない", () => {
    const view = render(
      <div data-testid="scroller" style={{ overflowY: "auto" }}>
        <InkSurface strokes={[]} height={300} zoom={1} onZoom={() => {}} tool="pen" color="#000" penWidth={2} onChange={() => {}} />
      </div>,
    );
    const canvas = view.getByTestId("ink-canvas");
    const scroller = view.getByTestId("scroller");
    Object.defineProperty(scroller, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 500, configurable: true });
    scroller.scrollTop = 300;
    fireEvent.pointerDown(canvas, { ...finger(100, 200), pointerId: 11 });
    fireEvent.pointerDown(canvas, { ...finger(300, 200), pointerId: 12 });
    fireEvent.pointerMove(canvas, { ...finger(100, 140), pointerId: 11 });
    fireEvent.pointerMove(canvas, { ...finger(300, 140), pointerId: 12 });
    expect(scroller.scrollTop).toBe(300);
  });

  it("ペンが触れたら知らせる（親が「指で書く」を戻す）", () => {
    const onPen = vi.fn();
    const view = render(
      <InkSurface strokes={[]} height={300} tool="pen" color="#000" penWidth={2} onChange={() => {}} onPen={onPen} />,
    );
    usePen(view.getByTestId("ink-canvas"));
    expect(onPen).toHaveBeenCalledTimes(1);
  });
});

describe("読むだけ・外からの入れ替え", () => {
  const saved: InkStroke[] = [{ color: "#000", width: 2, points: [{ x: 1, y: 1, p: 0.5 }, { x: 9, y: 9, p: 0.5 }] }];

  it("読むだけのときは書けない。保存済みの線は描く", () => {
    const { canvas, states } = mount({ strokes: saved, readOnly: true });
    expect(log).toEqual(["paper", "dot", "segment"]);
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerUp(canvas, pen(100, 100));
    expect(states).toHaveLength(0);
  });

  it("外から筆跡が入れ替わったら、描き直す", () => {
    const states: InkSurfaceState[] = [];
    const props = { height: 300, tool: "pen" as const, color: "#000", penWidth: 2, onChange: (s: InkSurfaceState) => states.push(s) };
    const view = render(<InkSurface strokes={[]} {...props} />);
    log = [];
    view.rerender(<InkSurface strokes={saved} {...props} />);
    expect(log).toEqual(["paper", "dot", "segment"]);
  });
});

describe("書き味の計測", () => {
  it("ペンの回数・取り消し・指で送った回数を数える", () => {
    const stats = newInkStats();
    const view = render(
      <InkSurface strokes={[]} height={300} tool="pen" color="#000" penWidth={2} onChange={() => {}} stats={stats} />,
    );
    const canvas = view.getByTestId("ink-canvas");
    fireEvent.pointerDown(canvas, pen(100, 100));
    fireEvent.pointerMove(canvas, pen(150, 120));
    fireEvent.pointerUp(canvas, pen(150, 120));
    fireEvent.pointerDown(canvas, pen(200, 100));
    fireEvent.pointerCancel(canvas, pen(200, 100));
    fireEvent.pointerDown(canvas, finger(400, 250));
    fireEvent.pointerUp(canvas, finger(400, 250));
    expect(formatInkStats(stats)).toContain("pen 2 / cancel 1 / finger 1 / samples per event 1.0");
  });
});

describe("つまんで紙の縮尺を変える", () => {
  it("2 本の指を近づけると縮み、指を離したときに縮尺が伝わる。指の線は残らない", () => {
    const onZoom = vi.fn();
    const onChange = vi.fn();
    const view = render(
      <InkSurface strokes={[]} height={300} zoom={1} onZoom={onZoom} tool="pen" color="#000" penWidth={2} onChange={onChange} />,
    );
    const canvas = view.getByTestId("ink-canvas");
    fireEvent.pointerDown(canvas, { ...finger(100, 100), pointerId: 11 });
    fireEvent.pointerDown(canvas, { ...finger(300, 100), pointerId: 12 });
    fireEvent.pointerMove(canvas, { ...finger(200, 100), pointerId: 12 });
    fireEvent.pointerUp(canvas, { ...finger(200, 100), pointerId: 12 });
    fireEvent.pointerUp(canvas, { ...finger(100, 100), pointerId: 11 });
    expect(onZoom).toHaveBeenCalledTimes(1);
    expect(onZoom).toHaveBeenCalledWith(0.5);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("縮めた紙では、画面の位置を紙の位置に直して書く（縮尺 0.5 なら 2 倍の座標）", () => {
    let latest: InkSurfaceState | null = null;
    const view = render(
      <InkSurface strokes={[]} height={300} zoom={0.5} tool="pen" color="#000" penWidth={2} onChange={(s) => (latest = s)} />,
    );
    const canvas = view.getByTestId("ink-canvas");
    fireEvent.pointerDown(canvas, pen(100, 50));
    fireEvent.pointerMove(canvas, pen(150, 60));
    fireEvent.pointerUp(canvas, pen(150, 60));
    const pts = latest!.strokes[0].points;
    expect(pts[0]).toMatchObject({ x: 200, y: 100 });
    expect(pts[pts.length - 1]).toMatchObject({ x: 300, y: 120 });
  });
});

