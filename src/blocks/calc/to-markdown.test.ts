import { describe, expect, it } from "vitest";
import { calcExportText } from "./to-markdown";

describe("calcExportText", () => {
  it("結果のある行を、いちばん長い行に揃える", () => {
    const results = JSON.stringify([{ kind: "value", text: "1" }, { kind: "value", text: "23" }]);
    expect(calcExportText({ source: "a = 1\nbbbb = 23", results })).toBe("a = 1      // 1\nbbbb = 23  // 23");
  });

  it("1 行だけとても長い式があっても、ほかの行を同じ長さまで埋めない", () => {
    const long = "a = " + "1+".repeat(250_000) + "1";
    const source = [long, ...Array(20_000).fill("b = 2")].join("\n");
    const results = JSON.stringify(Array(20_001).fill({ kind: "value", text: "2" }));
    const lines = calcExportText({ source, results }).split("\n");
    expect(lines[0]).toBe(`${long}  // 2`);
    expect(lines[1]).toBe(`${"b = 2".padEnd(200)}  // 2`);
  });

  it("20 万行あっても例外にならない", () => {
    const source = Array(200_000).fill("a=1").join("\n");
    const t = performance.now();
    const out = calcExportText({ source, results: "[]" });
    expect(performance.now() - t).toBeLessThan(3_000);
    expect(out).toBe(source);
  });
});
