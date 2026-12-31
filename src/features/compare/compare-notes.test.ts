import { describe, expect, it } from "vitest";
import { compareNotes, comparableValue, isNumericColumn, type CompareNote } from "./compare-notes";

const text = (value: string, styles: Record<string, unknown> = {}) => ({ type: "text", text: value, styles });
const table = (id: string, rows: string[][]) => ({
  id,
  type: "table",
  props: {},
  content: { type: "tableContent", rows: rows.map((cells) => ({ cells: cells.map((c) => [text(c)]) })) },
  children: [],
});
const step = (id: string, name: string, children: any[]) => ({ id, type: "step", props: {}, content: [text(name)], children });

function sinter(noteId: string, temp: string, density: string | null, opts: { step?: string; material?: string } = {}): CompareNote {
  return {
    noteId,
    title: noteId,
    page: {
      blocks: [
        step(`${noteId}-s`, opts.step ?? "焼結", [
          table(`${noteId}-m`, [["材料", "量"], [opts.material ?? "粉末", "10 g"]]),
          table(`${noteId}-c`, [["温度", "圧力"], [temp, "30 MPa"]]),
          table(`${noteId}-o`, [["できたもの", "相対密度"], ["焼結体", density ?? ""]]),
        ]),
      ],
      labels: { [`${noteId}-m`]: "material", [`${noteId}-c`]: "attribute", [`${noteId}-o`]: "output" },
    },
  };
}
const names = (cols: { owner?: string; item: string; kind: string }[]) =>
  cols.map((c) => (c.kind === "value" ? [c.owner, c.item].filter(Boolean).join("/") : c.kind));

