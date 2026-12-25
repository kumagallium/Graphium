import { describe, expect, it } from "vitest";
import { decideValueOwner, type OwnerSegment } from "./value-owner";
import type { InlineLabel } from "./style-label-map";

const LABEL: Record<string, InlineLabel> = { m: "material", t: "tool", p: "attribute", o: "output" };

/** "[m:TiO2] を [p:5 g]" → 値ごとの付き先（物の文字か activity） */
function owners(sentence: string): string[] {
  const segments: OwnerSegment[] = [];
  let at = 0;
  for (const hit of sentence.matchAll(/\[([mtpo]):([^\]]+)\]/g)) {
    if (hit.index! > at) segments.push({ text: sentence.slice(at, hit.index) });
    segments.push({ text: hit[2], label: LABEL[hit[1]], entityId: hit[2] });
    at = hit.index! + hit[0].length;
  }
  if (at < sentence.length) segments.push({ text: sentence.slice(at) });
  return segments.flatMap((s, i) => (s.label === "attribute" ? [decideValueOwner(segments, i)] : []));
}

describe("decideValueOwner", () => {
  it.each([
    ["量は原料に、時間は条件に", "[m:TiO2] を [p:5 g] と [m:BaCO3] を [p:12 g]、[t:乳鉢]で [p:30 分] 混ぜて", ["TiO2", "BaCO3", "activity"]],
    ["温度と時間は装置にも生成物にも付けない", "[t:電気炉]に入れ [p:900 ℃] で [p:12 時間]、[o:焼成体] を得た", ["activity", "activity"]],
    ["値が先に来る", "[p:5 g] の [m:NaCl] を [p:100 mL] の [m:水] に溶かす", ["NaCl", "水"]],
    ["「の」でつながる温度は物の値", "[p:80 ℃] の [m:水] を加える", ["水"]],
    ["括弧の中は直前の物", "[m:NaCl]（[p:5 g]、[p:99.9%]）を [t:ビーカー] に入れる", ["NaCl", "NaCl"]],
    ["装置の括弧書きの温度は条件", "[t:電気炉]（[p:900 ℃]）で焼く", ["activity"]],
    ["前の値に続く値は同じ物", "[m:TiO2] を [p:5 g]、[p:純度 99%] 使う", ["TiO2", "TiO2"]],
    ["複数の物に掛かる値は条件", "[m:TiO2] と [m:BaCO3] を [p:5 g] ずつ量る", ["activity"]],
    ["離れた値は近い物に寄せない", "[t:乳鉢]でよく混ぜてから、さらに [p:3 回] 繰り返す", ["activity"]],
    ["括弧書きを挟んだ量", "[m:Pd/C]（[p:10 wt%]）[p:50 mg]", ["Pd/C", "Pd/C"]],
    ["量の言い換えの括弧", "[m:安息香酸] [p:1.22 g]（[p:10 mmol]）", ["安息香酸", "安息香酸"]],
    ["性質の名前があれば離れていても付く", "[o:焼結体] はアルキメデス法で相対密度 [p:94.2%]", ["焼結体"]],
    ["できた物の量", "[o:白色粉末] を得た。[p:1.83 g]、収率 [p:76%]", ["白色粉末", "白色粉末"]],
    ["混合比は条件", "[m:ZnO] と [m:Al2O3] を [p:98:2] で混ぜる", ["activity"]],
    ["英語", "Mix [p:5 g] of [m:TiO2] and [p:12 g] of [m:BaCO3] in a [t:mortar] for [p:30 min]", ["TiO2", "BaCO3", "activity"]],
    ["物が無い", "[p:30 分] 待つ", ["activity"]],
  ])("%s", (_name, sentence, expected) => {
    expect(owners(sentence)).toEqual(expected);
  });
});

describe("長い段落でも、決める手間は増えない", () => {
  const thing: OwnerSegment = { text: "A", label: "material", entityId: "A" };
  const value = (i: number): OwnerSegment => ({ text: "5 g", label: "attribute", entityId: `v${i}` });

  it("物と値のあいだの空白が長くても、決まりは同じ", () => {
    const blank = " ".repeat(2_500);
    const start = performance.now();
    expect(decideValueOwner([thing, { text: `${blank}を${blank}` }, value(0)], 2)).toBe("A");
    expect(decideValueOwner([thing, { text: `${blank}x` }, value(0)], 2)).toBe("activity");
    expect(decideValueOwner([thing, { text: `x 膜厚${blank}x` }, value(0)], 2)).toBe("activity");
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("値がいくつ続いても、近くの値は同じ物に付く", () => {
    const segments: OwnerSegment[] = [thing];
    for (let i = 0; i < 1_000; i++) segments.push({ text: "、" }, value(i));
    const start = performance.now();
    const all = segments.flatMap((s, i) => (s.label === "attribute" ? [decideValueOwner(segments, i)] : []));
    expect(new Set(all.slice(0, 40))).toEqual(new Set(["A"]));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
