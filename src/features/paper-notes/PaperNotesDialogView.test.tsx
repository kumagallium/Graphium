// @vitest-environment jsdom
// 確かめる一覧の「入れる場所」: memoTargets で、メモの付け先をどのステップ・どの矢印にも選び直せる
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { PaperNotesDialogView } from "./PaperNotesDialogView";
import { LocaleProvider } from "../../i18n";
import type { PaperRecord } from "./types";

afterEach(cleanup);

const rec = (id: string, over: Partial<PaperRecord> = {}): PaperRecord => ({
  id,
  read: `read-${id}`,
  text: `text-${id}`,
  initialText: `text-${id}`,
  step: 1,
  place: 0,
  cell: null,
  edge: null,
  readEdge: null,
  stepMemo: null,
  readStepMemo: null,
  kind: "add",
  replaces: null,
  unsure: [],
  box: null,
  ...over,
});

const steps = [
  { blockId: "s1", title: "計量" },
  { blockId: "s2", title: "こねる" },
  { blockId: "s3", title: "焼成" },
];
const edges = [
  { from: 1, to: 2 },
  { from: 2, to: 3 },
];

const records = [
  rec("box", { place: null, stepMemo: 2, readStepMemo: 2 }),
  rec("arrow", { place: null, edge: { from: 1, to: 2 }, readEdge: { from: 1, to: 2 } }),
  rec("body", { place: 0 }),
];

function setup(props: Record<string, unknown> = {}) {
  const onStepMemoChange = vi.fn();
  const onEdgeChange = vi.fn();
  const onPlaceChange = vi.fn();
  render(
    <LocaleProvider>
      <PaperNotesDialogView
        stage="review"
        onClose={() => {}}
        photoName="p.jpg"
        records={records}
        outline={[]}
        steps={steps}
        onStepMemoChange={onStepMemoChange}
        onEdgeChange={onEdgeChange}
        onPlaceChange={onPlaceChange}
        {...props}
      />
    </LocaleProvider>,
  );
  const selects = screen.getAllByRole("combobox").filter((s) => (s as HTMLSelectElement).options.length > 0);
  return { selects: selects as HTMLSelectElement[], onStepMemoChange, onEdgeChange, onPlaceChange };
}

describe("PaperNotesDialogView memoTargets", () => {
  it("全行に 2 つの optgroup が出て、単独の選択肢は出ない", () => {
    const { selects } = setup({ memoTargets: { steps: true, edges } });
    expect(selects).toHaveLength(3);
    for (const s of selects) {
      expect(s.querySelectorAll("optgroup[label]").length).toBe(2);
      expect(s.querySelector('option[value="edge"]')).toBeNull();
      expect(s.querySelector('option[value="stepmemo"]')).toBeNull();
      expect(s.querySelectorAll('option[value^="stepmemo:"]').length).toBe(3);
      expect(s.querySelectorAll('option[value^="edge:"]').length).toBe(2);
    }
  });

  it("選ばれているメモが optgroup の中の選択肢になる", () => {
    const { selects } = setup({ memoTargets: { steps: true, edges } });
    expect(selects[0].value).toBe("stepmemo:2");
    expect(selects[1].value).toBe("edge:1-2");
  });

  it("別のステップを選ぶと onStepMemoChange(id, n)", () => {
    const { selects, onStepMemoChange } = setup({ memoTargets: { steps: true, edges } });
    fireEvent.change(selects[2], { target: { value: "stepmemo:3" } });
    expect(onStepMemoChange).toHaveBeenCalledWith("body", 3);
  });

  it("別の矢印を選ぶと onEdgeChange(id, {from,to})", () => {
    const { selects, onEdgeChange } = setup({ memoTargets: { steps: true, edges } });
    fireEvent.change(selects[1], { target: { value: "edge:2-3" } });
    expect(onEdgeChange).toHaveBeenCalledWith("arrow", { from: 2, to: 3 });
  });

  it("AI の読みの選択肢だけに「（読み取り）」が付く", () => {
    const { selects } = setup({ memoTargets: { steps: true, edges } });
    const marked = Array.from(selects[2].options).filter((o) => /読み取り|as read/.test(o.text));
    expect(marked).toHaveLength(0);
    const own = Array.from(selects[0].options).filter((o) => /読み取り|as read/.test(o.text));
    expect(own.map((o) => o.value)).toEqual(["stepmemo:2"]);
    const arrow = Array.from(selects[1].options).filter((o) => /読み取り|as read/.test(o.text));
    expect(arrow.map((o) => o.value)).toEqual(["edge:1-2"]);
  });

  it("steps が false なら 1 つ目、edges が空なら 2 つ目を出さない", () => {
    const { selects } = setup({ memoTargets: { steps: false, edges: [] } });
    expect(selects[2].querySelectorAll("optgroup[label]").length).toBe(0);
    expect(selects[2].querySelector('option[value^="stepmemo:"]')).toBeNull();
  });

  it("memoTargets なしは今のまま（読んだ 1 つだけ）", () => {
    const { selects } = setup();
    expect(selects[0].querySelector('option[value="stepmemo"]')).not.toBeNull();
    expect(selects[1].querySelector('option[value="edge"]')).not.toBeNull();
    expect(selects[2].querySelector('option[value="edge"]')).toBeNull();
    expect(selects[2].querySelector('option[value^="stepmemo:"]')).toBeNull();
  });
});
