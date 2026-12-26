import { describe, expect, it } from "vitest";
import { canHaveSteps, collectMaterialSteps, foldRun, type StepRun } from "./material-steps";
import { mergedPage, samplePage, sampleStep } from "./material-steps.sample";

const URL = "graphium-media://img";
const collect = (page: any, used: string[] = []) => collectMaterialSteps("n1", page, { fileId: "f1", url: URL }, new Set(used));
const ids = (runs: StepRun[]) => runs.map((run) => run.map((s) => s.stepId));

describe("素材からステップと条件をさかのぼる", () => {
  it("合わさる道は道ごとに分け、合わさるステップにどこから来たかを添える。別の道は出さない", () => {
    const runs = collect(mergedPage(URL));
    // 「weigh」は画像へつながらない道なので出ない。bake から道が 2 つに分かれても、一覧では 1 本に続く
    expect(ids(runs)).toEqual([["mix", "ferment"], ["melt"], ["bake", "cut"]]);
    expect(runs[2][0].from).toEqual(["Ferment", "Melt butter"]);
    expect(runs[2][1]).toMatchObject({ from: [], hasMaterial: true, conditions: [{ name: "Rest", value: "60 min" }] });
    expect(runs[0][1].conditions).toEqual([{ name: "Temperature", value: "27 ℃" }, { name: "Time", value: "90 min" }]);
  });

  it("分かれてまた合わさるとき、共通のステップは 1 回だけ出し、分かれた先に「どこから」を添える", () => {
    const page = samplePage(
      [sampleStep("a", "A"), sampleStep("b", "B"), sampleStep("c", "C"), sampleStep("d", "D", {}, URL)],
      [["b", "a"], ["c", "a"], ["d", "b"], ["d", "c"]],
    );
    const runs = collect(page);
    expect(ids(runs)).toEqual([["a"], ["b"], ["c"], ["d"]]);
    expect(runs.map((r) => r[0].from)).toEqual([[], ["A"], ["A"], ["B", "C"]]);
  });

  it("前のステップがつながれていなければ、並び順から推測せず素材のあるステップだけを出す", () => {
    expect(ids(collect(samplePage([sampleStep("a", "A"), sampleStep("b", "B", {}, URL)], [])))).toEqual([["b"]]);
  });

  it("ステップの外にある素材では何も出さない", () => {
    const page = samplePage([sampleStep("a", "A")], []);
    page.blocks.push({ id: "img", type: "image", props: { url: URL }, children: [] });
    expect(collect(page, ["img"])).toEqual([]);
  });

  it("本文中の画像など、索引のブロック ID からも見つける", () => {
    const page = samplePage([sampleStep("a", "A")], []);
    page.blocks[0].children.push({ id: "p", type: "paragraph", content: [], children: [] });
    expect(ids(collect(page, ["p"]))).toEqual([["a"]]);
  });

  it("別のノートのステップは名前だけを出し、その先はたどらない", () => {
    const page = samplePage([sampleStep("a", "A", {}, URL)], []);
    page.provLinks.push({
      id: "l", type: "informed_by", sourceBlockId: "a", targetBlockId: "x",
      targetNoteId: "n2", targetNoteTitle: "Dough", targetStepTitle: "Knead",
    });
    const [run] = collect(page);
    expect(run.map((s) => [s.noteId, s.stepId, s.title, s.otherNoteTitle])).toEqual([
      ["n2", "x", "Knead", "Dough"],
      ["n1", "a", "A", undefined],
    ]);
  });

  it("つながりが輪になっていても、消えたステップを指していても止まらない", () => {
    const page = samplePage(
      [sampleStep("a", "A"), sampleStep("b", "B", {}, URL)],
      [["b", "a"], ["a", "b"], ["b", "gone"], ["b", "b"]],
    );
    expect(ids(collect(page)).flat().sort()).toEqual(["a", "b"]);
  });

  it("長くつながったノートでも、上から順に出る", () => {
    const n = 3000;
    const steps = Array.from({ length: n }, (_, i) => ({
      id: `s${i}`, type: "step", props: {}, content: [],
      children: i === n - 1 ? [{ id: "img", type: "image", props: { url: URL }, children: [] }] : [],
    }));
    const page = samplePage(steps, steps.slice(1).map((s, i) => [s.id, `s${i}`]));
    const runs = collect(page);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toHaveLength(n);
    expect(runs[0][0].stepId).toBe("s0");
  }, 20_000);

  it("URL・メモ・会話には出さない", () => {
    expect((["image", "data", "pdf", "url", "memo", "conversation"] as const).filter((type) => canHaveSteps({ type }))).toEqual(["image", "data", "pdf"]);
  });

  it("畳むのは途中だけ。両端・素材のあるステップとその直前は残す", () => {
    const steps = Array.from({ length: 7 }, (_, i) => sampleStep(`s${i}`, `S${i}`, {}, i === 6 ? URL : undefined));
    const [run] = collect(samplePage(steps, steps.slice(1).map((s, i) => [s.id, `s${i}`])));
    const shape = (fold: boolean) => foldRun(run, fold).map((r) => ("hidden" in r ? r.hidden.length : r.step.stepId));
    expect(shape(true)).toEqual(["s0", 4, "s5", "s6"]);
    expect(shape(false)).toHaveLength(7);
  });
});
