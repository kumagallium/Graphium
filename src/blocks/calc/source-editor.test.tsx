// @vitest-environment jsdom
// 計算ブロックの式の欄: 答えを出す行の決まり
import { describe, expect, it } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { CalcSourceEditor, type CalcLineExtra, type CalcSourceEditorHandle } from "./source-editor";
import type { CalcLineResult } from "./engine";

const SOURCE = ["a = 2 g", "b = a * 2", "c = a + 1 m", "# 注釈"].join("\n");
const RESULTS: CalcLineResult[] = [
  { kind: "value", text: "2 g" },
  { kind: "value", text: "4 g", warn: "外挿です" },
  { kind: "error", text: "Units do not match" },
  { kind: "comment" },
];
const EXTRAS: CalcLineExtra[] = RESULTS.map((r) => ({ canWriteback: r.kind === "value", varName: null }));

function Harness(props: { showAll?: boolean; targetOnFirst?: boolean; editable?: boolean }) {
  const handle = useRef<CalcSourceEditorHandle | null>(null);
  const extras = props.targetOnFirst ? [{ ...EXTRAS[0], targetLabel: "表.列" }, ...EXTRAS.slice(1)] : EXTRAS;
  return (
    <CalcSourceEditor
      handleRef={handle}
      value={SOURCE}
      editable={props.editable ?? true}
      placeholder=""
      results={RESULTS}
      extras={extras}
      showAllAnswers={props.showAll ?? false}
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
  it("ふだんは、注意とエラーのある行にだけ答えを出す", async () => {
    const { container } = render(<Harness />);
    await waitFor(() => expect(answerLines(container)).toEqual([1, 2]));
    expect(container.textContent).toContain("Units do not match");
    expect(container.textContent).not.toContain("2 g ");
  });

  it("表で見せられないときは、値の出た行すべてに答えを出す", async () => {
    const { container } = render(<Harness showAll />);
    await waitFor(() => expect(answerLines(container)).toEqual([0, 1, 2]));
    expect(container.querySelector('[data-calc-answer="0"]')?.textContent).toContain("2 g");
  });

  it("表へ送っている行は、触れていなくても ⇥ を出す。読むだけの画面では出さない", async () => {
    const { container } = render(<Harness targetOnFirst />);
    await waitFor(() => expect(answerLines(container)).toContain(0));
    expect(container.querySelector('[data-calc-answer="0"] [data-test="calc-writeback-btn"]')).not.toBeNull();
    const ro = render(<Harness targetOnFirst editable={false} />);
    await waitFor(() => expect(answerLines(ro.container)).toEqual([1, 2]));
  });
});
