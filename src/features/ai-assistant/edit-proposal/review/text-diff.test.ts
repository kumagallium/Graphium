import { describe, expect, it } from "vitest";
import { diffText, type DiffPart } from "./text-diff";

const before = (p: DiffPart[]) => p.filter((x) => x.kind !== "add").map((x) => x.text).join("");
const after = (p: DiffPart[]) => p.filter((x) => x.kind !== "del").map((x) => x.text).join("");
const show = (p: DiffPart[]) => p.map((x) => (x.kind === "same" ? x.text : x.kind === "del" ? `[-${x.text}]` : `[+${x.text}]`)).join("");

describe("diffText", () => {
  it.each([
    ["", ""],
    ["", "足す"],
    ["消す", ""],
    ["一次発酵: 30℃ で 50 分", "一次発酵: 28℃ で 60 分（表に合わせた）"],
    ["The dough rested for 30 min.", "The dough rested for 45 min at 28 °C."],
    ["あいうえお", "かきくけこ"],
    ["1 行目\n2 行目", "1 行目\n3 行目\n2 行目"],
    ["絵文字👩‍🔬の文", "絵文字👨‍🔬の文"],
  ])("前と後の文をそのまま組み立て直せる: %j → %j", (a, b) => {
    expect(before(diffText(a, b))).toBe(a);
    expect(after(diffText(a, b))).toBe(b);
  });

  it("変わった数だけに印を付ける。小数は 1 つの数として扱う", () => {
    expect(show(diffText("水は 28.5 g を加えて混ぜる", "水は 28.9 g を加えて混ぜる"))).toBe("水は [-28.5][+28.9] g を加えて混ぜる");
  });

  it("ほとんど書き直された文は、全体を消して全体を足す", () => {
    const p = diffText("室温で一晩おいた。", "翌朝まで 25 ℃ の恒温槽に静置し、重さを量った。");
    expect(p.map((x) => x.kind)).toEqual(["del", "add"]);
  });

  it("とても長い段落でも、すぐ終わる", () => {
    const a = Array.from({ length: 4000 }, (_, i) => `a${i}`).join(" ");
    const b = Array.from({ length: 4000 }, (_, i) => `b${i}`).join(" ");
    const start = performance.now();
    expect(after(diffText(a, b))).toBe(b);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
