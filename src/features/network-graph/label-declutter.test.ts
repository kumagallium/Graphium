import cytoscape from "cytoscape";
import { describe, expect, it } from "vitest";
import { LABEL_CROWDED_CLASS, declutterLabels, pickReadableLabels, type LabelBox } from "./label-declutter";

const at = (x: number, y: number, w = 60, h = 14): LabelBox => ({ x1: x, y1: y, x2: x + w, y2: y + h });

describe("pickReadableLabels（重なる題の間引き）", () => {
  it("先に並べた題を残し、ぶつかる題は出さない", () => {
    const shown = pickReadableLabels([
      { id: "a", box: at(0, 0) },
      { id: "b", box: at(30, 5) },
      { id: "c", box: at(200, 0) },
    ]);
    expect([...shown]).toEqual(["a", "c"]);
  });

  it("隠した題は、後の題の邪魔をしない", () => {
    const shown = pickReadableLabels([
      { id: "a", box: at(0, 0) },
      { id: "b", box: at(50, 0) },
      { id: "c", box: at(100, 0) },
    ]);
    expect([...shown]).toEqual(["a", "c"]);
  });

  it("升目の境をまたいでも重なりを見つける。端が触れるだけなら両方出す", () => {
    expect(pickReadableLabels([{ id: "a", box: at(-30, 110) }, { id: "b", box: at(10, 118) }]).size).toBe(1);
    expect(pickReadableLabels([{ id: "a", box: at(0, 0) }, { id: "b", box: at(0, 13) }]).size).toBe(2);
  });

  it("ほかの丸や島の名前は避け、自分の丸は避けない", () => {
    const label = [{ id: "a", box: at(0, 0) }];
    expect(pickReadableLabels(label, [at(20, 0)]).size).toBe(0);
    expect(pickReadableLabels(label, [{ ...at(20, 0), id: "b" }]).size).toBe(0);
    expect(pickReadableLabels(label, [{ ...at(20, 0), id: "a" }]).size).toBe(1);
  });

  it("自分のノートの題（overCircles）は丸に掛かっても出すが、ほかの題とは重ねない", () => {
    const note = { id: "note", box: at(0, 0), overCircles: true };
    expect(pickReadableLabels([note], [{ ...at(20, 0), id: "b", circle: true }]).size).toBe(1);
    expect(pickReadableLabels([{ id: "a", box: at(20, 0) }, note]).size).toBe(1);
  });

  it("重ならなければ、数が多くても全部出す", () => {
    const labels = Array.from({ length: 3000 }, (_, i) => ({ id: String(i), box: at((i % 60) * 70, Math.floor(i / 60) * 20) }));
    expect(pickReadableLabels(labels).size).toBe(3000);
  });
});

describe("declutterLabels", () => {
  // 画面が無い試験では題の幅を測れないので、外形だけを差し替える
  const graph = (nodes: { id: string; classes?: string; data?: Record<string, unknown> }[]) => {
    const cy = cytoscape({
      headless: true,
      styleEnabled: true,
      elements: nodes.map(({ id, classes, data }, i) => ({
        data: { id, label: id, isWiki: true, size: 10, ...data },
        position: { x: 0, y: i * 200 },
        classes,
      })),
    });
    const proto = Object.getPrototypeOf(cy.nodes());
    const original = proto.renderedBoundingBox;
    proto.renderedBoundingBox = () => at(1000, 1000);
    declutterLabels(cy);
    proto.renderedBoundingBox = original;
    return cy.nodes().filter((n) => !n.hasClass(LABEL_CROWDED_CLASS)).map((n) => n.id());
  };

  it("大きい丸より、自分のノートの題を残す", () => {
    expect(graph([{ id: "topic", data: { size: 60 } }, { id: "note", data: { isWiki: false } }])).toEqual(["note"]);
  });

  it("検索で当たった題を、自分のノートより先に残す", () => {
    expect(graph([{ id: "note", data: { isWiki: false } }, { id: "hit", classes: "search-hit" }])).toEqual(["hit"]);
  });

  it("絞り込みで消えたノートや、題を隠してあるノートは場所を取らない", () => {
    const shown = graph([
      { id: "gone", classes: "filtered-out", data: { size: 90 } },
      { id: "muted", classes: "label-muted", data: { size: 90 } },
      { id: "topic" },
    ]);
    expect(shown).toContain("topic");
  });
});