describe("compareNotes", () => {
  it("違う値だけを列にし、同じ値は下へ分ける", () => {
    const r = compareNotes([sinter("a", "750 ℃", "96 %"), sinter("b", "800 ℃", "98 %")]);
    expect(names(r.different)).toEqual(["温度", "焼結体/相対密度"]);
    expect(names(r.same)).toEqual(["used", "粉末/量", "圧力", "made"]);
    expect(r.different[0].cells.map((c) => [c?.value, c?.changed])).toEqual([["750 ℃", false], ["800 ℃", true]]);
    expect(r.different[0].cells[1]?.stepId).toBe("b-s");
    expect(isNumericColumn(r.different[0])).toBe(true);
  });

  it("書いていない値は null にし、その次は値のある上のノートと比べる", () => {
    const r = compareNotes([sinter("a", "750 ℃", "96 %"), sinter("b", "750 ℃", null), sinter("c", "750 ℃", "98 %")]);
    expect(names(r.different)).toEqual(["焼結体/相対密度"]);
    expect(r.different[0].cells.map((c) => c?.changed ?? null)).toEqual([false, null, true]);
  });

  it("空き・全角半角だけの違いは同じとみなす", () => {
    expect(comparableValue("750℃")).toBe(comparableValue("７５０ ℃"));
    expect(comparableValue("10 20")).not.toBe(comparableValue("1020"));
    expect(names(compareNotes([sinter("a", "750℃", "96%"), sinter("b", "750 ℃", "96 %")]).different)).toEqual([]);
  });

  it("べき乗を、同じ数字を並べただけの数と同じとみなさない", () => {
    expect(comparableValue("10³ Pa")).not.toBe(comparableValue("103 Pa"));
    expect(comparableValue("10⁻³ Pa")).not.toBe(comparableValue("10-3 Pa"));
    const r = compareNotes([sinter("a", "10³ ℃", "96 %"), sinter("b", "103 ℃", "96 %")]);
    expect(names(r.different)).toEqual(["温度"]);
    expect(r.different[0].cells[1]?.changed).toBe(true);
  });

  it("べき乗の書き方だけの違いは同じとみなす", () => {
    expect(comparableValue("10³ Pa")).toBe(comparableValue("10^3 Pa"));
    expect(comparableValue("１０⁻³Pa")).toBe(comparableValue("10^-3 Pa"));
    // 単位や化学式の数字は取り違えないので、これまでどおり同じ
    expect(comparableValue("5 cm³")).toBe(comparableValue("5 cm3"));
    expect(comparableValue("Bi₂Te₃")).toBe(comparableValue("Bi2Te3"));
  });

  it("名前の違うステップ・物の値を同じ列に並べない", () => {
    const steps = compareNotes([sinter("a", "750 ℃", "96 %"), sinter("b", "750 ℃", "96 %", { step: "焼成" })]);
    expect(new Set(steps.different.map((c) => c.step))).toEqual(new Set(["焼結", "焼成"]));
    expect(steps.same).toEqual([]);
    const things = compareNotes([sinter("a", "750 ℃", "96 %"), sinter("b", "750 ℃", "96 %", { material: "顆粒" })]);
    expect(names(things.different)).toEqual(["used", "顆粒/量", "粉末/量"]);
  });

  it("本文の印の、名前の無い値は単位で見分け、= の左は項目名にする", () => {
    const note = (id: string, hours: string, zt: string): CompareNote => ({
      noteId: id,
      title: id,
      page: {
        blocks: [
          step(`${id}-s`, "ミル", [
            {
              id: `${id}-p`,
              type: "paragraph",
              props: {},
              content: [
                text("300 rpm", { inlineAttribute: `${id}1` }),
                text("、"),
                text(hours, { inlineAttribute: `${id}2` }),
                text("、"),
                text(zt, { inlineAttribute: `${id}3` }),
              ],
              children: [],
            },
          ]),
        ],
      },
    });
    const r = compareNotes([note("a", "10 時間", "ZT = 0.42"), note("b", "15 時間", "ZT = 0.47")]);
    expect(names(r.different)).toEqual(["時間", "ZT"]);
    expect(r.different[1].cells.map((c) => c?.value)).toEqual(["0.42", "0.47"]);
    expect(names(r.same)).toEqual(["rpm"]);
  });

  it("同じ名前のステップは出てきた順に対応させ、段階は 1 つの値にまとめる", () => {
    const note = (id: string, second: string): CompareNote => ({
      noteId: id,
      title: id,
      page: {
        blocks: [
          step(`${id}-1`, "焼く", [table(`${id}-t1`, [["温度"], ["300 ℃"], ["500 ℃"]])]),
          step(`${id}-2`, "焼く", [table(`${id}-t2`, [["温度"], [second]])]),
        ],
        labels: { [`${id}-t1`]: "attribute", [`${id}-t2`]: "attribute" },
      },
    });
    const r = compareNotes([note("a", "600 ℃"), note("b", "700 ℃")]);
    expect(r.different.map((c) => c.step)).toEqual(["焼く (2)"]);
    expect(r.same.map((c) => c.cells[0]?.value)).toEqual(["300 ℃ → 500 ℃"]);
  });

  it("項目名の無いとても長い値でも、時間が伸びない", () => {
    const long = `1${" ".repeat(60000)}x\ny`;
    const note = (id: string): CompareNote => ({
      noteId: id,
      title: id,
      page: { blocks: [step(`${id}-1`, "焼く", [{ id: `${id}-p`, type: "paragraph", props: {}, content: [text(long, { inlineAttribute: "e1" })], children: [] }])], labels: {} },
    });
    const start = performance.now();
    compareNotes([note("a"), note("b")]);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("ステップの無いノート・壊れた本文でも落ちない", () => {
    expect(compareNotes([{ noteId: "a", title: "", page: {} }, { noteId: "b", title: "", page: { blocks: [null, 3 as any] } }])).toEqual({
      different: [],
      same: [],
    });
  });

  it("名前の無い条件の列は、条件だと分かる印を付ける（比は割らない）", () => {
    const note = (id: string, time: string, ratio: string): CompareNote => ({
      noteId: id,
      title: id,
      page: {
        blocks: [
          step(`${id}-s`, "混合", [
            {
              id: `${id}-p`,
              type: "paragraph",
              props: {},
              content: [
                text(time, { inlineAttribute: `${id}1` }),
                text(" / "),
                text(ratio, { inlineAttribute: `${id}2` }),
              ],
              children: [],
            },
          ]),
        ],
      },
    });
    const r = compareNotes([note("a", "30 分", "Ca : Co = 3 : 4"), note("b", "60 分", "Ca : Co = 1 : 1")]);
    expect(r.different.map((c) => [c.item, c.unnamedCondition])).toEqual([
      ["分", true],
      ["Ca : Co", undefined],
    ]);
    expect(r.different[1].cells[0]?.value).toBe("3 : 4");
  });
});
