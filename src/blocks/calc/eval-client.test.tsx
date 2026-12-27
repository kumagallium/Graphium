// @vitest-environment jsdom
// 式の評価を画面のスレッドから外して時間を切る守り。Worker は、同じ処理を非同期に動かす代役に差し替える

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, configure, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SandboxEditor } from "../../base/editor";
import { AiAssistantProvider } from "../../features/ai-assistant/store";
import { LabelStoreProvider } from "../../features/context-label/store";
import { LinkStoreProvider } from "../../features/block-link/store";
import { TableMetaStoreProvider } from "../../features/table-meta/store";
import { DiagramAutoLoadContext } from "../diagram/auto-load";
import { calcBlock } from "./index";
import { __resetCalcEvalForTest, CALC_EVAL_TIMEOUT_MS, CalcStoppedError, calcEvalTimeout, evaluateCalcView } from "./eval-client";
import { fromWireView, toWireView, type CalcEvalRequest } from "./eval-wire";
import { loadMathJs } from "./mathjs-loader";
import { buildCalcView } from "./table-view";

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 15_000 });

// 本物の Worker は、mathjs の読み込みが終わってから式を受け取る（読み込みは計算の時間に数えない）。
// 代役でも、先に読み込んでおく
beforeAll(() => loadMathJs(), 60_000);

/** HANG を含む式は返事をしない（終わらない計算の代わり）。ほかは本物と同じ組み立てを返す */
const workers: FakeWorker[] = [];
class FakeWorker {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  received: CalcEvalRequest[] = [];
  constructor() {
    workers.push(this);
    setTimeout(() => this.send({ type: "ready" }), 0);
  }
  send(data: unknown) {
    if (!this.terminated) this.onmessage?.({ data: structuredClone(data) });
  }
  postMessage(request: CalcEvalRequest) {
    const req = structuredClone(request);
    this.received.push(req);
    if (req.source.includes("HANG") || req.source.includes("f(40)")) return;
    void buildCalcView(req.source, req.tables, req.rowNames, req.options).then((v) => this.send({ type: "result", id: req.id, view: toWireView(v) }));
  }
  terminate() {
    this.terminated = true;
  }
}

afterEach(() => {
  cleanup();
  __resetCalcEvalForTest();
  workers.length = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const tables = { 表: { a: { values: [1, 2, 3] } } };

describe("評価の呼び出し口", () => {
  it("ふつうの式は Worker から今までと同じ形で返る（列の文字・表・書き戻しの値）", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const source = 'x = col("表","a")\ny = x * 2';
    const options = { exportNames: ["y"] };
    const view = await evaluateCalcView(source, tables, {}, options);
    const direct = await buildCalcView(source, tables, {}, options);
    expect(view.lines).toEqual(direct.lines);
    expect(view.exports).toEqual({ y: ["2", "4", "6"] });
    expect(view.groups[0].columns.map((c) => c.texts())).toEqual(direct.groups[0].columns.map((c) => c.texts()));
    // Worker は使い回す
    await evaluateCalcView("1 + 1", undefined, undefined, {});
    expect(workers).toHaveLength(1);
  });

  it("空の列は、分けても空のまま", async () => {
    const view = await buildCalcView('x = col("表","a")', { 表: { a: { values: [] } } });
    const back = fromWireView(structuredClone(toWireView(view)));
    for (const c of back.groups.flatMap((g) => g.columns)) expect(c.texts()).toEqual([]);
  });

  it("終わらない式は時間切れで Worker を捨て、次の評価は作り直して動く", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    vi.useFakeTimers();
    const hung = evaluateCalcView("x = HANG", undefined, undefined, {});
    const rejected = expect(hung).rejects.toBeInstanceOf(CalcStoppedError);
    await vi.advanceTimersByTimeAsync(CALC_EVAL_TIMEOUT_MS + 10);
    await rejected;
    expect(workers[0].terminated).toBe(true);
    vi.useRealTimers();
    const next = await evaluateCalcView("2 + 3", undefined, undefined, {});
    expect(next.lines[0].text).toBe("5");
    expect(workers).toHaveLength(2);
  });

  it("終わらない再帰の定義は時間切れで止まり、直した式は計算できる", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    vi.useFakeTimers();
    const hung = evaluateCalcView("f(n) = n > 0 ? f(n - 1) + f(n - 1) : 1\nf(40)", undefined, undefined, {});
    const rejected = expect(hung).rejects.toBeInstanceOf(CalcStoppedError);
    await vi.advanceTimersByTimeAsync(CALC_EVAL_TIMEOUT_MS + 10);
    await rejected;
    expect(workers[0].terminated).toBe(true);
    vi.useRealTimers();
    const fixed = await evaluateCalcView("f(n) = n > 0 ? f(n - 1) + 1 : 1\nf(4)", undefined, undefined, {});
    expect(fixed.lines[1].text).toBe("5");
  });

  it("要らなくなった待ちの評価は、Worker へ送らない", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const first = evaluateCalcView("1 + 1", undefined, undefined, {});
    const abort = new AbortController();
    const second = evaluateCalcView("2 + 2", undefined, undefined, {}, { signal: abort.signal });
    abort.abort();
    await expect(second).rejects.toThrow("aborted");
    await first;
    expect(workers[0].received.map((r) => r.source)).toEqual(["1 + 1"]);
  });

  it("読み込み中の Worker で中断しても、Worker は捨てずに次の評価に使う", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    vi.useFakeTimers();
    const abort = new AbortController();
    const first = evaluateCalcView("1 + 1", undefined, undefined, {}, { signal: abort.signal });
    const rejected = expect(first).rejects.toThrow("aborted");
    abort.abort();
    const second = evaluateCalcView("2 + 2", undefined, undefined, {});
    await rejected;
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    expect((await second).lines[0].text).toBe("4");
    expect(workers).toHaveLength(1);
    expect(workers[0].received.map((r) => r.source)).toEqual(["2 + 2"]);
  });

  it("大きな表を読む計算と、もう一度の計算は、長めに待つ（上限あり）", () => {
    const big = { 表: { a: { values: new Array<number>(100_000).fill(1) } } };
    expect(calcEvalTimeout(undefined, false)).toBe(CALC_EVAL_TIMEOUT_MS);
    expect(calcEvalTimeout(big, false)).toBeGreaterThan(CALC_EVAL_TIMEOUT_MS);
    expect(calcEvalTimeout(undefined, true)).toBeGreaterThan(CALC_EVAL_TIMEOUT_MS);
    const huge = { 表: { a: { values: new Array<number>(5_000_000) } } };
    expect(calcEvalTimeout(huge, false)).toBeLessThanOrEqual(30_000);
  });
});

