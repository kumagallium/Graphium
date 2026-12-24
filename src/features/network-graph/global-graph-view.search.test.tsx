// @vitest-environment jsdom
// 全体グラフの検索欄まわりのテスト
//
// - 「葉を畳む」がオフでも再描画が回り続けない（絞り込みの effect が親の状態を毎回更新しない）
// - 検索欄の件数は、下の一覧に並ぶ件数と同じ
// - 一覧から選んだ後、検索欄を押し直すと一覧がまた開く

import { describe, it, expect, afterEach } from "vitest";
import { Profiler } from "react";
import { render, cleanup, fireEvent, screen, act } from "@testing-library/react";
import { GlobalGraphView } from "./global-graph-view";
import type { NoteGraphData } from "./graph-builder";
import { LocaleProvider } from "../../i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;

// jsdom には 2D キャンバスが無いので、Cytoscape の描画を素通しする代役を置く
const context2d: CanvasRenderingContext2D = new Proxy({} as any, {
  get: (target, key) =>
    key in target ? target[key] : () => ({ width: 0, addColorStop() {}, data: [] }),
});
HTMLCanvasElement.prototype.getContext = (() => context2d) as any;

afterEach(cleanup);

const data: NoteGraphData = {
  nodes: [
    { id: "n1", title: "アニール条件の検討", isCurrent: false, hop: 0 },
    { id: "n2", title: "試料の作製", isCurrent: false, hop: 0 },
  ],
  edges: [{ source: "n2", target: "n1", relation: "derived" }],
};

describe("GlobalGraphView — 検索", () => {
  it("「葉を畳む」がオフでも再描画が落ち着き、一覧は押し直すとまた開く", async () => {
    let renders = 0;
    render(
      <LocaleProvider>
        <Profiler
          id="graph"
          onRender={() => {
            // 回り続けるときはハングせず失敗させる
            if (++renders > 100) throw new Error("再描画が止まりません");
          }}
        >
          <GlobalGraphView data={data} onClose={() => {}} initialFoldLeaves={false} />
        </Profiler>
      </LocaleProvider>,
    );
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(renders).toBeLessThan(30);

    const input = document.querySelector<HTMLInputElement>('input[type="text"]')!;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "アニール" } });
    await act(() => new Promise((r) => setTimeout(r, 100)));
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(input.parentElement!.textContent).toBe(String(options.length));

    fireEvent.click(options[0]);
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(input);
    expect(screen.getByRole("listbox")).toBeTruthy();
  });
});

describe("GlobalGraphView — Esc", () => {
  it("「表示」の一覧が開いていれば、Esc はその一覧だけを閉じる", async () => {
    let closed = 0;
    render(
      <LocaleProvider>
        <GlobalGraphView data={data} onClose={() => closed++} />
      </LocaleProvider>,
    );
    await act(() => new Promise((r) => setTimeout(r, 100)));
    const button = document.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(closed).toBe(0);

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(closed).toBe(1);
  });
});
