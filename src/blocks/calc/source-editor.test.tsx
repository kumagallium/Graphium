// @vitest-environment jsdom
// 計算ブロックの式の欄: 答えを出す行の決まり
import { describe, expect, it } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { useRef } from "react";
import { CalcSourceEditor, labelColumnWidth, type CalcLineExtra, type CalcSourceEditorHandle } from "./source-editor";
import type { CalcLineResult } from "./engine";
import type { FormulaLine } from "./formula-tex";

const SOURCE = ["a = 2 g", "b = a * 2", "c = a + 1 m", "# 注釈"].join("\n");
const RESULTS: CalcLineResult[] = [
  { kind: "value", text: "2 g" },
  { kind: "value", text: "4 g", warn: "外挿です" },
  { kind: "error", text: "Units do not match" },
  { kind: "comment" },
];
const EXTRAS: CalcLineExtra[] = RESULTS.map((r) => ({ canWriteback: r.kind === "value", varName: null }));

const PREVIEW_LINES: FormulaLine[] = [
  { kind: "formula", tex: "a = 2\\,\\mathrm{g}", raw: "a = 2 g", label: "重さ", literal: true, isFunction: false } as FormulaLine,
  { kind: "formula", tex: "b = a \\cdot 2", raw: "b = a * 2", literal: false, isFunction: false } as FormulaLine,
  { kind: "formula", tex: null, raw: "c = a + 1 m", literal: false, isFunction: false } as FormulaLine,
  { kind: "note", text: "注釈" } as FormulaLine,
];

function Harness(props: { showAll?: boolean; targetOnFirst?: boolean; editable?: boolean; literalFirst?: boolean; preview?: { lines: FormulaLine[]; source: string } }) {
  const handle = useRef<CalcSourceEditorHandle | null>(null);
  const first = { ...EXTRAS[0], ...(props.targetOnFirst ? { targetLabel: "表.列" } : {}), ...(props.literalFirst ? { literal: true } : {}) };
  const extras = [first, ...EXTRAS.slice(1)];
  return (
    <CalcSourceEditor
      handleRef={handle}
      value={SOURCE}
      editable={props.editable ?? true}
      placeholder=""
      results={RESULTS}
      extras={extras}
      showAllAnswers={props.showAll ?? false}
      preview={props.preview}
      copiedLine={null}
      pickerLine={null}
      onChange={() => {}}
      onKey={() => false}
      onBlur={() => {}}
      onCopy={() => {}}
      onWriteback={() => {}}
    />
  );
}

const answerLines = (c: HTMLElement) =>
  [...c.querySelectorAll<HTMLElement>("[data-calc-answer]")].map((el) => Number(el.dataset.calcAnswer));

describe("式の欄の答え", () => {
  it("値の出た行は、触れていなくても答えを出す。1 つの値は「= 値」", async () => {
    const { container } = render(<Harness />);
    await waitFor(() => expect(answerLines(container)).toEqual([0, 1, 2]));
    expect(container.querySelector('[data-calc-answer="0"]')?.textContent).toContain("= 2 g");
    expect(container.textContent).toContain("Units do not match");
  });

  it("数だけの行は、答えを重ねて出さない（注意があれば出す）", async () => {
    const { container } = render(<Harness literalFirst />);
    await waitFor(() => expect(answerLines(container)).toEqual([1, 2]));
  });

  it("表で見せられないときは、値の出た行すべてに答えを出す", async () => {
    const { container } = render(<Harness showAll />);
    await waitFor(() => expect(answerLines(container)).toEqual([0, 1, 2]));
    expect(container.querySelector('[data-calc-answer="0"]')?.textContent).toContain("2 g");
  });

  it("表へ送っている行は、触れていなくても ⇥ を出す。読むだけの画面では出さない", async () => {
    const { container } = render(<Harness targetOnFirst literalFirst />);
    await waitFor(() => expect(answerLines(container)).toContain(0));
    expect(container.querySelector('[data-calc-answer="0"] [data-test="calc-writeback-btn"]')).not.toBeNull();
    const ro = render(<Harness targetOnFirst literalFirst editable={false} />);
    await waitFor(() => expect(answerLines(ro.container)).toEqual([1, 2]));
  });
});