describe("時間切れの計算ブロック", () => {
  let editor: any;
  const mount = (blocks: any[]) =>
    render(
      <LocaleProvider>
        <AiAssistantProvider>
          <LabelStoreProvider>
            <LinkStoreProvider>
              <TableMetaStoreProvider>
                <DiagramAutoLoadContext.Provider value={true}>
                  <SandboxEditor blocks={[calcBlock]} initialContent={blocks} onEditorReady={(e: any) => (editor = e)} />
                </DiagramAutoLoadContext.Provider>
              </TableMetaStoreProvider>
            </LinkStoreProvider>
          </LabelStoreProvider>
        </AiAssistantProvider>
      </LocaleProvider>,
    );

  it("止めたと出して「もう一度計算する」を置き、保存してある値は消さない。自動ではやり直さない", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const saved = JSON.stringify([{ kind: "value", text: "42" }]);
    const { container } = mount([{ id: "a", type: "calc", props: { source: "x = HANG", results: saved } }]);
    const stopped = () => container.querySelector('[data-test="calc-stopped"]');
    await waitFor(() => expect(stopped()).toBeTruthy(), { timeout: 15_000 });
    expect(editor.getBlock("a").props.results).toBe(saved);
    await new Promise((r) => setTimeout(r, 500));
    expect(workers.flatMap((w) => w.received)).toHaveLength(1);
    fireEvent.click(container.querySelector('[data-test="calc-retry"]')!);
    await waitFor(() => expect(workers.flatMap((w) => w.received)).toHaveLength(2));
    expect(stopped()).toBeNull();
  });

  it("式を直して止まったときは、前の式の値を残さない", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { container } = mount([{ id: "a", type: "calc", props: { source: "1 + 1" } }]);
    await waitFor(() => expect(editor.getBlock("a").props.results).toContain('"2"'));
    editor.updateBlock("a", { props: { source: "x = HANG" } });
    await waitFor(() => expect(container.querySelector('[data-test="calc-stopped"]')).toBeTruthy(), { timeout: 15_000 });
    expect(editor.getBlock("a").props.results).toBe("[]");
  });

  it("Worker が起動できないとき（オフラインなど）も、直した式に前の値を付けて残さない", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    mount([{ id: "a", type: "calc", props: { source: "1 + 1" } }]);
    await waitFor(() => expect(editor.getBlock("a").props.results).toContain('"2"'));
    __resetCalcEvalForTest();
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("offline");
        }
      },
    );
    editor.updateBlock("a", { props: { source: "2 + 3" } });
    await waitFor(() => expect(editor.getBlock("a").props.results).toBe("[]"));
  });

  it("開いただけで Worker が起動できないときは、保存してある値を残す", async () => {
    let tried = 0;
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          tried++;
          throw new Error("offline");
        }
      },
    );
    const saved = JSON.stringify([{ kind: "value", text: "42" }]);
    mount([{ id: "a", type: "calc", props: { source: "6 * 7", results: saved } }]);
    await waitFor(() => expect(tried).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 100));
    expect(editor.getBlock("a").props.results).toBe(saved);
  });
});
