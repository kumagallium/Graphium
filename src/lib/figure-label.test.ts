import { describe, expect, it } from "vitest";
import { splitFigureLabel } from "./figure-label";

describe("splitFigureLabel", () => {
  it.each([
    ["図 1. 焼き上がりの断面", "図 1."],
    ["図1 焼き上がりの断面", "図1"],
    ["図 2-1：断面", "図 2-1："],
    ["図 3(a) 断面", "図 3(a)"],
    ["Fig. 1. Crumb", "Fig. 1."],
    ["Figure 2a: Crumb", "Figure 2a:"],
    ["Figure S1 Crumb", "Figure S1"],
    ["그림 1. 단면", "그림 1."],
    ["図 1", "図 1"],
  ])("%s の番号は「%s」", (caption, label) => {
    const got = splitFigureLabel(caption);
    expect(got.label).toBe(label);
    expect(got.label + got.rest).toBe(caption);
  });

  it.each(["焼き上がりの断面", "図のとおり", "図 1と同じ条件", "Figures of merit", "", "1. 断面"])(
    "%s には番号が無い",
    (caption) => expect(splitFigureLabel(caption)).toEqual({ label: "", rest: caption }),
  );
});