const mathLines = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>("[data-calc-math-line]")];

describe("式の欄の数式の見た目", () => {
  it("書いていないときは、式の行を数式で、注釈だけの行を見出しで見せる。本文は変えない", async () => {
    const { container } = render(<Harness preview={{ lines: PREVIEW_LINES, source: SOURCE }} />);
    await waitFor(() => expect(mathLines(container).length).toBe(3));
    expect(mathLines(container)[0].querySelector(".cm-calc-math-label")?.textContent).toBe("重さ");
    expect(mathLines(container)[0].querySelector(".katex")).not.toBeNull();
    // 数式にできない式は、元の文字で見せる
    expect(mathLines(container)[2].querySelector(".cm-calc-math-raw")?.textContent).toBe("c = a + 1 m");
    expect(container.querySelector(".cm-calc-note-line")?.textContent).toBe("注釈");
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    expect(view.state.doc.toString()).toBe(SOURCE);
  });

  it("数式の行を押すと、その行の終わりにカーソルが入り、その行だけ式の文字になる", async () => {
    const { container } = render(<Harness preview={{ lines: PREVIEW_LINES, source: SOURCE }} />);
    await waitFor(() => expect(mathLines(container).length).toBe(3));
    fireEvent.mouseDown(mathLines(container)[1]);
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
    expect(view.state.selection.main.head).toBe(view.state.doc.line(2).to);
    await waitFor(() => expect(mathLines(container).length).toBe(2));
    expect(mathLines(container).map((l) => l.querySelector(".cm-calc-math-raw, .katex-mathml")?.textContent ?? "")).not.toContain("b = a * 2");
  });

  it("式の文字が数式の元と違う行は、同じ文字の行の数式を使い、無ければ式の文字のまま見せる", async () => {
    // 先頭に 1 行足した直後（数式の見た目は、まだ足す前の式から作ったもの）
    const stale = { lines: PREVIEW_LINES.slice(1), source: SOURCE.split("\n").slice(1).join("\n") };
    const { container } = render(<Harness preview={stale} />);
    await waitFor(() => expect(mathLines(container).length).toBe(2));
    expect(container.querySelector(".cm-line")?.textContent).toContain("a = 2 g");
  });

  it("読むだけの画面では、押しても式の文字にならない", async () => {
    const { container } = render(<Harness editable={false} preview={{ lines: PREVIEW_LINES, source: SOURCE }} />);
    await waitFor(() => expect(mathLines(container).length).toBe(3));
    fireEvent.mouseDown(mathLines(container)[0]);
    await new Promise((r) => setTimeout(r, 50));
    expect(mathLines(container).length).toBe(3);
  });

  it("行を分けるのは \\n だけ（\\r で行がずれて、別の行の答えが付かない）", async () => {
    const handle = { current: null as CalcSourceEditorHandle | null };
    const value = "x = 5 # a\rx = 500\ny = x * 2";
    const { container } = render(
      <CalcSourceEditor handleRef={handle} value={value} editable placeholder="" results={[{ kind: "value", text: "5" }, { kind: "value", text: "10" }]} extras={[{ canWriteback: true, varName: "x" }, { canWriteback: true, varName: "y" }]} showAllAnswers={false} copiedLine={null} pickerLine={null} onChange={() => {}} onKey={() => false} onBlur={() => {}} onCopy={() => {}} onWriteback={() => {}} />,
    );
    await waitFor(() => expect(answerLines(container)).toEqual([0, 1]));
    expect(EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!.state.doc.lines).toBe(2);
  });

  it("呼び名の列の幅は、いちばん長い呼び名に合わせ、呼び名が無ければ 0", () => {
    expect(labelColumnWidth(PREVIEW_LINES.slice(1))).toBe(0);
    expect(labelColumnWidth(PREVIEW_LINES)).toBeGreaterThan(20);
    const long = [{ ...PREVIEW_LINES[0], label: "あ".repeat(40) } as FormulaLine];
    expect(labelColumnWidth(long)).toBe(14 * 12 + 20);
  });
});
